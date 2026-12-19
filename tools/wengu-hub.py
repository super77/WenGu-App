#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
温故 WenGu · 局域网数据仓（Python 版，存 SQLite）

干的还是那件事：把这台机器上的一个文件夹，变成全家设备共用的数据。
接口跟 tools/wengu-hub.js 完全一致，页面一行都不用改。

存储：默认写 SQLite（data/wengu.db），同时每次写完刷一份 JSON 快照（data/wengu-state.json）。
  - SQLite 是主数据，一个事务写完，断电不会留半个文件
  - JSON 快照是给人看的：记事本能打开、能拷走，备份也是它
  - 想把存储退回纯 JSON：设环境变量 WENGU_STORE=json

    python tools/wengu-hub.py            # 默认 8766
    python tools/wengu-hub.py 9000       # 换端口

接口：
    GET  /api/info    -> {app, file, snapshot, store, rev, savedAt, bytes, backups, hasData, rows}
    GET  /api/state   -> {rev, savedAt, data}
    PUT  /api/state   <- {rev, savedAt, data}  -> {ok, rev, savedAt}
"""

import json
import os
import re
import hashlib
import hmac
import secrets
import shutil
import socket
import sqlite3
import sys
import tempfile
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

# Windows 控制台别把中文打成乱码
if sys.platform == 'win32':
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.abspath(os.environ.get('WENGU_DATA_DIR') or os.path.join(ROOT, 'data'))
DB_FILE = os.path.join(DATA_DIR, 'wengu.db')
STATE_FILE = os.path.join(DATA_DIR, 'wengu-state.json')      # JSON 快照（人看的、备份用的）
BACKUP_DIR = os.path.join(DATA_DIR, 'backups')

# 静态托管时必须挡住的东西：数据目录一律不外发，哪怕 WENGU_DATA_DIR 被指到了别处，
# 项目里那个 data/ 也不能通过 /data/xxx 被下载走。
PROTECTED_DIRS = [DATA_DIR, os.path.abspath(os.path.join(ROOT, 'data'))]
PROTECTED_FILES = [os.path.abspath(DB_FILE), os.path.abspath(STATE_FILE)]
MAX_BACKUPS = 30
MAX_BODY = 8 * 1024 * 1024
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('WENGU_PORT') or 8766)
HOST = '0.0.0.0'
STORE = (os.environ.get('WENGU_STORE') or 'sqlite').strip().lower()

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- 整份数据原文：一切以它为准，字段再怎么加也不会丢
CREATE TABLE IF NOT EXISTS state (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  json       TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);
-- 学习记录，拆成行，方便用 SQL 统计
CREATE TABLE IF NOT EXISTS lesson_record (
  id        TEXT PRIMARY KEY,
  day       TEXT,
  key       TEXT,
  name      TEXT,
  start     INTEGER,
  end       INTEGER,
  seconds   INTEGER,
  sess      INTEGER,
  est       INTEGER,
  submitted INTEGER,
  checked   INTEGER,
  raw       TEXT
);
CREATE INDEX IF NOT EXISTS idx_lr_day  ON lesson_record(day);
CREATE INDEX IF NOT EXISTS idx_lr_name ON lesson_record(name);
-- 作业
CREATE TABLE IF NOT EXISTS homework (
  id      TEXT PRIMARY KEY,
  day     TEXT,
  cat     TEXT,
  subject TEXT,
  title   TEXT,
  status  TEXT,
  missing INTEGER,
  at      INTEGER,
  updated INTEGER,
  raw     TEXT
);
CREATE INDEX IF NOT EXISTS idx_hw_day ON homework(day);
-- 登录后发的令牌：一台设备一次，30 天有效
CREATE TABLE IF NOT EXISTS session (
  token      TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  label      TEXT
);
CREATE INDEX IF NOT EXISTS idx_sess_exp ON session(expires_at);
"""


# ---------------------------------------------------------------- 小工具

def day_of(ms):
    try:
        return datetime.fromtimestamp(int(ms) / 1000).strftime('%Y-%m-%d')
    except Exception:
        return ''


def as_int(v, default=0):
    try:
        return int(v)
    except Exception:
        return default


def as_bool_int(v):
    return 1 if v else 0


def db_connect():
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_FILE, timeout=15, isolation_level=None)
    conn.execute('PRAGMA journal_mode=WAL')
    conn.execute('PRAGMA synchronous=NORMAL')
    conn.executescript(SCHEMA)
    return conn


def use_sqlite():
    return STORE != 'json'


# ---------------------------------------------------------------- 读

def read_state():
    """读不到或者坏了，就当空仓，别让服务起不来。"""
    if use_sqlite():
        try:
            conn = db_connect()
            try:
                row = conn.execute('SELECT json, updated_at FROM state WHERE id = 1').fetchone()
                meta = dict(conn.execute('SELECT key, value FROM meta').fetchall())
            finally:
                conn.close()
            if not row:
                return {'rev': 0, 'savedAt': 0, 'data': None}
            return {
                'rev': as_int(meta.get('rev')),
                'savedAt': as_int(meta.get('savedAt'), row[1] or 0),
                'data': json.loads(row[0]) if row[0] else None,
            }
        except Exception:
            # 库打不开也别崩，往下退回 JSON 快照
            pass
    try:
        with open(STATE_FILE, 'r', encoding='utf-8') as f:
            j = json.load(f)
        return {
            'rev': as_int(j.get('rev')),
            'savedAt': as_int(j.get('savedAt')),
            'data': j.get('data') or None,
        }
    except Exception:
        return {'rev': 0, 'savedAt': 0, 'data': None}


# ---------------------------------------------------------------- 备份

def prune_backups():
    try:
        files = sorted(
            (os.path.join(BACKUP_DIR, n) for n in os.listdir(BACKUP_DIR) if n.endswith('.json')),
            key=lambda p: os.path.getmtime(p),
        )
        for old in files[:-MAX_BACKUPS]:
            os.remove(old)
    except Exception:
        pass


def backup_snapshot():
    """写新的之前，把上一份 JSON 快照留一份，最多 30 份。"""
    if not os.path.exists(STATE_FILE) or os.path.getsize(STATE_FILE) == 0:
        return
    os.makedirs(BACKUP_DIR, exist_ok=True)
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    target = os.path.join(BACKUP_DIR, 'wengu-state-%s.json' % stamp)
    n = 1
    while os.path.exists(target):
        target = os.path.join(BACKUP_DIR, 'wengu-state-%s-%d.json' % (stamp, n))
        n += 1
    shutil.copyfile(STATE_FILE, target)
    prune_backups()


def write_snapshot(rev, saved_at, data):
    """JSON 快照：原子替换，随时能打开看。"""
    os.makedirs(DATA_DIR, exist_ok=True)
    body = json.dumps({'rev': rev, 'savedAt': saved_at, 'data': data},
                      ensure_ascii=False, separators=(',', ':'))
    fd, tmp = tempfile.mkstemp(dir=DATA_DIR, prefix='.wengu-state-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(body)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, STATE_FILE)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


# ---------------------------------------------------------------- 写

def rebuild_derived(conn, data):
    """整份覆盖：state 是全量的，派生表跟着重建就行。"""
    conn.execute('DELETE FROM lesson_record')
    conn.execute('DELETE FROM homework')

    rows = []
    for r in (data.get('records') or []):
        if not isinstance(r, dict):
            continue
        rows.append((
            str(r.get('id') or ''),
            day_of(r.get('start') or r.get('end')),
            str(r.get('key') or ''),
            str(r.get('name') or ''),
            as_int(r.get('start')),
            as_int(r.get('end')),
            as_int(r.get('seconds')),
            as_int(r.get('sess')),
            as_int(r.get('est')),
            as_bool_int(r.get('submitted')),
            as_bool_int(r.get('checked')),
            json.dumps(r, ensure_ascii=False, separators=(',', ':')),
        ))
    if rows:
        conn.executemany(
            'INSERT OR REPLACE INTO lesson_record'
            ' (id, day, key, name, start, end, seconds, sess, est, submitted, checked, raw)'
            ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', rows)

    rows = []
    for h in (data.get('homework') or []):
        if not isinstance(h, dict):
            continue
        rows.append((
            str(h.get('id') or ''),
            day_of(h.get('at') or h.get('updated')),
            str(h.get('cat') or ''),
            str(h.get('subject') or ''),
            str(h.get('title') or ''),
            str(h.get('status') or ''),
            as_bool_int(h.get('missing')),
            as_int(h.get('at')),
            as_int(h.get('updated')),
            json.dumps(h, ensure_ascii=False, separators=(',', ':')),
        ))
    if rows:
        conn.executemany(
            'INSERT OR REPLACE INTO homework'
            ' (id, day, cat, subject, title, status, missing, at, updated, raw)'
            ' VALUES (?,?,?,?,?,?,?,?,?,?)', rows)


def write_state(payload):
    """rev 永远取 max(服务器, 客户端)+1；一个事务里把原文和派生表一起写掉。"""
    data = payload.get('data') or {}
    saved_at = as_int(payload.get('savedAt')) or int(datetime.now().timestamp() * 1000)
    cur = read_state()
    rev = max(cur['rev'], as_int(payload.get('rev'))) + 1

    if use_sqlite():
        conn = db_connect()
        try:
            conn.execute('BEGIN IMMEDIATE')
            stored = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
            conn.execute(
                'INSERT INTO state (id, json, updated_at) VALUES (1, ?, ?)'
                ' ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at',
                (stored, saved_at))
            conn.execute("INSERT INTO meta (key, value) VALUES ('rev', ?)"
                         ' ON CONFLICT(key) DO UPDATE SET value = excluded.value', (str(rev),))
            conn.execute("INSERT INTO meta (key, value) VALUES ('savedAt', ?)"
                         ' ON CONFLICT(key) DO UPDATE SET value = excluded.value', (str(saved_at),))
            rebuild_derived(conn, data)
            conn.execute('COMMIT')
        except Exception:
            try:
                conn.execute('ROLLBACK')
            except Exception:
                pass
            conn.close()
            raise
        conn.close()

    backup_snapshot()
    write_snapshot(rev, saved_at, data)
    return {'rev': rev, 'savedAt': saved_at, 'data': data}


# ---------------------------------------------------------------- 登录

PIN_MIN, PIN_MAX = 4, 8
PIN_ROUNDS = 120000
TOKEN_DAYS = 30
PIN_FILE = os.path.join(DATA_DIR, 'pin.txt')


def _now_ms():
    return int(time.time() * 1000)


def hash_pin(pin, salt):
    dk = hashlib.pbkdf2_hmac('sha256', str(pin).encode('utf-8'),
                             str(salt).encode('utf-8'), PIN_ROUNDS)
    return dk.hex()


def read_pin_record():
    try:
        conn = db_connect()
        try:
            rows = dict(conn.execute(
                "SELECT key, value FROM meta WHERE key IN ('pin_salt', 'pin_hash')").fetchall())
        finally:
            conn.close()
        return rows.get('pin_salt') or '', rows.get('pin_hash') or ''
    except Exception:
        return '', ''


def set_pin(pin):
    """设（或改）密码。改完把已发的令牌全作废，别让旧设备一直免登录。"""
    salt = secrets.token_hex(8)
    h = hash_pin(pin, salt)
    conn = db_connect()
    try:
        conn.execute('BEGIN IMMEDIATE')
        for k, v in (('pin_salt', salt), ('pin_hash', h), ('pin_at', str(_now_ms()))):
            conn.execute('INSERT INTO meta (key, value) VALUES (?, ?)'
                         ' ON CONFLICT(key) DO UPDATE SET value = excluded.value', (k, v))
        conn.execute('DELETE FROM session')
        conn.execute('COMMIT')
    except Exception:
        try:
            conn.execute('ROLLBACK')
        except Exception:
            pass
        raise
    finally:
        conn.close()


def check_pin(pin):
    salt, h = read_pin_record()
    if not salt or not h:
        return False
    return hmac.compare_digest(hash_pin(pin, salt), h)


def ensure_pin():
    """第一次启动没有密码：用 WENGU_PIN / data/pin.txt，都没有就生成一个并写进 pin.txt。"""
    salt, h = read_pin_record()
    if salt and h:
        return None
    pin = (os.environ.get('WENGU_PIN') or '').strip()
    if not pin and os.path.exists(PIN_FILE):
        try:
            with open(PIN_FILE, 'r', encoding='utf-8') as f:
                pin = f.read().strip()
        except Exception:
            pin = ''
    if not re.fullmatch(r'\d{%d,%d}' % (PIN_MIN, PIN_MAX), pin or ''):
        pin = ''.join(secrets.choice('0123456789') for _ in range(6))
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(PIN_FILE, 'w', encoding='utf-8') as f:
                f.write(pin + '\n')
        except Exception:
            pass
    set_pin(pin)
    return pin


def issue_token(label=''):
    token = secrets.token_hex(24)
    now = _now_ms()
    exp = now + TOKEN_DAYS * 24 * 3600 * 1000
    conn = db_connect()
    try:
        conn.execute('DELETE FROM session WHERE expires_at <= ?', (now,))
        conn.execute('INSERT INTO session (token, created_at, expires_at, label) VALUES (?,?,?,?)',
                     (token, now, exp, str(label or '')[:60]))
    finally:
        conn.close()
    return {'token': token, 'exp': exp}


def verify_token(token):
    if not token:
        return 0
    try:
        conn = db_connect()
        try:
            row = conn.execute('SELECT expires_at FROM session WHERE token = ?', (token,)).fetchone()
        finally:
            conn.close()
    except Exception:
        return 0
    if not row:
        return 0
    exp = as_int(row[0])
    return exp if exp > _now_ms() else 0


def drop_token(token):
    if not token:
        return
    try:
        conn = db_connect()
        try:
            conn.execute('DELETE FROM session WHERE token = ?', (token,))
        finally:
            conn.close()
    except Exception:
        pass


# ---------------------------------------------------------------- 状态

def state_info():
    st = read_state()
    out = {
        'app': 'WenGu',
        'file': DB_FILE if use_sqlite() else STATE_FILE,
        'snapshot': STATE_FILE,
        'store': 'sqlite' if use_sqlite() else 'json',
        'rev': st['rev'],
        'savedAt': st['savedAt'],
        'bytes': 0,
        'backups': 0,
        'hasData': bool(st['data']),
        'rows': {},
    }
    try:
        out['bytes'] = os.path.getsize(out['file'])
    except OSError:
        out['bytes'] = 0
    try:
        out['backups'] = len([n for n in os.listdir(BACKUP_DIR) if n.endswith('.json')])
    except OSError:
        out['backups'] = 0
    if use_sqlite():
        try:
            conn = db_connect()
            try:
                out['rows'] = {
                    'lesson_record': conn.execute('SELECT COUNT(*) FROM lesson_record').fetchone()[0],
                    'homework': conn.execute('SELECT COUNT(*) FROM homework').fetchone()[0],
                }
            finally:
                conn.close()
        except Exception:
            out['rows'] = {}
    return out


def migrate_from_json():
    """第一次启动：库里没数据但旧的 JSON 有，就把它搬进来。"""
    if not use_sqlite():
        return
    if read_state()['data']:
        return
    if not os.path.exists(STATE_FILE):
        return
    try:
        with open(STATE_FILE, 'r', encoding='utf-8') as f:
            j = json.load(f)
    except Exception:
        return
    if not j.get('data'):
        return
    print('  发现旧 JSON 快照，正在搬进 SQLite……')
    write_state({'rev': as_int(j.get('rev')), 'savedAt': as_int(j.get('savedAt')), 'data': j['data']})
    print('  搬完了，现在是 rev %d' % read_state()['rev'])


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'WenGuHub-Py/1.1'

    def log_message(self, fmt, *args):
        sys.stdout.write('  ' + (fmt % args) + '\n')

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET,PUT,POST,OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-WenGu-Token')
        self.send_header('Access-Control-Max-Age', '600')

    def _token(self):
        auth = self.headers.get('Authorization') or ''
        if auth.lower().startswith('bearer '):
            return auth[7:].strip()
        return (self.headers.get('X-WenGu-Token') or '').strip()

    def _need_auth(self):
        """没登录就直接回 401，别让后面的活干下去。"""
        exp = verify_token(self._token())
        if exp:
            return True
        self.send_response(401)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('WWW-Authenticate', 'Bearer realm="wengu"')
        body = json.dumps({'ok': False, 'error': 'need-login', 'authRequired': True},
                          ensure_ascii=False).encode('utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        return False

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _read_body(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = 0
        if n <= 0:
            return b''
        if n > MAX_BODY:
            raise ValueError('请求太大（%d 字节）' % n)
        return self.rfile.read(n)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/api/login':
            return self._json(405, {'ok': False, 'error': '请用 POST'})
        if path == '/api/session':
            exp = verify_token(self._token())
            if not exp:
                return self._need_auth()
            return self._json(200, {'ok': True, 'exp': exp})
        if path in ('/api/info', '/api/state'):
            if not self._need_auth():
                return
            return self._json(200, state_info() if path == '/api/info' else read_state())
        if path.startswith('/api/'):
            return self._json(404, {'ok': False, 'error': '没有这个接口'})
        return self._serve_static(path)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == '/api/logout':
            if not self._need_auth():
                return
            drop_token(self._token())
            return self._json(200, {'ok': True})
        if path != '/api/login':
            return self._json(404, {'ok': False, 'error': '没有这个接口'})
        try:
            payload = json.loads(self._read_body().decode('utf-8'))
        except Exception as e:
            return self._json(400, {'ok': False, 'error': '不是合法的 JSON：%s' % e})
        pin = str((payload or {}).get('pin') or '').strip()
        if not re.fullmatch(r'\d{%d,%d}' % (PIN_MIN, PIN_MAX), pin):
            return self._json(400, {'ok': False, 'error': '密码要是 %d-%d 位数字' % (PIN_MIN, PIN_MAX)})
        if not check_pin(pin):
            time.sleep(0.4)          # 拖一下，别让人拿脚本猛试
            return self._json(401, {'ok': False, 'error': '密码不对'})
        issued = issue_token((payload or {}).get('label') or self.client_address[0])
        return self._json(200, {'ok': True, 'token': issued['token'], 'exp': issued['exp']})

    def do_PUT(self):
        path = urlparse(self.path).path
        if path != '/api/state':
            return self._json(404, {'ok': False, 'error': '没有这个接口'})
        if not self._need_auth():
            return
        try:
            payload = json.loads(self._read_body().decode('utf-8'))
        except Exception as e:
            return self._json(400, {'ok': False, 'error': '不是合法的 JSON：%s' % e})
        if not isinstance(payload, dict) or not isinstance(payload.get('data'), dict):
            return self._json(400, {'ok': False, 'error': '缺少 data 字段'})
        try:
            saved = write_state(payload)
        except Exception as e:
            return self._json(500, {'ok': False, 'error': str(e)})
        return self._json(200, {'ok': True, 'rev': saved['rev'], 'savedAt': saved['savedAt']})

    def _serve_static(self, path):
        rel = unquote(path)
        if rel in ('', '/'):
            rel = '/index.html'
        target = os.path.normpath(os.path.join(ROOT, rel.lstrip('/')))
        if os.path.commonpath([os.path.abspath(target), ROOT]) != ROOT:
            return self._text(403, 'forbidden')
        # 数据文件不对外发
        here = os.path.abspath(target)
        if here in PROTECTED_FILES \
                or any(here == d or here.startswith(d + os.sep) for d in PROTECTED_DIRS) \
                or here.endswith(('-wal', '-shm')):
            return self._text(403, 'forbidden')
        if os.path.isdir(target):
            self.send_response(302)
            self.send_header('Location', rel.rstrip('/') + '/index.html')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if not os.path.isfile(target):
            return self._text(404, '404 ' + rel)
        ext = os.path.splitext(target)[1].lower()
        size = os.path.getsize(target)
        self.send_response(200)
        self.send_header('Content-Type', MIME.get(ext, 'application/octet-stream'))
        self.send_header('Content-Length', str(size))
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        try:
            with open(target, 'rb') as f:
                shutil.copyfileobj(f, self.wfile)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _text(self, code, msg):
        body = msg.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass


def lan_ips():
    ips = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith('127.'):
                ips.append(ip)
    except Exception:
        pass
    if not ips:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(('8.8.8.8', 80))
            ips.append(s.getsockname()[0])
            s.close()
        except Exception:
            pass
    return ips


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    if use_sqlite():
        migrate_from_json()
    fresh_pin = ensure_pin()

    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    httpd.daemon_threads = True

    info = state_info()
    print('')
    print('温故 · 局域网数据仓（Python 版）已启动')
    print('  存储     %s' % ('SQLite · ' + DB_FILE if use_sqlite() else 'JSON · ' + STATE_FILE))
    print('  JSON快照 %s（每次写完刷一份，备份也是它）' % STATE_FILE)
    print('  备份目录 %s（保留最近 %d 份）' % (BACKUP_DIR, MAX_BACKUPS))
    print('  现有数据 rev %d · %d 条学习记录 · %d 条作业'
          % (info['rev'], info['rows'].get('lesson_record', 0), info['rows'].get('homework', 0)))
    if fresh_pin:
        print('')
        print('  第一次启动，已经生成登录密码：%s' % fresh_pin)
        print('  （也写进了 %s；想改就运行 python tools\\set-pin.py 新密码）' % PIN_FILE)
    print('')
    print('  数据接口要登录才能用：先 POST /api/login 换令牌，之后带 Authorization: Bearer <令牌>')
    print('')
    print('  这台电脑：  http://127.0.0.1:%d/index.html' % PORT)
    for ip in lan_ips():
        print('  局域网：    http://%s:%d/index.html' % (ip, PORT))
    print('')
    print('  手机 / iPad / 另一台电脑开上面的局域网地址，用的就是同一份数据。')
    print('  Windows 防火墙第一次会弹窗，记得允许「专用网络」。')
    print('  停止：在这个窗口按 Ctrl+C')
    print('')
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n  已停止。')


if __name__ == '__main__':
    main()

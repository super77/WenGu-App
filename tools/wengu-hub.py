#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
温故 WenGu · 局域网数据仓（Python 版，零依赖）

跟 tools/wengu-hub.js 干的是一件事：把这台机器上的一个文件夹，变成全家设备共用的数据。
接口、数据文件、页面全都通用，你喜欢用哪个就跑哪个：

    python tools/wengu-hub.py            # 默认 8766
    python tools/wengu-hub.py 9000       # 换端口

手机 / iPad / 另一台电脑开 http://本机IP:8766/index.html，用的就是 data/wengu-state.json 这一份。

接口（和 Node 版一模一样，页面不用改）：
    GET  /api/info    -> {app, file, rev, savedAt, bytes, backups, hasData}
    GET  /api/state   -> {rev, savedAt, data}
    PUT  /api/state   <- {rev, savedAt, data}  -> {ok, rev, savedAt}
"""

import json
import os
import shutil
import socket
import sys
import tempfile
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
# WENGU_DATA_DIR 可以换数据目录（测试用，或者想把数据放到别的盘、别的共享目录）
DATA_DIR = os.path.abspath(os.environ.get('WENGU_DATA_DIR') or os.path.join(ROOT, 'data'))
STATE_FILE = os.path.join(DATA_DIR, 'wengu-state.json')
BACKUP_DIR = os.path.join(DATA_DIR, 'backups')
MAX_BACKUPS = 30                     # 最多留这么多份备份
MAX_BODY = 8 * 1024 * 1024           # 8MB，正常数据才十几 KB
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('WENGU_PORT') or 8766)
HOST = '0.0.0.0'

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


# ---------------------------------------------------------------- 数据读写

def read_state():
    """读不到或者坏了，就当空仓，别让服务起不来。"""
    try:
        with open(STATE_FILE, 'r', encoding='utf-8') as f:
            j = json.load(f)
        return {
            'rev': int(j.get('rev') or 0),
            'savedAt': int(j.get('savedAt') or 0),
            'data': j.get('data') or None,
        }
    except Exception:
        return {'rev': 0, 'savedAt': 0, 'data': None}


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


def backup_current():
    """写新的之前，先把旧的留一份，最多 30 份。"""
    if not os.path.exists(STATE_FILE) or os.path.getsize(STATE_FILE) == 0:
        return
    os.makedirs(BACKUP_DIR, exist_ok=True)
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    shutil.copyfile(STATE_FILE, os.path.join(BACKUP_DIR, 'wengu-state-' + stamp + '.json'))
    prune_backups()


def write_state(payload):
    """rev 永远取 max(服务器, 客户端)+1；先写 .tmp 再替换，断电也不会留半个文件。"""
    cur = read_state()
    rev = max(int(cur['rev']), int(payload.get('rev') or 0)) + 1
    out = {
        'rev': rev,
        'savedAt': int(payload.get('savedAt') or 0) or int(datetime.now().timestamp() * 1000),
        'data': payload.get('data'),
    }
    os.makedirs(DATA_DIR, exist_ok=True)
    backup_current()
    fd, tmp = tempfile.mkstemp(dir=DATA_DIR, prefix='.wengu-state-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, STATE_FILE)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
    return out


def state_info():
    st = read_state()
    try:
        size = os.path.getsize(STATE_FILE)
    except OSError:
        size = 0
    try:
        backups = len([n for n in os.listdir(BACKUP_DIR) if n.endswith('.json')])
    except OSError:
        backups = 0
    return {
        'app': 'WenGu',
        'file': STATE_FILE,
        'rev': st['rev'],
        'savedAt': st['savedAt'],
        'bytes': size,
        'backups': backups,
        'hasData': bool(st['data']),
    }


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'WenGuHub-Py/1.0'

    # 关掉默认那套带时间戳的日志，自己打简洁的
    def log_message(self, fmt, *args):
        sys.stdout.write('  ' + (fmt % args) + '\n')

    # ---- 小工具 ----
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '600')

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

    # ---- 路由 ----
    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/api/info':
            return self._json(200, state_info())
        if path == '/api/state':
            return self._json(200, read_state())
        if path.startswith('/api/'):
            return self._json(404, {'ok': False, 'error': '没有这个接口'})
        return self._serve_static(path)

    def do_PUT(self):
        path = urlparse(self.path).path
        if path != '/api/state':
            return self._json(404, {'ok': False, 'error': '没有这个接口'})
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

    # ---- 静态文件 ----
    def _serve_static(self, path):
        rel = unquote(path)
        if rel in ('', '/'):
            rel = '/index.html'
        target = os.path.normpath(os.path.join(ROOT, rel.lstrip('/')))
        # 别让人用 ../../ 跳出项目目录
        if os.path.commonpath([os.path.abspath(target), ROOT]) != ROOT:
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
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    httpd.daemon_threads = True
    print('')
    print('温故 · 局域网数据仓（Python 版）已启动')
    print('  数据文件：' + STATE_FILE)
    print('  备份目录：' + BACKUP_DIR + '（保留最近 %d 份）' % MAX_BACKUPS)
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

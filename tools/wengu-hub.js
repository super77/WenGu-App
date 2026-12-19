#!/usr/bin/env node
'use strict';

/**
 * 温故 WenGu · 局域网数据仓
 *
 * 为什么需要它：浏览器（网页）碰不到 \\主机\共享 这种网络路径，也写不了 SMB 共享。
 * 想让「Win10 上的一个文件夹」成为全家设备共用的数据，就得由这台机器上的小程序
 * 负责读写，页面通过普通的 http 接口跟它打交道。
 *
 * 它同时干两件事：
 *   1. 把项目目录当静态站发出去 —— 手机 / iPad / 另一台电脑直接开 http://这台机IP:8766/index.html
 *   2. 提供 /api/state 读写 data/wengu-state.json —— 所有设备看到的是同一份数据
 *
 * 注意：SQLite 主存储目前只在 Python 版（tools/wengu-hub.py）里有。
 * 这一版仍然直接写 JSON，两版读的是同一份快照，数据不会对不上，
 * 只是若要「能用 SQL 查」，请用 Python 版（-Backend python）。
 *
 * 零依赖，只用 Node 自带模块。启动：
 *   node tools/wengu-hub.js            （默认端口 8766）
 *   node tools/wengu-hub.js 9000       （换端口）
 */

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
// WENGU_DATA_DIR 可以换数据目录（测试用，或者你想把数据放到别的盘、别的共享目录）
const DATA_DIR = process.env.WENGU_DATA_DIR
  ? path.resolve(process.env.WENGU_DATA_DIR)
  : path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'wengu-state.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
// 静态托管时要挡住的东西：数据目录一律不外发
const PROTECTED_DIRS = [DATA_DIR, path.join(ROOT, 'data')];
const PROTECTED_FILES = [STATE_FILE];
const MAX_BACKUPS = 30;
const MAX_BODY = 8 * 1024 * 1024;          // 8MB，正常数据才十几 KB
const PORT = Number(process.argv[2] || process.env.WENGU_PORT || 8766);
const HOST = '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/* ---------------- 数据读写 ---------------- */

async function readState() {
  try {
    const raw = await fsp.readFile(STATE_FILE, 'utf8');
    const j = JSON.parse(raw);
    return {
      rev: Number(j.rev) || 0,
      savedAt: Number(j.savedAt) || 0,
      data: j.data || null,
    };
  } catch (e) {
    return { rev: 0, savedAt: 0, data: null };
  }
}

async function backupCurrent() {
  try {
    const st = await fsp.stat(STATE_FILE);
    if (!st.size) return;
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
    const d = new Date();
    const stamp = d.getFullYear() +
      String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0') + '-' +
      String(d.getHours()).padStart(2, '0') +
      String(d.getMinutes()).padStart(2, '0') +
      String(d.getSeconds()).padStart(2, '0');
    await fsp.copyFile(STATE_FILE, path.join(BACKUP_DIR, 'wengu-state-' + stamp + '.json'));
    await pruneBackups();
  } catch (e) {
    // 备份失败不该挡住写入
  }
}

async function pruneBackups() {
  try {
    const names = (await fsp.readdir(BACKUP_DIR))
      .filter((n) => n.startsWith('wengu-state-') && n.endsWith('.json'))
      .sort();
    const extra = names.length - MAX_BACKUPS;
    for (let i = 0; i < extra; i++) {
      await fsp.unlink(path.join(BACKUP_DIR, names[i])).catch(() => {});
    }
  } catch (e) {}
}

/** 写入并返回新的 rev：永远比当前服务器上的大，多设备同时写也不会读到更旧的版本号 */
async function writeState(payload) {
  const current = await readState();
  const rev = Math.max(current.rev, Number(payload.rev) || 0) + 1;
  const savedAt = Date.now();
  const body = { rev, savedAt, data: payload.data };

  await backupCurrent();
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(body), 'utf8');
  await fsp.rename(tmp, STATE_FILE);
  return body;
}

async function stateInfo() {
  const s = await readState();
  let bytes = 0;
  try { bytes = (await fsp.stat(STATE_FILE)).size; } catch (e) {}
  let backups = 0;
  try {
    backups = (await fsp.readdir(BACKUP_DIR)).filter((n) => n.endsWith('.json')).length;
  } catch (e) {}
  return {
    app: 'WenGu',
    file: STATE_FILE,
    dir: DATA_DIR,
    rev: s.rev,
    savedAt: s.savedAt,
    hasData: !!s.data,
    bytes,
    backups,
    host: os.hostname(),
    now: Date.now(),
  };
}

/* ---------------- HTTP ---------------- */

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('数据太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const p = url.pathname;

  if (p === '/api/info' && req.method === 'GET') {
    return sendJson(res, 200, await stateInfo());
  }

  if (p === '/api/state' && req.method === 'GET') {
    return sendJson(res, 200, await readState());
  }

  if (p === '/api/state' && req.method === 'PUT') {
    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: '不是合法的 JSON：' + e.message });
    }
    if (!payload || typeof payload.data !== 'object' || payload.data === null) {
      return sendJson(res, 400, { ok: false, error: '缺少 data 字段' });
    }
    try {
      const saved = await writeState(payload);
      return sendJson(res, 200, { ok: true, rev: saved.rev, savedAt: saved.savedAt });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
    }
  }

  return sendJson(res, 404, { ok: false, error: '没有这个接口' });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';

  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  // 数据目录一律不外发：哪怕 WENGU_DATA_DIR 指到了别处，项目里那个 data/ 也不能被下载走
  const here = path.resolve(file);
  if (PROTECTED_FILES.includes(here)
      || PROTECTED_DIRS.some((d) => here === d || here.startsWith(d + path.sep))
      || /-(wal|shm)$/.test(here)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('forbidden');
    return;
  }

  try {
    const st = await fsp.stat(file);
    if (st.isDirectory()) {
      res.writeHead(302, { Location: rel.replace(/\/?$/, '/') + 'index.html' }).end();
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + rel);
  }
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  } catch (e) {
    res.writeHead(400).end('bad request');
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    });
    return res.end();
  }

  const started = Date.now();
  res.on('finish', () => {
    console.log(
      '  ' + req.method + ' ' + url.pathname + ' → ' + res.statusCode +
      ' (' + (Date.now() - started) + 'ms)'
    );
  });

  const task = url.pathname.startsWith('/api/')
    ? handleApi(req, res, url)
    : serveStatic(req, res, url);

  Promise.resolve(task).catch((e) => {
    console.error('  出错了：', e);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
    else res.end();
  });
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 被占用了，换一个：node tools/wengu-hub.js 8767');
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, HOST, () => {
  const nets = os.networkInterfaces();
  const addrs = [];
  Object.keys(nets).forEach((name) => {
    (nets[name] || []).forEach((n) => {
      if (n.family === 'IPv4' && !n.internal) addrs.push(n.address);
    });
  });

  console.log('');
  console.log('温故 · 局域网数据仓已启动');
  console.log('  数据文件：' + STATE_FILE);
  console.log('  备份目录：' + BACKUP_DIR + '（保留最近 ' + MAX_BACKUPS + ' 份）');
  console.log('');
  console.log('  这台电脑：  http://127.0.0.1:' + PORT + '/index.html');
  addrs.forEach((a) => {
    console.log('  局域网：    http://' + a + ':' + PORT + '/index.html');
  });
  console.log('');
  console.log('  手机 / iPad / 另一台电脑开上面的局域网地址，用的就是同一份数据。');
  console.log('  Windows 防火墙第一次会弹窗，记得允许「专用网络」。');
  console.log('  停止：在这个窗口按 Ctrl+C');
  console.log('');
});

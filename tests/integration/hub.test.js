'use strict';

/**
 * 集成测试：局域网数据仓（tools/wengu-hub.js）真起一个进程、真发 http 请求。
 *
 * 为什么用临时目录：绝不能碰 data/wengu-state.json（那是孩子的真实数据）。
 * 全部用例都跑在 WENGU_DATA_DIR 指向的临时文件夹里。
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..', '..');
const HUB = path.join(ROOT, 'tools', 'wengu-hub.js');

let tmpDir = '';
let port = 0;
let base = '';
let proc = null;
let out = '';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitForHub(timeout = 10000) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch(base + '/api/info', { cache: 'no-store' });
      if (r.ok) return await r.json();
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('数据仓没起来：' + (lastErr && lastErr.message) + '\n' + out);
}

function put(payload, raw) {
  return fetch(base + '/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(payload),
  });
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wengu-hub-test-'));
  port = await freePort();
  base = 'http://127.0.0.1:' + port;
  proc = spawn(process.execPath, [HUB, String(port)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { WENGU_DATA_DIR: tmpDir }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => { out += d.toString(); });
  proc.stderr.on('data', (d) => { out += d.toString(); });
  await waitForHub();
});

after(async () => {
  if (proc) {
    proc.kill();
    await new Promise((r) => setTimeout(r, 200));
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* 清不掉就算了 */ }
});

test('空仓时 /api/info 说自己是谁、数据文件在哪', async () => {
  const info = await (await fetch(base + '/api/info')).json();
  assert.equal(info.app, 'WenGu');
  assert.equal(info.hasData, false);
  assert.equal(info.rev, 0);
  assert.equal(path.basename(info.file), 'wengu-state.json');
  assert.ok(info.file.startsWith(tmpDir), '数据文件必须落在临时目录里，不能碰真实数据');
});

test('空仓时 /api/state 给空 data，页面据此判断要不要推', async () => {
  const st = await (await fetch(base + '/api/state')).json();
  assert.equal(st.rev, 0);
  assert.equal(st.data, null);
});

test('PUT 一份数据能写进文件，GET 能原样读回来（中文不乱码）', async () => {
  const data = {
    records: [{ id: 'r1', name: '应用题', sec: 600 }],
    homework: [{ id: 'h1', title: '语文抄写' }],
    view: 'child',
  };
  const r = await put({ rev: 0, savedAt: Date.now(), data });
  assert.equal(r.status, 200);
  const saved = await r.json();
  assert.equal(saved.ok, true);
  assert.equal(saved.rev, 1);

  const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'wengu-state.json'), 'utf8'));
  assert.equal(onDisk.rev, 1);
  assert.equal(onDisk.data.records[0].name, '应用题');

  const back = await (await fetch(base + '/api/state')).json();
  assert.equal(back.rev, 1);
  assert.equal(back.data.records.length, 1);
  assert.equal(back.data.homework[0].title, '语文抄写');
});

test('第二次写入 rev 递增，并把上一版备份下来', async () => {
  const data = { records: [{ id: 'r2', name: '默写', sec: 300 }] };
  const r = await put({ rev: 1, savedAt: Date.now(), data });
  const saved = await r.json();
  assert.equal(saved.rev, 2);

  const bdir = path.join(tmpDir, 'backups');
  assert.ok(fs.existsSync(bdir), '应该建出 backups 目录');
  const files = fs.readdirSync(bdir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 1, '上一版要留一份备份');
  const old = JSON.parse(fs.readFileSync(path.join(bdir, files[0]), 'utf8'));
  assert.equal(old.data.records[0].name, '应用题', '备份里应该是上一版内容');
});

test('客户端 rev 比服务器旧也不会把版本号压回去', async () => {
  const r = await put({ rev: 0, savedAt: Date.now(), data: { records: [] } });
  const saved = await r.json();
  assert.equal(saved.rev, 3, 'rev 必须取 max(服务器, 客户端)+1');
});

test('缺 data / 坏 JSON 都返回 400，不会把文件写坏', async () => {
  const r1 = await put({ rev: 3 });
  assert.equal(r1.status, 400);
  assert.equal((await r1.json()).ok, false);

  const r2 = await put(null, '{ 这不是 json ');
  assert.equal(r2.status, 400);

  const st = await (await fetch(base + '/api/state')).json();
  assert.equal(st.rev, 3, '失败的请求不能改动已存数据');
});

test('静态托管：首页能打开，缺文件 404', async () => {
  const home = await fetch(base + '/index.html');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(html.includes('wengu.app.js'), '首页应该是项目里的 index.html（文案都在加密配置里，所以只看骨架）');
  assert.match(home.headers.get('content-type') || '', /text\/html/);

  const nope = await fetch(base + '/definitely-not-here.html');
  assert.equal(nope.status, 404);
});

test('往上跳目录的请求被挡住', async () => {
  const r = await fetch(base + '/%2e%2e/%2e%2e/Windows/win.ini');
  assert.ok(r.status === 403 || r.status === 404, '不能把项目目录外的文件发出去，实际 ' + r.status);
});

test('数据目录不外发：就算数据目录被指到别处，项目里的 data/ 也不能被下载', async () => {
  // 这条是补一个真漏洞：早先 /data/wengu-state.json 能直接下载走孩子的数据
  for (const bad of ['/data/wengu-state.json', '/data/wengu.db', '/wengu-state.json']) {
    const r = await fetch(base + bad);
    assert.ok(r.status === 403 || r.status === 404, bad + ' 应该挡掉，实际 ' + r.status);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'data')), '前提：项目里确有 data 目录（否则这条测试没意义）');
});

test('OPTIONS 预检能过（别的端口上的页面也能直接调）', async () => {
  const r = await fetch(base + '/api/state', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

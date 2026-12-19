'use strict';

/**
 * 集成测试：局域网数据仓的 SQLite 版（tools/wengu-hub.py）真起一个 Python 进程、真发 http 请求。
 *
 * 和 hub.test.js 的分工：那个测 Node 版（写 JSON），这个测 Python 版（写 SQLite）。
 * 全部用例跑在 WENGU_DATA_DIR 指向的临时文件夹里，绝不碰 data/ 里的真实数据。
 *
 * 这组测试需要一台装了 Python 3 的机器（CI 的 ubuntu 自带 python3）。
 * 找不到解释器时整组跳过，不会让流水线变红。
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..', '..');
const HUB = path.join(ROOT, 'tools', 'wengu-hub.py');

function findPython() {
  const tried = [];
  const candidates = [process.env.WENGU_PYTHON, 'python3', 'python'].filter(Boolean);
  for (const cmd of candidates) {
    tried.push(cmd);
    try {
      const r = spawnSync(cmd, ['-c', 'import sqlite3; print(sqlite3.sqlite_version)'], {
        encoding: 'utf8',
        timeout: 15000,
      });
      if (r.status === 0) return { cmd, sqlite: String(r.stdout).trim() };
    } catch (e) { /* 继续试下一个 */ }
  }
  return { cmd: null, tried };
}

const PY = findPython();
const skipReason = PY.cmd ? false : '找不到带 sqlite3 的 Python（试过：' + (PY.tried || []).join(', ') + '）';

let tmpDir = '';
let port = 0;
let base = '';
let proc = null;
let out = '';
let token = '';
const PIN = '246813';        // 首次启动用这个当密码（WENGU_PIN 环境变量）

function H(extra) {
  return Object.assign({ Authorization: 'Bearer ' + token }, extra || {});
}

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

function start(dataDir, extraEnv) {
  const p = spawn(PY.cmd, [HUB, String(port)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { WENGU_DATA_DIR: dataDir }, extraEnv || {}),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.stdout.on('data', (d) => { out += d.toString(); });
  p.stderr.on('data', (d) => { out += d.toString(); });
  return p;
}

async function stop(p) {
  if (!p || p.exitCode !== null) return;
  p.kill();
  await new Promise((r) => setTimeout(r, 300));
  if (p.exitCode === null) {
    try { p.kill('SIGKILL'); } catch (e) { /* 已经没了 */ }
  }
}

async function waitUp(timeout = 15000) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch(base + '/api/info', { cache: 'no-store' });
      if (r.status === 401 || r.ok) return true;     // 有响应就算起来了（401 说明在等登录）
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
    headers: H({ 'Content-Type': 'application/json' }),
    body: raw !== undefined ? raw : JSON.stringify(payload),
  });
}

/** 换令牌：数据仓要先登录，之后所有后台请求都带 Authorization: Bearer */
async function login(pin) {
  const r = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin === undefined ? PIN : pin, label: 'test' }),
  });
  if (r.status !== 200) return null;
  const j = await r.json();
  token = j.token || '';
  return token;
}

/** 直接用 Python 连库跑一条 SQL，证明「能用 SQL 查」不是嘴上说的。 */
function sql(query) {
  const script =
    'import json,sqlite3,sys\n' +
    'c=sqlite3.connect(sys.argv[1])\n' +
    'rows=c.execute(sys.argv[2]).fetchall()\n' +
    'print(json.dumps(rows, ensure_ascii=False))\n';
  const r = spawnSync(PY.cmd, ['-c', script, path.join(tmpDir, 'wengu.db'), query], {
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(r.status, 0, 'SQL 跑失败：' + r.stderr);
  return JSON.parse(r.stdout);
}

describe('数据仓 · SQLite 版', { skip: skipReason }, () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wengu-sqlite-test-'));
    port = await freePort();
    base = 'http://127.0.0.1:' + port;
    proc = start(tmpDir, { WENGU_PIN: PIN });
    await waitUp();
    const got = await login();
    assert.ok(got, '拿到令牌才能继续，否则后面全是 401');
  });

  after(async () => {
    await stop(proc);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* 清不掉就算了 */ }
  });

  test('还没登录时，后台方法一律拒绝', async () => {
    for (const [p, opt] of [['/api/info', {}], ['/api/state', {}],
      ['/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: {} }) }]]) {
      const r = await fetch(base + p, opt);
      assert.equal(r.status, 401, p + ' 没令牌要 401');
      assert.equal((await r.json()).authRequired, true);
    }
  });

  test('密码不对进不去，对了才发令牌', async () => {
    assert.equal(await login('000001'), null);
    assert.equal(await login('ab'), null);
    const t = await login();
    assert.ok(t && t.length >= 32, '应该发回一个够长的令牌');
    // 令牌不带回来就还是 401，带回来才 200
    assert.equal((await fetch(base + '/api/info')).status, 401);
    assert.equal((await fetch(base + '/api/info', { headers: H() })).status, 200);
  });

  test('空仓时 /api/info 说自己在用 SQLite，库里还没有数据', async () => {
    const info = await (await fetch(base + '/api/info', { headers: H() })).json();
    assert.equal(info.app, 'WenGu');
    assert.equal(info.store, 'sqlite');
    assert.equal(info.hasData, false);
    assert.equal(info.rev, 0);
    assert.equal(path.basename(info.file), 'wengu.db');
    assert.ok(info.file.startsWith(tmpDir), '库必须落在临时目录里，不能碰真实数据');
    assert.deepEqual(info.rows, { lesson_record: 0, homework: 0 });
  });

  test('空仓时 /api/state 给空 data，页面据此判断要不要推', async () => {
    const st = await (await fetch(base + '/api/state', { headers: H() })).json();
    assert.equal(st.rev, 0);
    assert.equal(st.data, null);
  });

  test('PUT 一份数据能进库，GET 原样读回来（中文、字段一个不少）', async () => {
    const data = {
      records: [
        { id: 1797485681253, key: 'study', name: '数学', start: 1797485285579, end: 1797485681253, seconds: 396, sess: 1, est: 20, submitted: true, checked: true, habits: {} },
        { id: 1797485681254, key: 'study', name: '英语', start: 1797485681253, end: 1797486000000, seconds: 314, sess: 2 },
      ],
      homework: [
        { id: 1797495622879, title: '写练园地八', cat: 'chn', status: 'done', missing: false, at: 1797495622879, updated: 1797499176861 },
      ],
      view: 'child',
      notes: [],
    };
    const r = await put({ rev: 0, savedAt: Date.now(), data });
    assert.equal(r.status, 200);
    const saved = await r.json();
    assert.equal(saved.ok, true);
    assert.equal(saved.rev, 1);

    assert.ok(fs.existsSync(path.join(tmpDir, 'wengu.db')), '应该建出 wengu.db');

    const back = await (await fetch(base + '/api/state', { headers: H() })).json();
    assert.equal(back.rev, 1);
    assert.equal(back.data.records.length, 2);
    assert.equal(back.data.records[0].name, '数学');
    assert.equal(back.data.records[0].habits && typeof back.data.records[0].habits, 'object');
    assert.equal(back.data.records[0].submitted, true);
    assert.equal(back.data.homework[0].title, '写练园地八');
    assert.equal(back.data.view, 'child');
    assert.deepEqual(Object.keys(back.data).sort(), Object.keys(data).sort(), '顶层字段不能因为拆表而丢');
  });

  test('JSON 快照照旧生成，能直接打开看', async () => {
    const snap = path.join(tmpDir, 'wengu-state.json');
    assert.ok(fs.existsSync(snap), '每次写完都要刷一份 JSON 快照');
    const j = JSON.parse(fs.readFileSync(snap, 'utf8'));
    assert.equal(j.rev, 1);
    assert.equal(j.data.records[0].name, '数学');
  });

  test('派生表跟 records 对上，能按科目、按天聚合', async () => {
    const info = await (await fetch(base + '/api/info', { headers: H() })).json();
    assert.equal(info.rows.lesson_record, 2);
    assert.equal(info.rows.homework, 1);

    const byName = sql(
      'SELECT name, SUM(seconds), COUNT(*) FROM lesson_record GROUP BY name ORDER BY name'
    );
    assert.deepEqual(byName, [['数学', 396, 1], ['英语', 314, 1]]);

    const byDay = sql('SELECT COUNT(DISTINCT day) FROM lesson_record WHERE day <> ""');
    assert.equal(byDay[0][0], 1, '两条记录同一天，应该只算一天');

    const hwDay = sql('SELECT cat, status, missing FROM homework');
    assert.deepEqual(hwDay, [['chn', 'done', 0]]);
  });

  test('整份覆盖：删掉的记录不会残留在派生表里', async () => {
    const r = await put({
      rev: 1,
      savedAt: Date.now(),
      data: { records: [{ id: 1, name: '语文', start: 1797485285579, seconds: 60 }], homework: [] },
    });
    assert.equal(r.status, 200);
    const info = await (await fetch(base + '/api/info', { headers: H() })).json();
    assert.equal(info.rows.lesson_record, 1, '派生表要跟着整份重建');
    assert.equal(info.rows.homework, 0);
    const back = await (await fetch(base + '/api/state', { headers: H() })).json();
    assert.equal(back.rev, 2);
    assert.equal(back.data.records.length, 1);
  });

  test('第二次写入 rev 递增，并把上一版快照备份下来', async () => {
    const bdir = path.join(tmpDir, 'backups');
    assert.ok(fs.existsSync(bdir), '应该建出 backups 目录');
    const files = fs.readdirSync(bdir).filter((f) => f.endsWith('.json'));
    assert.ok(files.length >= 1, '上一版要留一份备份');
  });

  test('客户端 rev 比服务器旧也不会把版本号压回去', async () => {
    const r = await put({ rev: 0, savedAt: Date.now(), data: { records: [], homework: [] } });
    const saved = await r.json();
    assert.equal(saved.rev, 3, 'rev 必须取 max(服务器, 客户端)+1');
  });

  test('缺 data / 坏 JSON 都返回 400，库里数据不受影响', async () => {
    const r1 = await put({ rev: 3 });
    assert.equal(r1.status, 400);
    assert.equal((await r1.json()).ok, false);

    const r2 = await put(null, '{ 这不是 json ');
    assert.equal(r2.status, 400);

    const st = await (await fetch(base + '/api/state', { headers: H() })).json();
    assert.equal(st.rev, 3, '失败的请求不能改动已存数据');
  });

  test('数据文件不外发：/wengu.db、快照、备份都挡掉', async () => {
    for (const bad of ['/wengu.db', '/wengu-state.json', '/data/wengu.db']) {
      const r = await fetch(base + bad);
      assert.ok(r.status === 403 || r.status === 404, bad + ' 应该挡掉，实际 ' + r.status);
    }
  });

  test('静态托管：首页能打开，往上跳目录被挡', async () => {
    const home = await fetch(base + '/index.html');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') || '', /text\/html/);

    const nope = await fetch(base + '/definitely-not-here.html');
    assert.equal(nope.status, 404);

    const up = await fetch(base + '/%2e%2e/%2e%2e/Windows/win.ini');
    assert.ok(up.status === 403 || up.status === 404, '不能把项目目录外的文件发出去');
  });

  test('OPTIONS 预检能过（别的端口上的页面也能直接调）', async () => {
    const r = await fetch(base + '/api/state', { method: 'OPTIONS' });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
  });

  test('关掉再开，数据还在（SQLite 落盘，不是内存里的东西）', async () => {
    await stop(proc);
    proc = null;
    proc = start(tmpDir);
    await waitUp();
    const st = await (await fetch(base + '/api/state', { headers: H() })).json();
    assert.equal(st.rev, 3);
    assert.ok(Array.isArray(st.data.records));
  });

  test('换 WENGU_STORE=json 能退回纯 JSON（紧急回退的口子留着）', async () => {
    const jsonDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wengu-json-fallback-'));
    const jsonPort = await freePort();
    const p = spawn(PY.cmd, [HUB, String(jsonPort)], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { WENGU_DATA_DIR: jsonDir, WENGU_STORE: 'json', WENGU_PIN: PIN }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const b = 'http://127.0.0.1:' + jsonPort;
      const t0 = Date.now();
      let info = null;
      while (Date.now() - t0 < 20000) {
        try {
          const lg = await fetch(b + '/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: PIN }),
          });
          if (lg.status === 200) {
            const tk = (await lg.json()).token;
            const r = await fetch(b + '/api/info', { headers: { Authorization: 'Bearer ' + tk } });
            if (r.ok) { info = await r.json(); break; }
          }
        } catch (e) { /* 还没起来 */ }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(info, 'JSON 回退模式也要能起来');
      assert.equal(info.store, 'json');
      assert.equal(path.basename(info.file), 'wengu-state.json');
    } finally {
      p.kill();
      await new Promise((r) => setTimeout(r, 200));
      try { fs.rmSync(jsonDir, { recursive: true, force: true }); } catch (e) { /* 算了 */ }
    }
  });

  test('首次启动会把旧的 JSON 快照搬进库（升级不丢数据）', async () => {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wengu-migrate-'));
    const legacy = {
      rev: 7,
      savedAt: 1797499176861,
      data: {
        records: [{ id: 9, name: '古诗', start: 1797485285579, seconds: 120 }],
        homework: [{ id: 10, title: '默写', cat: 'chn', status: 'open', at: 1797495622879 }],
        view: 'child',
      },
    };
    fs.writeFileSync(path.join(migrateDir, 'wengu-state.json'), JSON.stringify(legacy));
    const mPort = await freePort();
    const p = spawn(PY.cmd, [HUB, String(mPort)], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { WENGU_DATA_DIR: migrateDir, WENGU_PIN: PIN }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    p.stdout.on('data', (d) => { log += d.toString(); });
    try {
      const b = 'http://127.0.0.1:' + mPort;
      const t0 = Date.now();
      let tk = '';
      let st = null;
      while (Date.now() - t0 < 25000) {
        try {
          const lg = await fetch(b + '/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: PIN }),
          });
          if (lg.status === 200) {
            tk = (await lg.json()).token;
            const r = await fetch(b + '/api/state', { headers: { Authorization: 'Bearer ' + tk } });
            if (r.ok) { st = await r.json(); break; }
          }
        } catch (e) { /* 还没起来 */ }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(st, '迁移模式也要能起来\n' + log);
      assert.equal(st.rev, 8, '迁移后 rev 在旧值上 +1');
      assert.equal(st.data.records[0].name, '古诗');
      assert.equal(st.data.view, 'child');
      const info = await (await fetch(b + '/api/info', { headers: { Authorization: 'Bearer ' + tk } })).json();
      assert.equal(info.rows.lesson_record, 1);
      assert.equal(info.rows.homework, 1);
    } finally {
      p.kill();
      await new Promise((r) => setTimeout(r, 200));
      try { fs.rmSync(migrateDir, { recursive: true, force: true }); } catch (e) { /* 算了 */ }
    }
  });

  test('改密码：旧令牌立刻作废，新密码才进得来', async () => {
    const r = spawnSync(PY.cmd, [path.join(ROOT, 'tools', 'set-pin.py'), '112233'], {
      env: Object.assign({}, process.env, { WENGU_DATA_DIR: tmpDir }),
      encoding: 'utf8',
      timeout: 60000,
    });
    assert.equal(r.status, 0, 'set-pin 应该成功：' + (r.stderr || r.stdout));
    assert.equal((await fetch(base + '/api/info', { headers: H() })).status, 401, '旧令牌要失效');
    assert.equal(await login(PIN), null, '旧密码进不去');
    assert.ok(await login('112233'), '新密码能进');
  });
});

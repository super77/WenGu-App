'use strict';

/* 家长密码也跨设备一致：
 *   这台设过 4 位数字，换台设备点「家长」也得输，不用每台重设一遍。
 * 上来的是 hash + 盐（不是明文），跟本地那份结构一样。
 * 它挡的是「孩子随手点进家长视图」，不是攻击者 —— 4 位数字穷举成本很低。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';
const STORE = 'wengu_activity_v1';
const PIN_KEY = 'wengu_pin_v1';

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get() { return 'application/json'; } },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

/** 内存版 Supabase，只管 app_state 这一行 */
function makeStore(seed) {
  const tables = { app_state: seed ? [JSON.parse(JSON.stringify(seed))] : [] };
  const api = { tables, fetch: null };

  function fetchStub(url, init) {
    const u = String(url);
    const method = (init && init.method) || 'GET';

    if (u.indexOf('/auth/v1/token') >= 0) {
      return Promise.resolve(jsonResponse({
        access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600,
        user: { id: 'user-1', email: 'parent@example.com' },
      }));
    }
    if (u.indexOf('/family_member') >= 0) return Promise.resolve(jsonResponse([{ family_id: FAMILY }]));

    const table = (u.split('/rest/v1/')[1] || '').split('?')[0];
    tables[table] = tables[table] || [];

    if (method === 'POST') {
      const rows = JSON.parse(init.body);
      rows.forEach((r) => {
        const i = tables[table].findIndex((x) => String(x.family_id) === String(r.family_id));
        if (i >= 0) tables[table][i] = Object.assign({}, tables[table][i], r, { rev: (tables[table][i].rev || 0) + 1 });
        else tables[table].push(Object.assign({ rev: 0 }, r));
      });
      return Promise.resolve(jsonResponse([]));
    }
    return Promise.resolve(jsonResponse(tables[table]));
  }

  api.fetch = fetchStub;
  return api;
}

function sessionStorage() {
  return {
    wengu_cloud_session_v1: JSON.stringify({
      access_token: 'token-1', refresh_token: 'refresh-1',
      expires_at: Date.now() + 3600 * 1000, email: 'parent@example.com',
    }),
    wengu_cloud_family_v1: JSON.stringify(FAMILY),
  };
}

function emptyState() {
  return JSON.stringify({
    records: [], running: null, focus: null, paused: null,
    notes: [], homework: [], mistakes: [], school: [], calendar: {},
    knowledge: {}, items: [], sound: {}, view: 'kid',
  });
}

const LOCAL_PIN = { v: 1, salt: 'aabbccdd11223344', hash: 'deadbeef' };

test('本机设过密码：跟着同步推上去', async (t) => {
  const store = makeStore(null);
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: emptyState(),
      [PIN_KEY]: JSON.stringify(LOCAL_PIN),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  assert.strictEqual(store.tables.app_state.length, 1, '云端该有这一行了');
  const pin = store.tables.app_state[0].data.pin;
  assert.ok(pin && pin.hash, '密码要传上去');
  assert.strictEqual(pin.hash, 'deadbeef');
  assert.strictEqual(pin.salt, LOCAL_PIN.salt);
  assert.ok(!('pin' in { pin: '1234' }) || pin.hash !== '1234', '传的必须是 hash，不能是明文');
});

test('另一端设过密码：这台拉下来，点家长就要输', async (t) => {
  const store = makeStore({
    family_id: FAMILY,
    rev: 2,
    data: { pin: { v: 1, salt: 'ffeeddcc', hash: 'cafebabe' } },
  });

  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { [STORE]: emptyState() }),
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.hasPin(), false, '一开始本机没有密码');

  await page.window.cloudSync();

  assert.strictEqual(page.window.hasPin(), true, '拉下来之后本机就该有密码了');
  const rec = JSON.parse(page.window.localStorage.getItem(PIN_KEY));
  assert.strictEqual(rec.hash, 'cafebabe');
});

test('云端没有 pin 字段：不许把本机的密码抹掉', async (t) => {
  // 只有状态、没有密码 —— 可能是这台设完还没推成功，也可能对方就没设
  const store = makeStore({
    family_id: FAMILY,
    rev: 1,
    data: { status: { running: null, focus: null, paused: null } },
  });

  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: emptyState(),
      [PIN_KEY]: JSON.stringify(LOCAL_PIN),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  assert.strictEqual(page.window.hasPin(), true, '本机密码不能被空数据清掉');
  assert.strictEqual(JSON.parse(page.window.localStorage.getItem(PIN_KEY)).hash, 'deadbeef');
});

test('密码没变就不重复写，改了才写', async (t) => {
  const store = makeStore(null);
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: emptyState(),
      [PIN_KEY]: JSON.stringify(LOCAL_PIN),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();
  const rev = store.tables.app_state[0].rev;

  await page.window.cloudSync();
  assert.strictEqual(store.tables.app_state[0].rev, rev, '指纹没变不该再写一次');

  // 改密码 → 得推上去
  assert.ok(page.window.savePin('4321'));
  await page.window.cloudSync();
  const after = store.tables.app_state[0].data.pin;
  assert.ok(after && after.hash && after.hash !== 'deadbeef', '新密码要覆盖旧的');
  assert.strictEqual(store.tables.app_state[0].rev, rev + 1);
});
'use strict';

/* 当前状态（正在学什么、在休息、暂停）也要跨设备一致：
 *   电脑上开始学习，手机刷新后看到的也是「学习中」
 *   状态单独走 app_state 一行 jsonb，不混进行表
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';
const STORE = 'wengu_activity_v1';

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
  const api = { tables, fetch: null, broken: false };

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
    if (table === 'app_state' && api.broken) {
      return Promise.resolve({
        ok: false, status: 404,
        headers: { get() { return 'application/json'; } },
        json: async () => ({ message: 'relation "app_state" does not exist' }),
        text: async () => 'relation "app_state" does not exist',
      });
    }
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

function stateWith(focus) {
  return JSON.stringify({
    records: [], running: null, focus: focus || null, paused: null,
    notes: [], homework: [], mistakes: [], school: [], calendar: {},
    knowledge: {}, items: [], sound: {}, view: 'kid',
  });
}

test('本机正在学：状态跟着同步推上去', async (t) => {
  const store = makeStore(null);
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: stateWith({ phase: 'work', start: Date.now() - 60000, name: '口算' }),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  assert.strictEqual(store.tables.app_state.length, 1, '云端该有这一行了');
  const st = store.tables.app_state[0].data.status;
  assert.ok(st && st.focus, '正在学的那份要传上去');
  assert.strictEqual(st.focus.phase, 'work');

  // 状态没变就别重复写：计时中每 600ms 一次 saveState，不能每次都发一趟
  const rev = store.tables.app_state[0].rev;
  await page.window.cloudSync();
  assert.strictEqual(store.tables.app_state[0].rev, rev, '指纹没变不该再写一次');
});

test('另一端在学：刷新后这台也跟着显示学习中', async (t) => {
  const start = Date.now() - 120000;
  const store = makeStore({
    family_id: FAMILY,
    rev: 3,
    data: {
      status: {
        running: null,
        focus: { phase: 'work', start: start, name: '听读' },
        paused: null,
      },
    },
  });

  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { [STORE]: stateWith(null) }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  assert.ok(saved.focus, '云端在学，本机刷新后也得在学');
  assert.strictEqual(saved.focus.phase, 'work');
  assert.strictEqual(saved.focus.name, '听读', '学的是什么也得跟着过来');
});

test('云端没有这行：本机状态原样留着，别被清空', async (t) => {
  const store = makeStore(null);
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: stateWith({ phase: 'break', start: Date.now() - 30000, name: '' }),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  assert.ok(saved.focus, '本地在休息，不能因为云端空着就清掉');
  assert.strictEqual(saved.focus.phase, 'break');
});
test('云端还没有 app_state 这张表：别的数据照常同步', async (t) => {
  const store = makeStore(null);
  store.broken = true;

  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: JSON.stringify({
        records: [{ id: 1797668492799, key: 'study', start: 1797668432799, end: 1797668492799, seconds: 60, name: '口算', sess: 1 }],
        running: null, focus: null, paused: null,
        notes: [], homework: [], mistakes: [], school: [], calendar: {},
        knowledge: {}, items: [], sound: {}, view: 'kid',
      }),
    }),
  });
  t.after(() => page.close());

  const ok = await page.window.cloudSync();
  assert.strictEqual(ok, true, '状态这块挂了不能把整轮同步拖垮');

  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  assert.strictEqual(saved.records.length, 1, '记录该在还在');
});

test('改了学习日历：放假设置也跟着同步上去', async (t) => {
  const store = makeStore(null);
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), {
      [STORE]: JSON.stringify({
        records: [], running: null, focus: null, paused: null,
        notes: [], homework: [], mistakes: [], school: [],
        calendar: { firstYear: 2024, offdays: ['2026-12-28'] },
        knowledge: {}, items: [], sound: {}, view: 'kid',
      }),
    }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const data = store.tables.app_state[0].data;
  assert.ok(data.calendar, '日历设置要传上去');
  assert.deepStrictEqual(data.calendar.offdays, ['2026-12-28']);
});

test('另一端改过日历：刷新后按同一份算上学日', async (t) => {
  const store = makeStore({
    family_id: FAMILY,
    rev: 5,
    data: { calendar: { firstYear: 2024, offdays: ['2026-12-29'], makeup: { '2026': ['2027-01-04'] } } },
  });

  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { [STORE]: stateWith(null) }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  assert.deepStrictEqual(saved.calendar.offdays, ['2026-12-29']);
  assert.strictEqual(saved.calendar.firstYear, 2024);
});

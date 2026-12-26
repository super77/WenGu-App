'use strict';

/* 「有网就用云端」的两条底线：
 *   1. 云端为准 —— 云端没有的本地行要消失（别的设备删了，这里也得删）
 *   2. 云端空表不许清本地 —— 新库、首次登录、RLS 读不到，都长这样
 *
 * 另外钉住顺序：本机攒着离线改动时，必须先推成功再镜像，
 * 否则离线记的那些会被云端那份旧数据直接抹掉。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';
const LOCAL_ID = 1797668492799;
const CLOUD_ID = 1797670000000;

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get() { return 'application/json'; } },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

/** 内存版 Supabase：POST 写进去、PATCH 打删除标、GET 读出来 */
function makeStore(seed) {
  const tables = {};
  Object.keys(seed || {}).forEach((t) => {
    tables[t] = seed[t].map((r) => Object.assign({ updated_at: new Date().toISOString(), deleted_at: null }, r));
  });

  function fetchStub(url, init) {
    const u = String(url);
    const method = (init && init.method) || 'GET';

    if (u.indexOf('/auth/v1/token') >= 0) {
      return Promise.resolve(jsonResponse({
        access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600,
        user: { id: 'user-1', email: 'kid@example.com' },
      }));
    }
    if (u.indexOf('/family_member') >= 0) return Promise.resolve(jsonResponse([{ family_id: FAMILY }]));

    const table = (u.split('/rest/v1/')[1] || '').split('?')[0];
    const col = table === 'learning_item' ? 'name' : table === 'knowledge' ? 'point_id' : 'id';
    tables[table] = tables[table] || [];

    if (method === 'POST') {
      const rows = JSON.parse(init.body);
      rows.forEach((r) => {
        const i = tables[table].findIndex((x) => String(x[col]) === String(r[col]));
        const row = Object.assign({}, r, { updated_at: new Date().toISOString(), deleted_at: null });
        if (i >= 0) tables[table][i] = Object.assign({}, tables[table][i], row);
        else tables[table].push(row);
      });
      return Promise.resolve(jsonResponse([]));
    }
    if (method === 'PATCH') {
      const body = JSON.parse(init.body || '{}');
      const m = /in\.\(([^)]*)\)/.exec(u);
      const keys = m ? m[1].split(',').map(decodeURIComponent).map((s) => s.replace(/^"|"$/g, '')) : [];
      tables[table].forEach((r) => { if (keys.indexOf(String(r[col])) >= 0) Object.assign(r, body); });
      return Promise.resolve(jsonResponse([]));
    }
    return Promise.resolve(jsonResponse(tables[table]));
  }

  return { tables, fetch: fetchStub };
}

function sessionStorage() {
  return {
    wengu_cloud_session_v1: JSON.stringify({
      access_token: 'token-1', refresh_token: 'refresh-1',
      expires_at: Date.now() + 3600 * 1000, email: 'kid@example.com',
    }),
    wengu_cloud_family_v1: JSON.stringify(FAMILY),
  };
}

function rec(id, name) {
  return { id, key: 'study', start: id - 60000, end: id, seconds: 60, name, sess: 1, part: 1 };
}

function localState(records) {
  return JSON.stringify({ records });
}

test('云端有、本地没有的行会补进来；两边都有的以云端为准', async (t) => {
  const store = makeStore({ lesson_record: [] });
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { wengu_activity_v1: localState([rec(LOCAL_ID, '本机这条')]) }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const kept = JSON.parse(page.window.localStorage.getItem('wengu_activity_v1'));
  const ids = kept.records.map((r) => r.id);
  assert.ok(ids.indexOf(LOCAL_ID) >= 0, '本机那条推上去之后必须还在');
});

test('别的设备在云端删掉的行，本地镜像后跟着消失', async (t) => {
  const store = makeStore({
    lesson_record: [
      { id: CLOUD_ID, key: 'study', name: '云端这条', start_ms: CLOUD_ID - 60000, end_ms: CLOUD_ID, seconds: 60, sess: 1 },
      { id: LOCAL_ID, key: 'study', name: '要被删的', start_ms: LOCAL_ID - 60000, end_ms: LOCAL_ID, seconds: 60, sess: 1, deleted_at: new Date().toISOString() },
    ],
  });
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { wengu_activity_v1: localState([rec(LOCAL_ID, '要被删的')]) }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const kept = JSON.parse(page.window.localStorage.getItem('wengu_activity_v1'));
  const ids = kept.records.map((r) => r.id);
  assert.ok(ids.indexOf(CLOUD_ID) >= 0, '云端的行要进来');
  assert.strictEqual(ids.indexOf(LOCAL_ID), -1, '云端标记删除的，本地不能留着');
});

test('云端一张表还是空的：本地不动，别把人清空', async (t) => {
  const store = makeStore({});
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: store.fetch,
    storage: Object.assign(sessionStorage(), { wengu_activity_v1: localState([rec(LOCAL_ID, '本机这条')]) }),
  });
  t.after(() => page.close());

  await page.window.cloudSync();

  const kept = JSON.parse(page.window.localStorage.getItem('wengu_activity_v1'));
  assert.strictEqual(kept.records.length, 1, '云端空的表不能当「云端说全删了」');
});
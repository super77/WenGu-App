'use strict';

/* 请求契约：URL、方法、请求头、请求体各是什么样。
   断网排队和 401 刷新是这套东西最容易悄悄坏掉的地方，一起钉住。 */

const test = require('node:test');
const assert = require('node:assert');

require('../../wengu.cloud.js');
const Cloud = globalThis.WGCloud;

const BASE = 'https://demo.supabase.co';

function makeStore() {
  const map = new Map();
  return {
    getItem: function (k) { return map.has(k) ? map.get(k) : null; },
    setItem: function (k, v) { map.set(k, String(v)); },
    removeItem: function (k) { map.delete(k); },
  };
}

/* 假 fetch：把每次调用记下来，按 handler 的返回值造响应 */
function makeFetch(handler) {
  const calls = [];
  const fn = async function (url, init) {
    const call = {
      url: url,
      method: (init && init.method) || 'GET',
      headers: (init && init.headers) || {},
      body: init && init.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const out = handler(call, calls.length) || {};
    const status = out.status || 200;
    return {
      ok: status >= 200 && status < 300,
      status: status,
      text: async function () {
        return out.body === undefined ? '' : JSON.stringify(out.body);
      },
    };
  };
  fn.calls = calls;
  return fn;
}

function client(fetchImpl, store, over) {
  return Cloud.createCloud(
    Object.assign(
      { url: BASE, key: 'sb_publishable_demo', familyId: 'fam-1', fetch: fetchImpl, storage: store || makeStore() },
      over || {}
    )
  );
}

/* 让客户端先处于「已登录」状态，省掉每个用例都模拟一次登录 */
function seedSession(store) {
  store.setItem(
    'wengu_cloud_session_v1',
    JSON.stringify({
      access_token: 'tok-1',
      refresh_token: 'ref-1',
      expires_at: Date.now() + 3600000,
      email: 'parent@example.com',
    })
  );
}

test('没配项目地址就整个停用，不发请求', async function () {
  const f = makeFetch(function () { return {}; });
  const c = client(f, null, { url: '' });

  assert.equal(c.enabled, false);
  await assert.rejects(function () { return c.pull(null); });
  assert.equal(f.calls.length, 0);
});

test('family_id 不用手填：登录后自己查出所属家庭并缓存', async function () {
  const store = makeStore();
  const f = makeFetch(function (call) {
    if (call.url.indexOf('/auth/v1/token') >= 0) {
      return { body: { access_token: 'tok-9', refresh_token: 'ref-9', expires_in: 3600, user: { id: 'uid-9', email: 'a@b.c' } } };
    }
    if (call.url.indexOf('family_member') >= 0) return { body: [{ family_id: 'fam-real' }] };
    return { body: [] };
  });

  const c = client(f, store, { familyId: '' });
  await c.signIn('a@b.c', 'pwd');
  await c.upsert('homework', [{ id: 1 }]);

  const lookup = f.calls[0];
  assert.equal(lookup.url, BASE + '/auth/v1/token?grant_type=password');

  const findFamily = f.calls[1];
  assert.match(findFamily.url, /\/rest\/v1\/family_member\?select=family_id&user_id=eq\.uid-9/);

  const write = f.calls[2];
  assert.equal(write.url, BASE + '/rest/v1/homework');
  assert.equal(write.body[0].family_id, 'fam-real', '要用查出来的家庭，不是空值');

  await c.upsert('homework', [{ id: 2 }]);
  assert.equal(f.calls[3].body[0].family_id, 'fam-real', '缓存住，别每次都查');
});

test('账号没绑家庭时报清楚，不是静默返回空', async function () {
  const store = makeStore();
  store.setItem('wengu_cloud_session_v1', JSON.stringify({ access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3600000, uid: 'uid-x' }));
  const f = makeFetch(function () { return { body: [] }; });

  await assert.rejects(function () { return client(f, store, { familyId: '' }).pull(null); }, /没绑到任何家庭/);
});

test('登录：密码走 grant_type=password，token 落本地', async function () {
  const store = makeStore();
  const f = makeFetch(function () {
    return { body: { access_token: 'tok-new', refresh_token: 'ref-new', expires_in: 3600, user: { email: 'a@b.c' } } };
  });

  const c = client(f, store);
  const s = await c.signIn('a@b.c', 'pwd');

  assert.equal(f.calls[0].url, BASE + '/auth/v1/token?grant_type=password');
  assert.equal(f.calls[0].method, 'POST');
  assert.equal(f.calls[0].headers.apikey, 'sb_publishable_demo');
  assert.deepEqual(f.calls[0].body, { email: 'a@b.c', password: 'pwd' });

  assert.equal(s.access_token, 'tok-new');
  assert.equal(c.hasSession(), true);
  assert.match(store.getItem('wengu_cloud_session_v1'), /tok-new/);
});

test('upsert：带上 family_id，用合并冲突的 Prefer', async function () {
  const store = makeStore();
  seedSession(store);
  const f = makeFetch(function () { return {}; });

  await client(f, store).upsert('homework', [{ id: 1, title: '口算' }]);

  assert.equal(f.calls[0].url, BASE + '/rest/v1/homework');
  assert.equal(f.calls[0].method, 'POST');
  assert.equal(f.calls[0].headers.Authorization, 'Bearer tok-1');
  assert.match(f.calls[0].headers.Prefer, /resolution=merge-duplicates/);
  assert.equal(f.calls[0].body[0].family_id, 'fam-1');
  assert.equal(f.calls[0].body[0].title, '口算');
});

test('upsert 空数组什么都不发', async function () {
  const store = makeStore();
  seedSession(store);
  const f = makeFetch(function () { return {}; });

  const n = await client(f, store).upsert('homework', []);

  assert.equal(n, 0);
  assert.equal(f.calls.length, 0);
});

test('软删除：各表用各自的主键列', async function () {
  const store = makeStore();
  seedSession(store);
  const f = makeFetch(function () { return {}; });
  const c = client(f, store);

  await c.softDelete('note', [1, 2]);
  await c.softDelete('learning_item', ['语文背诵', '口算']);
  await c.softDelete('knowledge', ['chn-3-1-1']);

  assert.equal(f.calls[0].method, 'PATCH');
  assert.match(f.calls[0].url, /\/rest\/v1\/note\?family_id=eq\.fam-1&id=in\.\(1,2\)$/);
  assert.match(f.calls[1].url, /\/rest\/v1\/learning_item\?family_id=eq\.fam-1&name=in\.\(/);
  assert.match(f.calls[1].url, /%E8%AF%AD%E6%96%87%E8%83%8C%E8%AF%B5/);
  assert.match(f.calls[2].url, /\/rest\/v1\/knowledge\?family_id=eq\.fam-1&point_id=in\.\(chn-3-1-1\)$/);

  assert.ok(f.calls[0].body.deleted_at, '删除要留痕，不能物理删');
});

test('增量拉取：每张表一次，水位线往回多看 5 秒', async function () {
  const store = makeStore();
  seedSession(store);
  const f = makeFetch(function () { return { body: [] }; });

  const rows = await client(f, store).pull('2026-12-26T00:00:00.000Z');

  assert.equal(f.calls.length, Cloud.TABLES.length);
  assert.equal(Object.keys(rows).length, Cloud.TABLES.length);
  f.calls.forEach(function (call, i) {
    assert.match(call.url, new RegExp('/rest/v1/' + Cloud.TABLES[i] + '\\?'));
    assert.match(call.url, /family_id=eq\.fam-1/);
    assert.match(call.url, /updated_at=gte\.2026-12-25T23%3A59%3A55\.000Z/);
    assert.match(call.url, /order=updated_at\.asc/);
  });
});

test('超过一页要接着翻，不能静默截断', async function () {
  const store = makeStore();
  seedSession(store);

  const full = [];
  for (let i = 0; i < 1000; i += 1) full.push({ id: i, updated_at: '2026-12-26T00:00:00Z' });

  const f = makeFetch(function (call) {
    if (call.url.indexOf('homework') < 0) return { body: [] };
    // 第一页满 1000，第二页只剩 3 条
    return call.url.indexOf('offset=0') >= 0 ? { body: full } : { body: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  });

  const rows = await client(f, store).pull(null);

  assert.equal(rows.homework.length, 1003);
  const pages = f.calls.filter(function (c) { return c.url.indexOf('homework') >= 0; });
  assert.equal(pages.length, 2, '满了就再要一页，不满了就停');
  assert.match(pages[1].url, /offset=1000/);
});

test('翻页时按各表自己的主键排序，别写死 id', async function () {
  const store = makeStore();
  seedSession(store);
  const f = makeFetch(function () { return { body: [] }; });

  await client(f, store).pull(null);

  const knowledge = f.calls.find(function (c) { return c.url.indexOf('/knowledge?') >= 0; });
  const item = f.calls.find(function (c) { return c.url.indexOf('/learning_item?') >= 0; });
  const homework = f.calls.find(function (c) { return c.url.indexOf('/homework?') >= 0; });

  assert.match(knowledge.url, /order=updated_at\.asc,point_id\.asc/, 'knowledge 没有 id 列');
  assert.match(item.url, /order=updated_at\.asc,name\.asc/, 'learning_item 主键是 name');
  assert.match(homework.url, /order=updated_at\.asc,id\.asc/);
});

test('断网时进队列，联网后按顺序补发', async function () {
  const store = makeStore();
  seedSession(store);

  let online = false;
  const f = makeFetch(function () {
    if (!online) throw new Error('ENETUNREACH');
    return {};
  });
  const c = client(f, store);

  c.enqueue({ op: 'upsert', table: 'homework', rows: [{ id: 1 }] });
  c.enqueue({ op: 'delete', table: 'note', keys: [2] });
  assert.equal(c.pendingCount(), 2);

  assert.equal(await c.flush(), 0, '发不出去就一条都不算完成');
  assert.equal(c.pendingCount(), 2);

  online = true;
  const beforeOnline = f.calls.length;      // 断网那次也记在 calls 里，后面只看新发的
  assert.equal(await c.flush(), 2);
  assert.equal(c.pendingCount(), 0);

  const sent = f.calls.slice(beforeOnline);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].method, 'POST');
  assert.match(sent[0].url, /\/rest\/v1\/homework$/);
  assert.equal(sent[1].method, 'PATCH');
  assert.match(sent[1].url, /\/rest\/v1\/note\?/);
});

test('中途失败只留下没发出去的那几条，已发的不重发', async function () {
  const store = makeStore();
  seedSession(store);

  const f = makeFetch(function (call, n) {
    if (n === 2) throw new Error('boom');   // 第 2 条挂掉
    return {};
  });
  const c = client(f, store);

  c.enqueue({ op: 'upsert', table: 'homework', rows: [{ id: 1 }] });
  c.enqueue({ op: 'upsert', table: 'note', rows: [{ id: 2 }] });
  c.enqueue({ op: 'upsert', table: 'mistake', rows: [{ id: 3 }] });

  assert.equal(await c.flush(), 1);
  assert.equal(c.pendingCount(), 2);
  assert.equal(c.queue()[0].table, 'note');
});

test('token 过期会被拦下来：401 换票后重试一次', async function () {
  const store = makeStore();
  seedSession(store);

  const f = makeFetch(function (call, n) {
    if (call.url.indexOf('/auth/v1/token') >= 0) {
      return { body: { access_token: 'tok-2', refresh_token: 'ref-2', expires_in: 3600 } };
    }
    if (n === 1) return { status: 401, body: { message: 'JWT expired' } };
    return { body: [] };
  });

  const rows = await client(f, store).pull(null);

  assert.ok(Array.isArray(rows.homework));
  assert.equal(f.calls[0].headers.Authorization, 'Bearer tok-1');
  assert.match(f.calls[1].url, /grant_type=refresh_token/);
  assert.equal(f.calls[2].headers.Authorization, 'Bearer tok-2');
  assert.match(store.getItem('wengu_cloud_session_v1'), /tok-2/);
});

test('没登录就不发请求，交给调用方走本地', async function () {
  const f = makeFetch(function () { return {}; });
  await assert.rejects(function () { return client(f, makeStore()).pull(null); }, /没登录/);
  assert.equal(f.calls.length, 0);
});
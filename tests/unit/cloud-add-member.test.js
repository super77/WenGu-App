'use strict';

/* 管理员直接加成员：不走邀请码。
 *   前端只能用官方的 /auth/v1/signup 建号（密码得让 GoTrue 自己 hash），
 *   建完把 user id 交给库里的 admin_bind_member 绑进家。
 * 这里锁住四件事：建号成功会绑定、邮箱早注册过就复用老账号、确认邮件开着时如实报告、
 * 密码不合规时一个请求都不发。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';
const STORE = 'wengu_activity_v1';

function jsonResponse(data, ok, status) {
  return {
    ok: ok !== false,
    status: status || 200,
    headers: { get() { return 'application/json'; } },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function sessionStorage() {
  return {
    wengu_cloud_session_v1: JSON.stringify({
      access_token: 'token-1', refresh_token: 'refresh-1',
      expires_at: Date.now() + 3600 * 1000, email: 'parent@example.com', uid: 'user-1',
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

/** 记下每次请求，方便断言「该发的发了、不该发的没发」 */
function makeApi(opts) {
  const conf = opts || {};
  const calls = [];

  function fetchStub(url, init) {
    const u = String(url);
    const method = (init && init.method) || 'GET';
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, method: method, body: body });

    if (u.indexOf('/auth/v1/signup') >= 0) {
      if (conf.signupError) {
        return Promise.resolve(jsonResponse(
          { code: 'user_already_exists', message: 'User already registered' }, false, 400
        ));
      }
      return Promise.resolve(jsonResponse({
        user: { id: conf.newUid || 'user-new', email: body.email, email_confirmed_at: conf.confirmed ? '2026-12-28T00:00:00Z' : null },
        session: conf.confirmed ? { access_token: 'kid-token' } : null,
        access_token: conf.confirmed ? 'kid-token' : undefined,
      }));
    }

    if (u.indexOf('/rest/v1/rpc/admin_create_member') >= 0) {
      if (conf.createError) {
        return Promise.resolve(jsonResponse(
          { code: conf.createCode || 'P0005', message: conf.createError }, false, 400
        ));
      }
      return Promise.resolve(jsonResponse(conf.createUid || 'user-made'));
    }
    if (u.indexOf('/rest/v1/rpc/admin_find_user') >= 0) {
      return Promise.resolve(jsonResponse(conf.foundUid || null));
    }
    if (u.indexOf('/rest/v1/rpc/admin_bind_member') >= 0) {
      if (conf.bindError) return Promise.resolve(jsonResponse({ message: conf.bindError }, false, 400));
      return Promise.resolve(jsonResponse(FAMILY));
    }
    if (u.indexOf('/auth/v1/token') >= 0) {
      return Promise.resolve(jsonResponse({
        access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600,
        user: { id: 'user-1', email: 'parent@example.com' },
      }));
    }
    if (u.indexOf('/family_member') >= 0) return Promise.resolve(jsonResponse([{ family_id: FAMILY }]));
    return Promise.resolve(jsonResponse([]));
  }

  return { fetch: fetchStub, calls: calls };
}

async function open(t, api) {
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: api.fetch,
    storage: Object.assign(sessionStorage(), { [STORE]: emptyState() }),
  });
  t.after(() => page.close());
  return page;
}

test('填邮箱和密码：建号 → 绑进家，报告「还要点确认邮件」', async (t) => {
  const api = makeApi({ newUid: 'user-new', confirmed: false });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('new@example.com', 'abcd1234');

  assert.strictEqual(out.uid, 'user-new');
  assert.strictEqual(out.confirmed, false, '项目开着邮箱确认，要如实告诉家长还得去点邮件');
  assert.strictEqual(out.existed, false);
  assert.strictEqual(out.familyId, FAMILY);

  const bind = api.calls.filter((c) => c.url.indexOf('admin_bind_member') >= 0)[0];
  assert.ok(bind, '必须调 admin_bind_member');
  assert.strictEqual(bind.body.p_user, 'user-new');

  const ses = JSON.parse(page.window.localStorage.getItem('wengu_cloud_session_v1'));
  assert.strictEqual(ses.uid, 'user-1', '管理员的登录态不能被新账号顶掉');
});

test('确认邮件关着：signup 直接给会话，成员当场能登录', async (t) => {
  const api = makeApi({ newUid: 'user-new', confirmed: true });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('new@example.com', 'abcd1234');
  assert.strictEqual(out.confirmed, true);
});

test('邮箱早注册过：复用老账号拉进家，不报错', async (t) => {
  const api = makeApi({ signupError: true, foundUid: 'user-old' });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('old@example.com', 'abcd1234');

  assert.strictEqual(out.existed, true, '要告诉家长这是老账号');
  assert.strictEqual(out.uid, 'user-old');
  assert.strictEqual(out.confirmed, true);
  const bind = api.calls.filter((c) => c.url.indexOf('admin_bind_member') >= 0)[0];
  assert.strictEqual(bind.body.p_user, 'user-old');
});

test('密码不到 6 位：一个请求都不发', async (t) => {
  const api = makeApi({});
  const page = await open(t, api);

  await assert.rejects(
    () => page.window.addFamilyMember('new@example.com', '123'),
    /至少 6 位/
  );
  assert.strictEqual(api.calls.filter((c) => c.url.indexOf('/auth/v1/signup') >= 0).length, 0);
});

test('signup 回了假的 id（邮箱早注册过）：改用库里查到的真实 uid 绑家', async (t) => {
  // Supabase 对已注册邮箱会「假装成功」回一个不在 auth.users 里的 id，
  // 拿它去绑家会撞 family_member 的外键。这里锁住兜底：以库里的 uid 为准。
  const api = makeApi({ newUid: 'fake-id-not-in-auth', foundUid: 'user-real' });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('dup@example.com', 'abcd1234');

  assert.strictEqual(out.uid, 'user-real');
  assert.strictEqual(out.existed, true, '库里已有这个邮箱，就算复用老账号');
  const bind = api.calls.filter((c) => c.url.indexOf('admin_bind_member') >= 0)[0];
  assert.strictEqual(bind.body.p_user, 'user-real');
});

test('不勾「需要邮件确认」：库里直接建好，不发 signup（躲开邮件限流）', async (t) => {
  const api = makeApi({ createUid: 'user-made' });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('kid@example.com', 'abcd1234', false);

  assert.strictEqual(out.uid, 'user-made');
  assert.strictEqual(out.noMail, true, '要说清这个号不用等邮件');
  assert.strictEqual(out.confirmed, true);
  assert.strictEqual(
    api.calls.filter((c) => c.url.indexOf('/auth/v1/signup') >= 0).length, 0,
    '不能走 signup，否则每加一个人就要发一封确认信，额度一满就建不了号'
  );
  const bind = api.calls.filter((c) => c.url.indexOf('admin_bind_member') >= 0)[0];
  assert.strictEqual(bind.body.p_user, 'user-made');
});

test('建号函数还没部署：退回 signup，不让家长卡住', async (t) => {
  const api = makeApi({
    createError: 'Could not find the function public.admin_create_member in the schema cache',
    createCode: 'PGRST202',
    newUid: 'user-new',
  });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('kid@example.com', 'abcd1234', false);

  assert.strictEqual(out.uid, 'user-new');
  assert.ok(
    api.calls.some((c) => c.url.indexOf('/auth/v1/signup') >= 0),
    '库函数不在时要回落到官方 signup'
  );
});

test('邮箱已在库里：不勾确认也复用老账号，不重复建', async (t) => {
  const api = makeApi({
    createError: '这个邮箱已经有账号', createCode: 'P0005',
    signupError: true, foundUid: 'user-old',
  });
  const page = await open(t, api);

  const out = await page.window.addFamilyMember('old@example.com', 'abcd1234', false);

  assert.strictEqual(out.uid, 'user-old');
  assert.strictEqual(out.existed, true);
});

test('别的家已经占了这个账号：把库里的拒绝原样报出来', async (t) => {
  const api = makeApi({ newUid: 'user-new', bindError: '这个账号已经属于另一个家庭' });
  const page = await open(t, api);

  await assert.rejects(
    () => page.window.addFamilyMember('new@example.com', 'abcd1234'),
    /另一个家庭/
  );
});
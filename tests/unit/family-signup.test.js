'use strict';

/* 注册新家：自己填邮箱密码 → 挂一条 pending 申请 → 审批人批了才建家。
 *
 * 这里锁住几条容易做错的：
 *   1. 提交申请时还没登录，请求必须走 anon（不带 Authorization），否则会被 401 挡掉
 *   2. 密码两次不一致 / 太短时，一个请求都不该发出去
 *   3. 登录时申请还没批：要拦住并说明白，不能让人进到空页面
 *   4. 不是审批人的账号，根本看不到审批卡
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test', approverEmail: 'boss@example.com' };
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

/** 记下每次请求（含 headers），方便断言「该带的头带了、不该发的没发」 */
function makeApi(opts) {
  const conf = opts || {};
  const calls = [];

  function fetchStub(url, init) {
    const u = String(url);
    const method = (init && init.method) || 'GET';
    const body = init && init.body ? JSON.parse(init.body) : null;
    const headers = (init && init.headers) || {};
    calls.push({ url: u, method: method, body: body, headers: headers });

    if (u.indexOf('/rest/v1/rpc/request_family_signup') >= 0) {
      if (conf.signupError) {
        return Promise.resolve(jsonResponse(
          { code: conf.signupCode || 'P0005', message: conf.signupError }, false, 400
        ));
      }
      return Promise.resolve(jsonResponse(conf.signupUid || 'user-asked'));
    }

    if (u.indexOf('/rest/v1/rpc/my_signup') >= 0) {
      return Promise.resolve(jsonResponse(conf.mySignup || []));
    }

    if (u.indexOf('/rest/v1/rpc/list_family_signups') >= 0) {
      if (conf.listError) {
        return Promise.resolve(jsonResponse({ code: 'P0004', message: conf.listError }, false, 400));
      }
      return Promise.resolve(jsonResponse(conf.pending || []));
    }

    if (u.indexOf('/rest/v1/rpc/approve_family_signup') >= 0) {
      return Promise.resolve(jsonResponse(conf.newFamily || 'family-new'));
    }
    if (u.indexOf('/rest/v1/rpc/reject_family_signup') >= 0) {
      return Promise.resolve(jsonResponse(null));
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

async function open(t, api, withSession) {
  const storage = withSession ? Object.assign(sessionStorage(), { [STORE]: emptyState() }) : { [STORE]: emptyState() };
  const page = await loadPage({ cloud: CONFIGURED, fetch: api.fetch, storage: storage });
  page.window.confirm = function () { return true; };     // jsdom 没实现 confirm
  t.after(() => page.close());
  return page;
}

function fillSignup(page, mail, p1, p2) {
  page.document.getElementById('suEmail').value = mail;
  page.document.getElementById('suPwd').value = p1;
  page.document.getElementById('suPwd2').value = p2;
}

function gateHidden(page) {
  return page.document.getElementById('gate').hidden;
}

test('提交申请：走 anon 通道，不带登录态，带上邮箱密码', async (t) => {
  const api = makeApi({ signupUid: 'user-asked' });
  const page = await open(t, api, false);

  fillSignup(page, 'kid@example.com', 'abcd1234', 'abcd1234');
  await page.window.gateSignupSubmit();

  const call = api.calls.filter((c) => c.url.indexOf('request_family_signup') >= 0)[0];
  assert.ok(call, '要发这一次申请');
  assert.strictEqual(call.body.p_email, 'kid@example.com');
  assert.strictEqual(call.body.p_password, 'abcd1234');
  assert.ok(!call.headers.Authorization, '还没登录，不能带 Authorization');
  assert.ok(call.headers.apikey, 'apikey 必须带上');
});

test('提交完回到登录卡，并说清「等审批」', async (t) => {
  const api = makeApi({ signupUid: 'user-asked' });
  const page = await open(t, api, false);

  fillSignup(page, 'kid@example.com', 'abcd1234', 'abcd1234');
  await page.window.gateSignupSubmit();

  assert.strictEqual(page.document.getElementById('gateSignupForm').hidden, true, '注册卡要收起来');
  assert.strictEqual(page.document.getElementById('gateForm').hidden, false, '回到登录卡');
  assert.strictEqual(page.document.getElementById('gateEmail').value, 'kid@example.com', '顺手把邮箱填好');
  assert.match(page.document.getElementById('gateErr').textContent, /审批/);
});

test('两次密码不一样：一个请求都不发', async (t) => {
  const api = makeApi();
  const page = await open(t, api, false);

  fillSignup(page, 'kid@example.com', 'abcd1234', 'abcd9999');
  await page.window.gateSignupSubmit();

  assert.strictEqual(
    api.calls.filter((c) => c.url.indexOf('request_family_signup') >= 0).length, 0,
    '不该把这次申请发出去'
  );
  assert.match(page.document.getElementById('suErr').textContent, /不一样/);
});

test('密码太短：一个请求都不发', async (t) => {
  const api = makeApi();
  const page = await open(t, api, false);

  fillSignup(page, 'kid@example.com', '123', '123');
  await page.window.gateSignupSubmit();

  assert.strictEqual(
    api.calls.filter((c) => c.url.indexOf('request_family_signup') >= 0).length, 0
  );
  assert.match(page.document.getElementById('suErr').textContent, /6 位/);
});

test('邮箱已经注册过：提示直接登录，别让人重复建号', async (t) => {
  const api = makeApi({ signupError: '这个邮箱已经有账号', signupCode: 'P0005' });
  const page = await open(t, api, false);

  fillSignup(page, 'old@example.com', 'abcd1234', 'abcd1234');
  await page.window.gateSignupSubmit();

  const err = page.document.getElementById('suErr').textContent;
  assert.match(err, /已经有账号/);
  assert.match(err, /boss@example\.com/, '要告诉人去找谁');
});

test('登录时申请还没批：拦住并说明，不放人进空页面', async (t) => {
  const api = makeApi({ mySignup: [{ status: 'pending', asked_at: '2026-12-30T00:00:00Z', family_id: null }] });
  const page = await open(t, api, false);

  page.document.getElementById('gateEmail').value = 'kid@example.com';
  page.document.getElementById('gatePwd').value = 'abcd1234';
  await page.window.gateSubmit();

  assert.strictEqual(gateHidden(page), false, '门不能关');
  assert.match(page.document.getElementById('gateErr').textContent, /审批/);
});

test('申请被拒：如实说被拒了', async (t) => {
  const api = makeApi({ mySignup: [{ status: 'rejected', asked_at: '2026-12-30T00:00:00Z', family_id: null }] });
  const page = await open(t, api, false);

  page.document.getElementById('gateEmail').value = 'kid@example.com';
  page.document.getElementById('gatePwd').value = 'abcd1234';
  await page.window.gateSubmit();

  assert.strictEqual(gateHidden(page), false);
  assert.match(page.document.getElementById('gateErr').textContent, /拒/);
});

test('申请批过了：正常进页面', async (t) => {
  const api = makeApi({ mySignup: [{ status: 'approved', asked_at: '2026-12-30T00:00:00Z', family_id: FAMILY }] });
  const page = await open(t, api, false);

  page.document.getElementById('gateEmail').value = 'kid@example.com';
  page.document.getElementById('gatePwd').value = 'abcd1234';
  await page.window.gateSubmit();

  assert.strictEqual(gateHidden(page), true, '批过就该放进去');
});

test('审批人：看到待审列表，批准时调 approve 并建新家', async (t) => {
  const api = makeApi({
    pending: [{ user_id: 'ask-1', email: 'kid@example.com', asked_at: '2026-12-30T00:00:00Z' }],
    newFamily: 'family-new',
  });
  const page = await open(t, api, true);
  await new Promise((r) => setTimeout(r, 120));

  const card = page.document.getElementById('suCard');
  assert.strictEqual(card.hidden, false, '审批人要看见这张卡');
  assert.match(page.document.getElementById('suList').textContent, /kid@example\.com/);

  const btn = page.document.querySelector('#suList [data-act="approve"]');
  assert.ok(btn, '要有批准按钮');
  btn.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));

  const call = api.calls.filter((c) => c.url.indexOf('approve_family_signup') >= 0)[0];
  assert.ok(call, '要给库发批准');
  assert.strictEqual(call.body.p_user, 'ask-1');
});

test('不是审批人：库里拒掉后卡片不出现', async (t) => {
  const api = makeApi({ listError: '只有审批人能看申请' });
  const page = await open(t, api, true);
  await new Promise((r) => setTimeout(r, 120));

  assert.strictEqual(page.document.getElementById('suCard').hidden, true);
});
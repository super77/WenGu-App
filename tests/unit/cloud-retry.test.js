'use strict';

/* 上传保证：改了就一定得上去。
 *
 * 以前只有一次 600ms 防抖、失败就等下一次操作 —— 在 iPad 上点完立刻关页面，
 * 那一次推送可能根本没发出去，而本机看起来一切正常。这里补的四件事：
 *   1. 推失败按 2/5/10/20/40/60 秒退避重试，成功一次清零
 *   2. 切到后台 / 关页面立刻推，不等防抖，并带 keepalive
 *   3. keepalive 只在体量小的时候加（浏览器有 64KB 上限）
 *   4. 每 60 秒心跳兜一次；网络恢复只推不镜像
 *
 * 两个写法上的注意：
 *   · 页面脚本是「一整段 eval」进的全局作用域，顶层 let/const 不挂 window，
 *     所以只调 window 上的函数、只做行为断言（请求发没发、什么时候发、带没带 keepalive）。
 *   · 每个用例都从「断网」开始：一上来就联网的话，启动那次 cloudSync 会用云端空数据
 *     把本地这条没上传的记录镜像掉，测的就不是重试了。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage, readAsset } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get() { return 'application/json'; } },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

/** 本机已经有一条没上去的奖励记录，外加一份有效会话 */
function seed(memo) {
  const state = {
    records: [], running: null, focus: null, paused: null,
    notes: [{
      id: 9001, type: 'reward', name: '测试', at: 1798453210842,
      memo: memo || '', deducts: [],
    }],
    homework: [], mistakes: [], school: [], calendar: {},
    knowledge: {}, items: [], sound: {}, view: 'kid',
  };
  return {
    wengu_activity_v1: JSON.stringify(state),
    wengu_cloud_session_v1: JSON.stringify({
      access_token: 'token-1', refresh_token: 'refresh-1',
      expires_at: Date.now() + 3600 * 1000, email: 'parent@example.com', uid: 'user-1',
    }),
    wengu_cloud_family_v1: JSON.stringify(FAMILY),
  };
}

/** 记下每次请求（含 init，用来验 keepalive）；可随时切成全部失败 */
function makeApi() {
  const box = { calls: [], fail: false };

  function fetch(url, init) {
    box.calls.push({ url: String(url), init: init || {} });
    if (box.fail) return Promise.reject(new Error('offline in test'));

    const u = String(url);
    // 登录门收尾会问一句「我的申请批了没」，回 null 就是没申请过
    if (u.indexOf('/rpc/my_signup') >= 0) return Promise.resolve(jsonResponse(null));
    if (u.indexOf('/rest/v1/rpc/') >= 0) return Promise.resolve(jsonResponse({ ok: true }));
    return Promise.resolve(jsonResponse([]));
  }

  return {
    fetch,
    calls: box.calls,
    reset() { box.calls.length = 0; },
    setFail(v) { box.fail = !!v; },
    noteUpserts() {
      return box.calls.filter((c) => c.url.indexOf('/rest/v1/note') >= 0 && c.init.method === 'POST');
    },
  };
}

/** 收尾等一会儿：启动流程的异步回调还在路上，close 太早会撞到已销毁的 document */
function settleAndClose(t, page) {
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 150));
    page.close();
  });
}

/** 断网启动 → 等启动收尾 → 恢复网络并把请求记录清零，回到一个干净的起点 */
async function bootOffline(t, opts) {
  const api = makeApi();
  api.setFail(true);
  const page = await loadPage({
    storage: seed(opts && opts.memo),
    cloud: CONFIGURED,
    fetch: api.fetch,
  });
  settleAndClose(t, page);
  await new Promise((r) => setTimeout(r, 120));
  api.setFail(false);
  api.reset();
  return { api, page };
}

test('推失败会自己重试：2 秒后自动再发一次', async (t) => {
  const { api, page } = await bootOffline(t);

  api.setFail(true);
  const ok = await page.window.cloudPush();
  assert.strictEqual(ok, false, '没网时这一次该是失败的');
  const afterFail = api.noteUpserts().length;
  assert.ok(afterFail > 0, '失败的那一次也要真的发出去（才知道失败）');

  await new Promise((r) => setTimeout(r, 2400));
  assert.ok(
    api.noteUpserts().length > afterFail,
    '2 秒后退避重试要自己再来一次，不能等下一次操作'
  );
  api.setFail(false);
});

test('推成功了就不再重试', async (t) => {
  const { api, page } = await bootOffline(t);

  const ok = await page.window.cloudPush();
  assert.strictEqual(ok, true, '联网了这一次该成功');
  const afterOk = api.noteUpserts().length;

  await new Promise((r) => setTimeout(r, 2400));
  assert.strictEqual(api.noteUpserts().length, afterOk, '成功了就不该再有重试请求');
});

test('saveState 会攒 400ms 再推，不是一下手就发请求', async (t) => {
  const { api, page } = await bootOffline(t);

  page.window.saveState();
  assert.strictEqual(api.noteUpserts().length, 0, '刚存完不该立刻发');
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(api.noteUpserts().length > 0, '攒够之后应该推上去');
});

test('切到后台立刻推，并且带 keepalive', async (t) => {
  const { api, page } = await bootOffline(t);

  Object.defineProperty(page.document, 'visibilityState', {
    configurable: true,
    get() { return 'hidden'; },
  });
  page.document.dispatchEvent(new page.window.Event('visibilitychange'));

  await new Promise((r) => setTimeout(r, 100));
  const upsert = api.noteUpserts();
  assert.ok(upsert.length > 0, '切后台要立刻发，不能等 400ms 防抖');
  assert.strictEqual(upsert[0].init.keepalive, true, '关页面的请求要能发完，得带 keepalive');
});

test('体量太大时不给 keepalive：浏览器有 64KB 上限，带了反而整条失败', async (t) => {
  const { api, page } = await bootOffline(t, { memo: 'x'.repeat(70000) });

  Object.defineProperty(page.document, 'visibilityState', {
    configurable: true,
    get() { return 'hidden'; },
  });
  page.document.dispatchEvent(new page.window.Event('visibilitychange'));

  await new Promise((r) => setTimeout(r, 100));
  const upsert = api.noteUpserts();
  assert.ok(upsert.length > 0, '大改也得照发');
  assert.notStrictEqual(upsert[0].init.keepalive, true, '超过 64KB 就不能带 keepalive');
});

test('退避档位、心跳间隔、断网恢复的走法都写死在代码里', () => {
  const sync = readAsset('wengu.sync.js');
  assert.ok(
    sync.indexOf('CLOUD_RETRY_STEPS = [2000, 5000, 10000, 20000, 40000, 60000]') >= 0,
    '退避档位被人改了就该有人知道'
  );
  assert.ok(sync.indexOf('cloudBeatTimer = setInterval(') >= 0, '要看得到心跳');
  assert.ok(sync.indexOf('cloudFlushNow(true)') >= 0, '切后台那一下要走立即推');

  const app = readAsset('wengu.app.js');
  assert.ok(app.indexOf('initCloudResilience()') > 0, '启动时要把补漏时机挂上');
  // 网络恢复只推，不做「云端覆盖本机」的镜像 —— 那会把刚攒的改动冲掉
  const onlineBlock = app.slice(app.indexOf("addEventListener('online'"));
  assert.ok(onlineBlock.indexOf('cloudPush()') > 0, '断网恢复先推');
  assert.ok(onlineBlock.indexOf('cloudSync()') < 0, '断网恢复不该整份镜像');
});
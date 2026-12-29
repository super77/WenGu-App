'use strict';

/* 页面只有一种连通规则：配了云项目、这台设备有会话，就同步；没有就弹登录门。
 *
 * 以前还有两套「别连」的规矩 —— 管理页那个「只在这台电脑上用」的勾，
 * 以及「本地起的服务默认当测试环境」的推断 —— 都得人记得去勾 / 去加 ?cloud=1 才连得上，
 * 换账号测的时候反倒被挡在门外，两套一起删了。
 *
 * 这里守住删完之后的行为，防止哪天又被悄悄加回来。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage, readAsset } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const SESSION = JSON.stringify({
  access_token: 'fake',
  refresh_token: 'fake',
  expires_at: Date.now() + 3600 * 1000,
  email: 'a@b.com',
  uid: 'u-1',
});

function seeded() {
  return { wengu_cloud_session_v1: SESSION };
}

test('本地起的页面也认云端：有会话就不拦，上传下载能点', async (t) => {
  const page = await loadPage({
    storage: seeded(),
    cloud: CONFIGURED,
    url: 'http://127.0.0.1:8765/index.html',
  });
  t.after(() => page.close());

  const doc = page.document;
  assert.strictEqual(page.window.cloudReady(), true, '本地来源不该再被当成测试环境');
  assert.strictEqual(doc.getElementById('gate').hidden, true, '有会话就不该弹登录');

  page.window.renderAdmin();
  assert.strictEqual(doc.getElementById('admUpload').disabled, false);
  assert.strictEqual(doc.getElementById('admDownload').disabled, false);

  await new Promise((r) => setTimeout(r, 40));   // 让启动时的异步收尾，别在 close 后再摸 DOM
  assert.deepStrictEqual(page.errors, []);
});

test('本地起的页面没会话：照样弹登录门', async (t) => {
  const page = await loadPage({
    storage: {},
    cloud: CONFIGURED,
    url: 'http://localhost:8765/index.html',
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.cloudReady(), false);
  assert.strictEqual(page.document.getElementById('gate').hidden, false, '没会话就得登录');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepStrictEqual(page.errors, []);
});

test('页面上不再有「只在这台电脑上用」的勾', async () => {
  const html = readAsset('index.html');
  assert.ok(html.indexOf('admCloudOff') < 0, '开关删了就别在 HTML 里留壳');
  assert.ok(html.indexOf('只在这台电脑上用') < 0, '文案也一起删干净');
});

test('页面脚本里不再有本机模式的残留（cloudOff / cloudForcedLocal）', async () => {
  ['wengu.sync.js', 'wengu.tabs.js', 'wengu.family.js'].forEach((f) => {
    const code = readAsset(f);
    assert.ok(code.indexOf('cloudOff') < 0, f + ' 里还留着 cloudOff');
    assert.ok(code.indexOf('cloudForcedLocal') < 0, f + ' 里还留着 cloudForcedLocal');
  });
});

test('老设备里存的 wengu_cloud_off_v1 不再起作用', async (t) => {
  const storage = seeded();
  storage.wengu_cloud_off_v1 = '1';           // 以前勾过「只在本机」的设备
  const page = await loadPage({ storage, cloud: CONFIGURED });
  t.after(() => page.close());

  assert.strictEqual(page.window.cloudReady(), true, '哪怕本地还留着这个键，也该照常连云');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepStrictEqual(page.errors, []);
});
'use strict';

/* 本地起的服务（127.0.0.1 / localhost / file://）默认当测试环境：
 *   - 不弹登录框、不连库、上传下载按钮灰着，管理页徽标写「本地测试」
 *   - 真要从本地测同步，URL 后面加 ?cloud=1 才放行
 *
 * 这条规则是为了不再把本地调试的数据混进家里人正在用的库：
 * 以前本地和服务线上共用同一份 Supabase，改一次功能就多几条假记录。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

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

test('本地来源默认不进云端：不弹登录框，管理页写「本地测试」', async (t) => {
  const page = await loadPage({
    storage: seeded(),
    cloud: CONFIGURED,
    url: 'http://127.0.0.1:8765/index.html',
  });
  t.after(() => page.close());

  const doc = page.document;
  assert.strictEqual(doc.getElementById('gate').hidden, true, '本地测试环境不该拦人登录');
  assert.strictEqual(page.window.cloudReady(), false, '本地来源不连库');

  page.window.renderAdmin();
  assert.strictEqual(doc.getElementById('admHubBadge').textContent, '本地测试');
  assert.match(doc.getElementById('admCloudSummary').textContent, /本地起的页面/);
  await new Promise((r) => setTimeout(r, 40));   // 让启动时的异步收尾，别在 close 后再摸 DOM
  assert.deepStrictEqual(page.errors, []);
});

test('本地来源：上传下载按钮是灰的', async (t) => {
  const page = await loadPage({
    storage: seeded(),
    cloud: CONFIGURED,
    url: 'http://localhost:8765/index.html',
  });
  t.after(() => page.close());

  const doc = page.document;
  assert.strictEqual(doc.getElementById('admUpload').disabled, true);
  assert.strictEqual(doc.getElementById('admDownload').disabled, true);
  assert.deepStrictEqual(page.errors, []);
});

test('本地来源加 ?cloud=1：按线上一样走会话和同步', async (t) => {
  const page = await loadPage({
    storage: seeded(),
    cloud: CONFIGURED,
    url: 'http://127.0.0.1:8765/index.html?cloud=1',
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.cloudForcedLocal(), false, '?cloud=1 是显式打开');
  assert.strictEqual(page.document.getElementById('gate').hidden, true, '有会话就不拦');
  assert.deepStrictEqual(page.errors, []);
});

test('线上域名不受影响：照旧认云端', async (t) => {
  const page = await loadPage({
    storage: {},
    cloud: CONFIGURED,
    url: 'https://super77.github.io/WenGu-App/index.html',
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.cloudForcedLocal(), false);
  assert.strictEqual(page.document.getElementById('gate').hidden, false, '线上没会话就得登录');
  assert.deepStrictEqual(page.errors, []);
});
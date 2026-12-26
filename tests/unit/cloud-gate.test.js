'use strict';

/* 页面打开那一刻的行为：
 *   - 还没填云端地址时，不能被登录框挡在门外（否则等于把 App 锁死）
 *   - 有配置但没会话时，应该看到登录框，而且框里是邮箱 + 密码
 *
 * 三条用例都显式给出 cloud 段（见 loadPage 的 options.cloud），
 * 不依赖仓库里那份密文此刻填没填 —— 否则一填真 key 这组测试就集体失效。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const UNSET = { url: '', key: '' };
const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };

test('配置里没有云端地址：不弹登录框，照旧本机可用', async (t) => {
  const page = await loadPage({ storage: {}, cloud: UNSET });
  t.after(() => page.close());

  assert.strictEqual(page.document.getElementById('gate').hidden, true, '不能把人挡在门外');
  assert.deepStrictEqual(page.errors, []);
});

test('登录框是邮箱 + 密码，不再是数字 PIN', async (t) => {
  const page = await loadPage({ storage: {}, cloud: CONFIGURED });
  t.after(() => page.close());

  const doc = page.document;
  assert.ok(doc.getElementById('gateEmail'), '有邮箱框');
  assert.strictEqual(doc.getElementById('gatePwd').type, 'password');
  assert.strictEqual(doc.getElementById('gateInput'), null, '旧的 PIN 单框已经拿掉');
  assert.deepStrictEqual(page.errors, []);
});

test('配了云端又没会话：打开就是登录框', async (t) => {
  const page = await loadPage({ storage: {}, cloud: CONFIGURED });
  t.after(() => page.close());

  assert.strictEqual(page.document.getElementById('gate').hidden, false, '有云端就必须先登录');
  assert.deepStrictEqual(page.errors, []);
});

test('没登录也能记东西：写本机不抛错', async (t) => {
  const page = await loadPage({ storage: {}, cloud: UNSET });
  t.after(() => page.close());

  assert.doesNotThrow(() => page.window.saveState(), '云端没配置时保存只写本地');
  assert.deepStrictEqual(page.errors, []);
});
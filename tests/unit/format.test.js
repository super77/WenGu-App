'use strict';

/**
 * 纯函数单元测试：只验证输入 → 输出，不关心页面长什么样。
 * 目标函数都在 wengu.app.js 的顶层，装进 jsdom 之后是 window 上的函数声明。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

let page;
let w;

test.before(async () => {
  page = await loadPage();
  w = page.window;
});

test.after(() => {
  if (page) page.close();
});

test('页面能完整装载，配置与知识点都解出来了', () => {
  assert.deepStrictEqual(page.errors, [], '装载过程不该有脚本错误');
  assert.ok(w.WG, '配置对象 window.WG 应该存在');
  assert.strictEqual(typeof w.WG.text.tabAdmin, 'string');
});

test('fmtBytes 按 B / KB / MB 分档，空值算 0 B', () => {
  assert.strictEqual(w.fmtBytes(0), '0 B');
  assert.strictEqual(w.fmtBytes(undefined), '0 B');
  assert.strictEqual(w.fmtBytes(512), '512 B');
  assert.strictEqual(w.fmtBytes(1024), '1.0 KB');
  assert.strictEqual(w.fmtBytes(1536), '1.5 KB');
  assert.strictEqual(w.fmtBytes(1024 * 1024), '1.00 MB');
});

test('admLen 对数组、对象、空值都给得出条数', () => {
  assert.strictEqual(w.admLen([]), 0);
  assert.strictEqual(w.admLen([1, 2, 3]), 3);
  assert.strictEqual(w.admLen({}), 0);
  assert.strictEqual(w.admLen({ a: 1, b: 2 }), 2);
  assert.strictEqual(w.admLen(null), 0);
  assert.strictEqual(w.admLen(undefined), 0);
  assert.strictEqual(w.admLen('abc'), 0, '字符串不当条数算');
});

test('fmtStamp：没有时间给横线，今天只给时:分，跨天带月-日', () => {
  assert.strictEqual(w.fmtStamp(0), '—');
  assert.strictEqual(w.fmtStamp(''), '—');

  const now = new Date();
  const todayAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 5).getTime();
  assert.strictEqual(w.fmtStamp(todayAt), '08:05');

  const old = new Date(2020, 0, 9, 7, 3).getTime();
  assert.strictEqual(w.fmtStamp(old), '1-09 07:03');
});

test('fmtClock 按秒给 mm:ss，超过一小时带小时', () => {
  assert.strictEqual(w.fmtClock(0), '00:00');
  assert.strictEqual(w.fmtClock(65), '01:05');
  assert.strictEqual(w.fmtClock(3661), '1:01:01');
});

test('esc 把会和 HTML 打架的字符都转掉', () => {
  assert.strictEqual(w.esc('<b>&"\'</b>'), '&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;');
});

test('admRow 输出一行 label + value，value 里的标签原样保留', () => {
  const html = w.admRow('存储位置', '<code>wengu_activity_v1</code>');
  assert.match(html, /class="adm-row"/);
  assert.match(html, /class="adm-row-k">存储位置</);
  assert.match(html, /<code>wengu_activity_v1<\/code>/, 'value 是调用方拼好的 HTML，不该被二次转义');
});

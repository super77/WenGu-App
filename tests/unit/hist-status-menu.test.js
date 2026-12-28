'use strict';

/* 历史作业的状态直接改：
 *   点「在做」不再是一下一下往前推，而是弹三个选项（未开始 / 在做 / 已完成），点哪个是哪个
 *   改状态不算「拿到今天」；改成已完成才从历史里消失
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const DAY = 86400000;

function seed(homework) {
  return {
    records: [],
    running: null,
    focus: null,
    paused: false,
    notes: [],
    homework: homework,
    mistakes: [],
    school: [],
    calendar: [],
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

function daysAgo(now, n) {
  const d = new Date(now - n * DAY);
  d.setHours(19, 0, 0, 0);
  return d.getTime();
}

async function open(homework) {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed(homework(now))),
      'wengu_hw_hist_v1': '1',
    },
  });
  page.window.renderHistHw();
  return { page, now };
}

function statusBtn(page, id) {
  return page.document.querySelector('#histHw .hist-hw-item[data-hist-hw="' + id + '"] [data-hist-status]');
}

test('点状态标签弹三选一，当前那个带选中', async (t) => {
  const { page } = await open((ts) => [
    { id: 61, at: daysAgo(ts, 1), title: '改英卷', status: 'doing', cat: 'english' },
  ]);
  t.after(() => page.close());

  statusBtn(page, 61).click();

  const menu = page.document.getElementById('histStatusMenu');
  assert.ok(menu, '菜单出来了');
  const labels = Array.from(menu.querySelectorAll('button'), function (b) { return b.textContent.trim(); });
  assert.deepStrictEqual(labels, ['未开始', '在做', '已完成']);
  assert.strictEqual(menu.querySelector('.on').textContent.trim(), '在做', '当前状态带选中');
});

test('选「未开始」：直接变成未开始，还留在历史里', async (t) => {
  const { page } = await open((ts) => [
    { id: 62, at: daysAgo(ts, 1), title: '口算', status: 'doing', cat: 'math' },
  ]);
  t.after(() => page.close());

  statusBtn(page, 62).click();
  page.document.querySelector('#histStatusMenu [data-hist-set="todo"]').click();

  const h = page.window.findHomework(62);
  assert.strictEqual(h.status, 'todo', '一步改到未开始，中间不经过已完成');
  assert.ok(!page.document.getElementById('histStatusMenu'), '选完就收起');
  assert.ok(page.window.histHomework().some(function (x) { return x.id === 62; }), '还在历史里');
  assert.strictEqual(statusBtn(page, 62).textContent.trim(), '未开始', '标签跟着变');
});

test('选「已完成」：从历史里消失，数据还在', async (t) => {
  const { page } = await open((ts) => [
    { id: 63, at: daysAgo(ts, 1), title: '背古诗', status: 'doing', cat: 'chinese' },
  ]);
  t.after(() => page.close());

  statusBtn(page, 63).click();
  page.document.querySelector('#histStatusMenu [data-hist-set="done"]').click();

  assert.strictEqual(page.window.findHomework(63).status, 'done', '数据标成完成');
  assert.ok(!page.window.histHomework().some(function (x) { return x.id === 63; }), '历史里不再列');
});

test('改状态不算拿到今天：主区里不会多出一行', async (t) => {
  const { page } = await open((ts) => [
    { id: 64, at: daysAgo(ts, 3), title: '改数本', status: 'todo', cat: 'math' },
  ]);
  t.after(() => page.close());

  statusBtn(page, 64).click();
  page.document.querySelector('#histStatusMenu [data-hist-set="doing"]').click();

  const h = page.window.findHomework(64);
  assert.strictEqual(h.status, 'doing');
  assert.ok(!h.usedOn, '没被标成今天在用');
  assert.strictEqual(page.window.todayHomework().length, 0, '今天清单里还是空的');
});
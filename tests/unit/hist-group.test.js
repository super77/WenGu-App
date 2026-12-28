'use strict';

/* 历史作业按「隔了多久」分段：
 *   一天前（昨天，含接管回来的）/ 一周前 / 一个月前 / 更早
 * 段按自然日算，不是按毫秒；段头带条数，段内保持近到远。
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
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(homework(now))), 'wengu_hw_hist_v1': '1' } });
  return { page, now };
}

function groups(page) {
  const box = page.document.getElementById('histHw');
  return Array.from(box.querySelectorAll('.hist-hw-group')).map(function (g) {
    return {
      name: g.querySelector('.hist-hw-group-name').textContent.trim(),
      n: g.querySelector('.hist-hw-group-n').textContent.trim(),
    };
  });
}

test('按一天前 / 一周前 / 一个月前 / 更早分段，段头带条数', async (t) => {
  const { page } = await open((ts) => [
    { id: 1, at: daysAgo(ts, 1), title: '改英卷·A4', status: 'todo', cat: 'english' },
    { id: 2, at: daysAgo(ts, 3), title: '口算', status: 'todo', cat: 'math' },
    { id: 3, at: daysAgo(ts, 6), title: '改数本', status: 'todo', cat: 'math' },
    { id: 4, at: daysAgo(ts, 20), title: '背古诗', status: 'todo', cat: 'chinese' },
    { id: 5, at: daysAgo(ts, 45), title: '写U8作文', status: 'todo', cat: 'chinese' },
  ]);
  t.after(() => page.close());

  page.window.renderHistHw();

  assert.deepStrictEqual(groups(page), [
    { name: '一天前', n: '1' },
    { name: '一周前', n: '2' },
    { name: '一个月前', n: '1' },
    { name: '更早', n: '1' },
  ]);

  // 段内近到远，而且每段只装自己的那几条
  const ids = Array.from(page.document.querySelectorAll('#histHw .hist-hw-item'), function (r) {
    return Number(r.dataset.histHw);
  });
  assert.deepStrictEqual(ids, [1, 2, 3, 4, 5]);
});

test('只有一天前的作业：只出一段，不摆空段头', async (t) => {
  const { page } = await open((ts) => [
    { id: 11, at: daysAgo(ts, 1), title: '改英卷', status: 'todo', cat: 'english' },
  ]);
  t.after(() => page.close());

  page.window.renderHistHw();

  assert.deepStrictEqual(groups(page), [{ name: '一天前', n: '1' }]);
});

test('做完的不进历史，段头也不数它', async (t) => {
  const { page } = await open((ts) => [
    { id: 21, at: daysAgo(ts, 1), title: '改英卷', status: 'done', cat: 'english' },
    { id: 22, at: daysAgo(ts, 1), title: '口算', status: 'todo', cat: 'math' },
  ]);
  t.after(() => page.close());

  page.window.renderHistHw();

  assert.deepStrictEqual(groups(page), [{ name: '一天前', n: '1' }]);
});
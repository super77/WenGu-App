'use strict';

/**
 * 每天一条默认作业「回顾」：
 *   - 进页面就摆上，状态是没开始，带 auto=review 标记
 *   - 今天已经有这条（别的设备加的）就不再添第二条
 *   - 当天已经加过、被家长删了，就不许它自己长回来
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const REVIEW_DAY = 'wengu_review_day_v1';

function pad(n) { return String(n).padStart(2, '0'); }
function localDayKey(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function seedState(homework) {
  return {
    records: [],
    running: null,
    focus: null,
    paused: false,
    notes: [],
    homework: homework || [],
    mistakes: [],
    school: [],
    calendar: {},
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

async function openSeeded(homework, extra) {
  const storage = { [STORE]: JSON.stringify(seedState(homework)) };
  Object.assign(storage, extra || {});
  return loadPage({ storage });
}

test('ensureReviewHomework：今天空着就自动摆一条「回顾」', async (t) => {
  const page = await openSeeded([]);
  t.after(() => page.close());

  const list = Array.from(page.window.todayHomework());
  assert.strictEqual(list.length, 1, '一天只有这一条默认作业');
  assert.strictEqual(list[0].title, '回顾');
  assert.strictEqual(list[0].status, 'todo');
  assert.strictEqual(list[0].auto, 'review', '得带标记，才认得出是自动加的');
});

test('ensureReviewHomework：今天已经有回顾，就不再添第二条', async (t) => {
  const now = Date.now();
  const page = await openSeeded([
    { id: 1, at: now, title: '回顾', status: 'doing', cat: '', auto: 'review' },
    { id: 2, at: now, title: '口算', status: 'todo', cat: 'math' },
  ]);
  t.after(() => page.close());

  const list = Array.from(page.window.todayHomework());
  const reviews = list.filter((h) => h.title === '回顾');
  assert.strictEqual(reviews.length, 1, '跨设备同步回来也不该重复');
  assert.strictEqual(reviews[0].status, 'doing', '已有的那条原样留着，不动状态');
});

test('ensureReviewHomework：当天已经加过，删了也不再补', async (t) => {
  const today = localDayKey(new Date());
  const page = await openSeeded([], { [REVIEW_DAY]: today });
  t.after(() => page.close());

  const list = Array.from(page.window.todayHomework()).filter((h) => h.title === '回顾');
  assert.strictEqual(list.length, 0, '家长自己删了，当天就别再长回来');
});

test('ensureReviewHomework：同一天第二次调用不再动手', async (t) => {
  const page = await openSeeded([]);
  t.after(() => page.close());

  assert.strictEqual(page.window.ensureReviewHomework(), false, '第二次调用直接返回 false');
  assert.strictEqual(
    Array.from(page.window.todayHomework()).filter((h) => h.title === '回顾').length,
    1
  );
});

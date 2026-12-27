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

/* 固定用周五做样例：回顾只在上学日生成，跟着跑测试的那天走会时好时坏 */
function friday(y, m, d) { return new Date(y, m - 1, d, 9, 0, 0).getTime(); }
const SCHOOL_DAY = friday(2026, 12, 25);

function savedHomework(page) {
  const st = JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
  return (st.homework || []);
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

test('ensureReviewHomework：上学日空着就自动摆一条「回顾」', async (t) => {
  const page = await openSeeded([]);
  t.after(() => page.close());

  assert.strictEqual(page.window.ensureReviewHomework(SCHOOL_DAY), true, '周五该加');
  page.window.saveState();

  const list = savedHomework(page).filter((h) => h.auto === 'review');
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

  assert.strictEqual(page.window.ensureReviewHomework(SCHOOL_DAY), true, '第一次加上');
  assert.strictEqual(page.window.ensureReviewHomework(SCHOOL_DAY), false, '第二次调用直接返回 false');
  page.window.saveState();
  assert.strictEqual(savedHomework(page).filter((h) => h.auto === 'review').length, 1);
});

test('ensureDailyHomework：上学日连「讲题」一起摆上', async (t) => {
  const page = await openSeeded([]);
  t.after(() => page.close());

  assert.strictEqual(page.window.ensureDailyHomework(SCHOOL_DAY), true, '周五该加');
  page.window.saveState();

  const list = savedHomework(page);
  const talk = list.filter((h) => h.auto === 'talk');
  assert.strictEqual(talk.length, 1, '讲题一天也只加一条');
  assert.strictEqual(talk[0].title, '讲题');
  assert.strictEqual(talk[0].status, 'todo');
  assert.strictEqual(list.filter((h) => h.auto === 'review').length, 1, '回顾照旧还在');
  assert.notStrictEqual(talk[0].id, list.filter((h) => h.auto === 'review')[0].id, '两条 id 不能撞');
});

test('ensureDailyHomework：讲题被家长删了，当天也不再补', async (t) => {
  const k = localDayKey(new Date(SCHOOL_DAY));
  const page = await openSeeded([], { 'wengu_talk_day_v1': k });
  t.after(() => page.close());

  page.window.ensureDailyHomework(SCHOOL_DAY);
  page.window.saveState();

  const list = savedHomework(page);
  assert.strictEqual(list.filter((h) => h.auto === 'talk').length, 0, '讲题删了就别长回来');
  assert.strictEqual(list.filter((h) => h.auto === 'review').length, 1, '回顾不受影响，各管各的');
});

test('normalizeHomework：auto 白名单得认 talk，脏标记照旧清掉', async (t) => {
  const now = Date.now();
  const page = await openSeeded([
    { id: 9, at: now, title: '讲题', status: 'todo', auto: 'talk' },
    { id: 10, at: now, title: '随便写的', status: 'todo', auto: 'whatever' },
  ]);
  t.after(() => page.close());
  page.window.saveState();

  const list = savedHomework(page);
  assert.strictEqual(list.find((h) => h.id === 9).auto, 'talk', '讲题的标记不能被抹掉，否则多端会重复加');
  assert.strictEqual(list.find((h) => h.id === 10).auto, '', '认不出的标记一律清掉');
});

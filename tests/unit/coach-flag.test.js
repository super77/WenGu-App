'use strict';

/* 陪读 flag：
 *   默认关着，家长打开后，这段时间的学习段才带 coach 标记；
 *   记录页「陪读」那一格是这些段加起来的时长。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

function seed(over) {
  return Object.assign(
    {
      records: [],
      running: null,
      focus: null,
      paused: false,
      notes: [],
      homework: [],
      mistakes: [],
      school: [],
      calendar: [],
      knowledge: {},
      items: [],
      sound: {},
      view: 'parent',
    },
    over || {}
  );
}

function at(h, m) {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

test('默认是关的，老存档里没有这个字段也不报错', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.pushRecord('study', at(8, 0), at(8, 20), '早读', {});
  const recs = page.window.todayRecords().filter(function (r) { return r.key === 'study'; });
  assert.strictEqual(recs.length, 1);
  assert.strictEqual(recs[0].coach, undefined, '没开陪读就不该有标记');
  assert.strictEqual(page.window.coachSecOfDay(page.window.todayKey()), 0);
});

test('家长打开后学的那段带 coach，关掉之后再学的不带', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.toggleCoach();                       // 打开
  page.window.pushRecord('study', at(11, 0), at(11, 25), '口算', { sess: 1 });

  page.window.toggleCoach();                       // 家长走开，关掉
  page.window.pushRecord('study', at(11, 30), at(11, 40), '口算', { sess: 1 });

  const recs = page.window.todayRecords()
    .filter(function (r) { return r.key === 'study'; })
    .sort(function (a, b) { return a.start - b.start; });

  assert.strictEqual(recs.length, 2);
  assert.strictEqual(recs[0].coach, true, '开着的那段要标记');
  assert.strictEqual(recs[1].coach, undefined, '关着的那段不带标记');
  assert.strictEqual(page.window.coachSecOfDay(page.window.todayKey()), 25 * 60);
  assert.strictEqual(saved(page).coach, false, '开关状态也要落盘');
});

test('统计数据里陪读单独一格，学习时长照旧算全段', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const before = page.window.statsOfDay(page.window.todayKey());
  assert.strictEqual(before.coachSec, 0);

  page.window.pushRecord('study', at(9, 0), at(9, 30), '背古诗', { sess: 1, coach: true });
  const after = page.window.statsOfDay(page.window.todayKey());
  assert.strictEqual(after.coachSec, 30 * 60);
  assert.strictEqual(after.studySec, 30 * 60);
});

test('孩子视图看不到这个开关', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed({ view: 'kid' })) } });
  t.after(() => page.close());

  page.window.renderCoach();
  const bar = page.document.getElementById('coachBar');
  assert.ok(bar, '元素得在，只是藏起来');
  assert.strictEqual(bar.hidden, true);
});
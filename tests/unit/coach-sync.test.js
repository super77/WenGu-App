'use strict';

/* 陪读开关原来是本机一份：电脑上打开了陪读，平板上还是关的，
 * 于是平板那段学习记下来没带陪读标记，日报里的「陪读时长」对不上。
 * 现在跟当前状态一样走 app_state 全家共用一份，两台按「谁后拨的」算，不互相盖。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

function seed(over) {
  return Object.assign({
    records: [],
    running: null,
    focus: null,
    paused: null,
    notes: [],
    homework: [],
    mistakes: [],
    school: [],
    calendar: {},
    knowledge: {},
    items: [],
    sound: {},
    coach: false,
    coachAt: 0,
    view: 'parent',
  }, over || {});
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

test('陪读开关连同拨动时刻一起变成可同步的一份', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const p = page.window.coachPieces({ coach: true, coachAt: 1700000000000 });
  assert.strictEqual(p.on, true);
  assert.strictEqual(p.at, 1700000000000, '没有时刻就比不出哪台更晚');
});

test('另一台打开了陪读：这台跟着打开', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ coach: false, coachAt: 1000 })) },
  });
  t.after(() => page.close());

  const changed = page.window.applyCoach({ on: true, at: 2000 });
  assert.strictEqual(changed, true);

  page.window.saveState();
  const s = saved(page);
  assert.strictEqual(s.coach, true, '另一台开着，这台也要开着');
  assert.strictEqual(s.coachAt, 2000, '把云端那个时刻记下来，回头比先后用');
});

test('这台刚关掉、云端还是旧的「开」：不把自己拽回去', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ coach: false, coachAt: 5000 })) },
  });
  t.after(() => page.close());

  const changed = page.window.applyCoach({ on: true, at: 3000 });
  assert.strictEqual(changed, false, '来的是更早拨的那份，本机不动');

  page.window.saveState();
  assert.strictEqual(saved(page).coach, false);
});

test('这台还没拨过：云端有就照着来', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  assert.strictEqual(page.window.applyCoach({ on: true, at: 1 }), true);
  page.window.saveState();
  assert.strictEqual(saved(page).coach, true);
});

test('一样的时刻、一样的状态：不算改动，别白推一遍', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ coach: true, coachAt: 9000 })) },
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.applyCoach({ on: true, at: 9000 }), false);
});

test('拨开关会盖上拨动时刻，并落到本机存储', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.toggleCoach();
  page.window.saveState();

  const s = saved(page);
  assert.strictEqual(s.coach, true);
  assert.ok(s.coachAt > 0, '得带上时刻：' + s.coachAt);
});
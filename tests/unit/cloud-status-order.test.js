'use strict';

/* 当前状态（正在学什么 / 在做什么）多设备共用一份，最怕两台互相盖：
 *   电脑上还在计时「数卷」，平板只是打开了一下，就把自己手上更旧的那份推上来，
 *   电脑一刷新，「数卷」跳回半小时前的「上厕所」。
 * 所以装回本机时要比一下先后：谁后开始 / 后停下，就听谁的。
 * 另外「学习中」和「上厕所」这类普通活动是互斥的，老版本留下的两份并存要清掉一份。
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
    view: 'parent',
  }, over || {});
}

function focusAt(start, name) {
  return { phase: 'work', start, name, sess: 1, habits: {}, est: 0, estHit: false };
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

test('statusAt 取状态里最晚的那个时刻', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const at = page.window.statusAt({
    running: { key: 'toilet', start: 1000 },
    focus: focusAt(3000, '数卷'),
    paused: null,
  });
  assert.strictEqual(at, 3000, '两样并存时，按后开始的那份算');

  assert.strictEqual(page.window.statusAt({ running: null, focus: null, paused: null }), 0);
  assert.strictEqual(page.window.statusAt(null), 0);
});

test('云端那份比本机旧：不把正在进行的这段拽回去', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: focusAt(now - 60000, '数卷') })) },
  });
  t.after(() => page.close());

  const changed = page.window.applyStatus({
    running: null,
    focus: focusAt(now - 3600000, '上厕所'),
    paused: null,
  });

  assert.strictEqual(changed, false, '来的是旧的，本机不该被改');
  page.window.saveState();
  assert.strictEqual(saved(page).focus.name, '数卷', '本机还在做数卷，不能被盖成上厕所');
});

test('云端那份更新：本机跟着变', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: focusAt(1000, '上厕所') })) },
  });
  t.after(() => page.close());

  const changed = page.window.applyStatus({
    running: null,
    focus: focusAt(2000, '数卷'),
    paused: null,
  });

  assert.strictEqual(changed, true);
  page.window.saveState();
  assert.strictEqual(saved(page).focus.name, '数卷', '另一台刚开始做数卷，这台要跟着显示');
});

test('本机什么都没在跑：云端有就来', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const changed = page.window.applyStatus({
    running: null,
    focus: focusAt(2000, '数卷'),
    paused: null,
  });

  assert.strictEqual(changed, true);
  page.window.saveState();
  assert.strictEqual(saved(page).focus.name, '数卷');
});

test('「上厕所」和「学习中」并存：只留后开始的那份', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.applyStatus({
    running: { key: 'toilet', start: 1000, interrupt: true },
    focus: focusAt(2000, '数卷'),
    paused: null,
  });
  page.window.saveState();
  let s = saved(page);
  assert.strictEqual(s.focus && s.focus.name, '数卷', '后点的「数卷」要留着');
  assert.strictEqual(s.running, null, '更早的那趟厕所不该还挂着');

  // 反过来：先学习、后去上厕所，学习这段就该收掉
  page.window.applyStatus({
    running: { key: 'toilet', start: 5000 },
    focus: focusAt(4000, '数卷'),
    paused: null,
  });
  page.window.saveState();
  s = saved(page);
  assert.strictEqual(s.running && s.running.key, 'toilet');
  assert.strictEqual(s.focus, null, '后去的厕所赢，学习那段不该同时还在跑');
});
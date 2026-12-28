'use strict';

/* 作业每天都是新的一批：
 *   - 昨天没做完的，今天不会自动跳到今天的清单里，它就躺在「历史作业」，带着原来的日期
 *   - 今天录同名作业 = 今天这份新活，另开一条
 *   - 今天已经有了同名的，再录一次不会多出一行
 *
 * 手机上真碰到的：昨天那份没做完，今天录同名的，它被"接"到今天的清单上，
 * 前面挂个（12/25）的旧日期标注，看着像今天的活其实是前几天的。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const DAY = 86400000;

function pad(n) { return n < 10 ? '0' + n : String(n); }
function dayKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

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

/* 昨天 19:00 记的作业：和「今天」永远隔着一天，跨不跨周末都不影响判断 */
function yesterday(now) {
  const d = new Date(now - DAY);
  d.setHours(19, 0, 0, 0);
  return d.getTime();
}

async function open(homework) {
  const now = Date.now();
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(homework(now))) } });
  return { page, now };
}

function addHomework(page, title) {
  page.document.getElementById('hwTitle').value = title;
  page.window.saveHw();
}

test('昨天没做完的，今天不往上跳：只在历史里带着原日期', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 11, at: oldAt, title: '改英卷', status: 'todo', cat: 'english' }];
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.todayHomework().length, 0, '今天的清单是空的');
  assert.deepStrictEqual(Array.from(page.window.histHomework(), (h) => h.id), [11], '它躺在历史里');
  assert.ok(!page.window.histHomework()[0].usedOn, '没被悄悄标成今天在用');
});

test('今天录同名作业：新开今天的一条，历史里那条原样留着', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 11, at: oldAt, title: '改英卷', status: 'todo', cat: 'english' }];
  });
  t.after(() => page.close());

  addHomework(page, '改英卷');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1, '今天的清单上只有一条');
  assert.notStrictEqual(today[0].id, 11, '是今天新开的一条，不是把昨天的接过来');
  assert.strictEqual(dayKeyOf(today[0].at), page.window.todayKey(), '日期就是今天');
  assert.strictEqual(today[0].status, 'todo');

  const row = page.document.getElementById('hwList').querySelector('.hw');
  assert.ok(row, '上面能看到这条');
  assert.strictEqual(row.querySelector('.hw-flag'), null, '今天记的不带旧日期标注');

  assert.deepStrictEqual(Array.from(page.window.histHomework(), (h) => h.id), [11], '历史里还是昨天那条');
});

test('学习区顺手补一条作业，也不会去接昨天没做完的', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 41, at: oldAt, title: '口算', status: 'todo', cat: 'math', missing: false }];
  });
  t.after(() => page.close());

  const title = page.window.ensureHomework('口算');
  assert.strictEqual(title, '口算', '确实新建了一条');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1);
  assert.notStrictEqual(today[0].id, 41, '不是把昨天那条拿到今天');
  assert.strictEqual(dayKeyOf(today[0].at), page.window.todayKey());
});

test('今天已经有了同名作业：再录一次不会多出一行', async (t) => {
  const { page } = await open((ts) => [
    { id: 31, at: ts, title: '背古诗', status: 'todo', cat: 'chinese' },
  ]);
  t.after(() => page.close());

  addHomework(page, '背古诗');

  assert.strictEqual(page.window.todayHomework().length, 1);
  assert.strictEqual(page.document.querySelectorAll('#hwList .hw').length, 1, '清单上没有第二行');
});
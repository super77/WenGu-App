'use strict';

/* 作业别越记越多：
 *   - 再录一次同名作业，如果历史里那条还没做完，就把它接到今天，不新开一条
 *   - 同名那条已经做完了，才新开（今天本来就该有新的那份）
 *   - 今天已经有了同名的，再录一次不多出一行
 *
 * 手机上真碰到的：每天录一遍，昨天的全沉进「历史作业」，攒到三十条。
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

test('同名没做完：接到今天，不新开一条', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 11, at: oldAt, title: '改英卷', status: 'todo', cat: 'english' }];
  });
  t.after(() => page.close());

  assert.strictEqual(page.window.todayHomework().length, 0, '昨天那条不在今天的清单里');
  assert.deepStrictEqual(Array.from(page.window.histHomework(), (h) => h.id), [11], '它躺在历史里');

  addHomework(page, '改英卷');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1, '清单上还是一条，没多出一份');
  assert.strictEqual(today[0].id, 11, '接过来的是昨天那条，不是新条目');
  assert.strictEqual(dayKeyOf(today[0].at), dayKeyOf(oldAt), '原日期不动，清单上还会标出来');

  const row = page.document.getElementById('hwList').querySelector('.hw[data-hw="11"]');
  assert.ok(row, '上面能看到这条');
  assert.ok(row.querySelector('.hw-flag'), '标题后面标着它原来是哪天的');
});

test('同名已经做完：今天该有新的那份，照旧新开一条', async (t) => {
  const { page } = await open((ts) => [
    { id: 21, at: yesterday(ts), title: '口算', status: 'done', cat: 'math' },
  ]);
  t.after(() => page.close());

  addHomework(page, '口算');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1, '今天有一条');
  assert.notStrictEqual(today[0].id, 21, '是新开的那条，不是把做完的旧条目拽回来');
  assert.strictEqual(today[0].status, 'todo', '新作业从未开始开始');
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
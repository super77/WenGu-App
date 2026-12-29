'use strict';

/* 作业每天一批的四条口径（家长定过的）：
 *   1 同名没做完  → 今天照旧新开一条（日期是今天，不是旧那条）
 *   2 同名已做完  → 今天也该有新的那份，新开一条
 *   3 今天已记过同名 → 先问一句：合成一条（只更新那条）还是再开一条
 *   4 从历史接管过来的，仍留在历史里；当天没做完，第二天就不在主区了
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

function toastText(page) {
  const t = page.document.getElementById('toast');
  return t ? t.textContent.trim() : '';
}

test('同名没做完：今天新开一条，日期是今天', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 11, at: oldAt, title: '改英卷', status: 'todo', cat: 'english' }];
  });
  t.after(() => page.close());

  addHomework(page, '改英卷');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1);
  assert.notStrictEqual(today[0].id, 11);
  assert.strictEqual(dayKeyOf(today[0].at), page.window.todayKey(), '新那条的日期是今天');
  assert.strictEqual(dayKeyOf(oldAt) === dayKeyOf(today[0].at), false, '和旧那条不是同一天');
});

test('同名已做完：今天照样新开一条', async (t) => {
  const { page } = await open((ts) => [
    { id: 21, at: yesterday(ts), title: '口算', status: 'done', cat: 'math' },
  ]);
  t.after(() => page.close());

  addHomework(page, '口算');

  const today = page.window.todayHomework();
  assert.strictEqual(today.length, 1);
  assert.notStrictEqual(today[0].id, 21);
  assert.strictEqual(today[0].status, 'todo');
});

function tick() {
  return new Promise(function (r) { setTimeout(r, 30); });
}

test('今天已记过同名：先问一句，选「合成一条」就只更新那一行', async (t) => {
  const { page } = await open((ts) => [
    { id: 31, at: ts, title: '背古诗', status: 'todo', cat: 'chinese' },
  ]);
  t.after(() => page.close());

  page.document.getElementById('hwTitle').value = '背古诗';
  page.window.saveHw();
  await tick();

  assert.ok(page.document.getElementById('askDialog').classList.contains('open'), '同名了要问一句');

  page.document.getElementById('askYes').click();      // 合成一条
  await tick();

  assert.strictEqual(page.window.todayHomework().length, 1, '还是一条');
  assert.strictEqual(page.document.querySelectorAll('#hwList .hw').length, 1);
  assert.strictEqual(toastText(page), '合成一条了，用的是这次填的科目');
});

test('接管过来的留在历史里，第二天就不在主区了', async (t) => {
  let oldAt = 0;
  const { page } = await open((ts) => {
    oldAt = yesterday(ts);
    return [{ id: 41, at: oldAt, title: '改数本', status: 'todo', cat: 'math' }];
  });
  t.after(() => page.close());

  page.window.promoteHomework(41);           // 从历史里点到今天来做

  assert.deepStrictEqual(
    Array.from(page.window.todayHomework(), (h) => h.id).sort(),
    [41],
    '今天主区里显示了它'
  );
  assert.ok(
    page.window.histHomework().some(function (h) { return h.id === 41; }),
    '历史里也还留着，点过的没被搬走'
  );

  // 换成「第二天」：昨天接管、当天没做完
  const st = JSON.parse(page.window.localStorage.getItem(STORE));
  const h = st.homework.filter(function (x) { return x.id === 41; })[0];
  h.usedOn = dayKeyOf(yesterday(Date.now()));    // 接管发生在昨天
  page.window.localStorage.setItem(STORE, JSON.stringify(st));

  const next = await loadPage({ storage: { [STORE]: JSON.stringify(st) } });
  t.after(() => next.close());

  const ids = Array.from(next.window.todayHomework(), function (x) { return x.id; });
  assert.strictEqual(ids.indexOf(41), -1, '第二天主区里不再显示这条没做完的');
  assert.ok(
    next.window.histHomework().some(function (x) { return x.id === 41; }),
    '它退回历史里等着'
  );
});
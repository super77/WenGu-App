'use strict';

/* 同名作业：今天已经记过「语文卷」，再加一条「语文卷」时不能悄悄并进去 ——
 * 有人是同一项分两次做（要两条），有人是刚才记重了（要合成一条）。
 * 所以先问一句，两个结果都留着。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const MIN = 60000;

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
    sound: { on: true, vol: 0.6 },
    view: 'parent',
  }, over || {});
}

function hw(title, at, extra) {
  return Object.assign({
    id: at, title: title, subject: '', status: 'todo', missing: false,
    cat: '', at: at, updated: at,
  }, extra || {});
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

function tick() {
  return new Promise(function (r) { setTimeout(r, 30); });
}

/** 打开「＋」表单，填一条作业，点保存 */
function addHw(page, title, subject) {
  page.document.getElementById('hwAdd').click();
  page.document.getElementById('hwTitle').value = title;
  const sub = page.document.getElementById('hwSubject');
  if (sub && subject) sub.value = subject;
  page.document.getElementById('hwSave').click();
}

function todayHomeworkOf(page, title) {
  return saved(page).homework.filter(function (h) { return h.title === title; });
}

test('加一条今天已有的作业：先弹窗问一句', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 30 * MIN)] })) },
  });
  t.after(() => page.close());

  addHw(page, '语文卷', '第三单元');
  await tick();

  const dlg = page.document.getElementById('askDialog');
  assert.ok(dlg.classList.contains('open'), '同名了要问一句');
  const tip = page.document.getElementById('askTip').textContent;
  assert.ok(tip.indexOf('语文卷') >= 0, '得说清是哪一条重了：' + tip);
  assert.strictEqual(todayHomeworkOf(page, '语文卷').length, 1, '还没选，不能先落库');
});

test('选「合成一条」：不新增，只把科目补上', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 30 * MIN)] })) },
  });
  t.after(() => page.close());

  addHw(page, '语文卷', '第三单元');
  await tick();
  page.document.getElementById('askYes').click();
  await tick();

  const list = todayHomeworkOf(page, '语文卷');
  assert.strictEqual(list.length, 1, '合成一条，不该冒出两条');
  assert.strictEqual(list[0].subject, '第三单元', '这次填的科目要落上去');
});

test('选「再开一条」：真就多一条同名的', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 30 * MIN)] })) },
  });
  t.after(() => page.close());

  addHw(page, '语文卷', '第四单元');
  await tick();
  page.document.getElementById('askNo').click();
  await tick();

  const list = todayHomeworkOf(page, '语文卷');
  assert.strictEqual(list.length, 2, '同一项分两次做，就得留两条');
});

test('没同名：不弹窗，直接记上', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 30 * MIN)] })) },
  });
  t.after(() => page.close());

  addHw(page, '数卷');
  await tick();

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'), '不重就别拦着');
  assert.strictEqual(todayHomeworkOf(page, '数卷').length, 1);
});

test('一次填两行、其中一行同名：弹窗点名那一行', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 30 * MIN)] })) },
  });
  t.after(() => page.close());

  addHw(page, '语文卷\n数卷');
  await tick();

  const tip = page.document.getElementById('askTip').textContent;
  assert.ok(tip.indexOf('语文卷') >= 0, '要点名重的那行：' + tip);
  assert.ok(tip.indexOf('数卷') < 0, '没重的那行不该被点名：' + tip);

  page.document.getElementById('askNo').click();   // 两行都要：一条新的数卷 + 再开一条语文卷
  await tick();

  assert.strictEqual(todayHomeworkOf(page, '语文卷').length, 2);
  assert.strictEqual(todayHomeworkOf(page, '数卷').length, 1);
});

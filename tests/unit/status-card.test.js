'use strict';

/**
 * 状态卡段行的单元测试：装真页面 + 预置一份 localStorage 状态，
 * 直接调 roundRows / todayStatByName / renderLive，断言算出来的结果和渲染出的行。
 *
 * 这一组覆盖的是「本轮」这套规则：
 *   - 两段学习之间空 5 分钟以上就算上一轮，上一轮不进段行
 *   - 本轮中间的短歇（休息 / 上厕所）也要排进去
 *   - 段号只发给学习行，最早的算第 1 段
 *   - 时长一律 mm:ss，胶囊里带「今天几次」
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const MIN = 60000;
const STORE = 'wengu_activity_v1';

/**
 * 一份固定的“本轮”现场（相对 now 的偏移，避开跨天）：
 *   12 分钟前 英语 30 秒        —— 空档 5.5 分钟，属于上一轮
 *    6 分钟前 语文 30 秒
 *  5.4 分钟前 歇 45 秒
 *  4.5 分钟前 口算 60 秒（预计 5 分）
 *    3 分钟前 上厕所 20 秒
 *   90 秒前开始学口算（进行中）
 */
function buildRound(now) {
  const records = [
    { id: 'r1', key: 'study', name: '英语', start: now - 12 * MIN, end: now - 11.5 * MIN, seconds: 30, est: 0, sess: 1 },
    { id: 'r2', key: 'study', name: '语文', start: now - 6 * MIN, end: now - 5.5 * MIN, seconds: 30, est: 0, sess: 2 },
    { id: 'r3', key: 'break', name: '', start: now - 5.4 * MIN, end: now - 4.65 * MIN, seconds: 45, sess: 2 },
    { id: 'r4', key: 'study', name: '口算', start: now - 4.5 * MIN, end: now - 3.5 * MIN, seconds: 60, est: 5, sess: 2 },
    { id: 'r5', key: 'toilet', name: '', start: now - 3 * MIN, end: now - 2.67 * MIN, seconds: 20, sess: 2 },
  ];
  const focus = { phase: 'work', name: '口算', start: now - 90000, sess: 2, est: 5 };
  return { records, focus };
}

function seedState(now) {
  const { records, focus } = buildRound(now);
  return {
    records,
    running: null,
    focus,
    paused: false,
    notes: [],
    homework: [],
    mistakes: [],
    school: [],
    calendar: [],
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

async function openSeeded() {
  const now = Date.now();
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seedState(now)) } });
  return { page, now };
}

test('roundRows：只取本轮，正在学的排最前，上一轮的不混进来', async (t) => {
  const { page, now } = await openSeeded();
  t.after(() => page.close());

  const rows = page.window.roundRows(now);

  // 数组来自 jsdom 那个 realm，拷一份再比，免得栽在原型不同上
  assert.deepStrictEqual(
    Array.from(rows, (r) => r.kind),
    ['study', 'rest', 'study', 'rest', 'study'],
    '本轮应是 学习/歇/学习/歇/学习 交替，按时间从近到远'
  );
  assert.deepStrictEqual(
    Array.from(rows.filter((r) => r.kind === 'study'), (r) => r.name),
    ['口算', '口算', '语文'],
    '进行中的口算排第一，后面按时间倒序'
  );
  assert.strictEqual(rows[0].live, true, '第一行必须是正在学的那段');
  assert.ok(
    !rows.some((r) => r.name === '英语'),
    '空了 5.5 分钟的英语属于上一轮，不该出现在段行'
  );
});

test('roundRows：本轮里的短歇也占一行，带图标和自己的时长', async (t) => {
  const { page, now } = await openSeeded();
  t.after(() => page.close());

  const rest = page.window.roundRows(now).filter((r) => r.kind === 'rest');

  assert.strictEqual(rest.length, 2, '一次歇 + 一次上厕所');
  assert.deepStrictEqual(Array.from(rest, (r) => r.label), ['上厕所', '休息'], '近的在前');
  assert.deepStrictEqual(Array.from(rest, (r) => r.sec), [20, 45]);
  rest.forEach((r) => assert.ok(r.ico, '每行都有图标，占段号那一格'));
});

test('todayStatByName：今天同一项的各段加起来，并数出学了几次', async (t) => {
  const { page, now } = await openSeeded();
  t.after(() => page.close());

  const stat = page.window.todayStatByName(now);

  assert.strictEqual(stat['语文'].sec, 30);
  assert.strictEqual(stat['语文'].times, 1);
  assert.strictEqual(stat['英语'].sec, 30, '上一轮也照样计入今天');
  assert.strictEqual(stat['英语'].times, 1);
  assert.strictEqual(stat['口算'].times, 2, '今天两段口算：一段学完 + 一段在学');
  assert.ok(stat['口算'].sec >= 150 && stat['口算'].sec < 160, '口算合计 60 + 90 秒');
});

test('renderLive：段号只给学习行，短歇行不带胶囊，时长都是 mm:ss', async (t) => {
  const { page } = await openSeeded();
  t.after(() => page.close());

  page.window.renderLive();

  const rows = Array.from(page.document.querySelectorAll('#curTasks .cur-task-row'));
  assert.strictEqual(rows.length, 5);
  assert.deepStrictEqual(
    rows.map((el) => el.classList.contains('rest')),
    [false, true, false, true, false]
  );

  // 进行中那行有金条高亮，但没有「进行中」三个字
  assert.ok(rows[0].classList.contains('on'));
  assert.ok(!/进行中/.test(rows[0].textContent), '段行不再写「进行中」');

  // 段号：学习行 3 / 2 / 1，短歇行只有图标
  const studyNos = rows
    .filter((el) => !el.classList.contains('rest'))
    .map((el) => el.querySelector('.cur-seg-no').textContent.trim());
  assert.deepStrictEqual(studyNos, ['第 3 段', '第 2 段', '第 1 段']);
  const restNos = rows
    .filter((el) => el.classList.contains('rest'))
    .map((el) => el.querySelector('.cur-seg-no').textContent.trim());
  assert.strictEqual(restNos.length, 2);
  restNos.forEach((txt) => assert.ok(!/第/.test(txt), '短歇行不编号'));

  // 胶囊：学习行有「今天 N 次 · mm:ss」，短歇行没有
  assert.match(rows[0].querySelector('.cur-seg-today').textContent, /^今天 2 次 · \d{2}:\d{2}$/);
  assert.strictEqual(rows[1].querySelector('.cur-seg-today'), null);

  // 时长一律 mm:ss，语文 30 秒就是 00:30
  rows.forEach((el) => {
    assert.match(el.querySelector('.cur-seg-dur').textContent, /^\d{2}:\d{2}$/);
  });
  assert.strictEqual(rows[4].querySelector('.cur-seg-dur').textContent, '00:30');

  // 预计 5 分、实际 1 分：还剩 04:00（用的是 mm:ss，不写汉字）
  assert.match(rows[2].querySelector('.cur-seg-tag').textContent, /^剩余 04:00$/);
});

test('renderLive：超了预计就报超时多少，没设预计则不给标签', async (t) => {
  const now = Date.now();
  const records = [
    // 预计 1 分、实际 90 秒：超了 30 秒
    { id: 'x1', key: 'study', name: '口算', start: now - 5 * MIN, end: now - 3.5 * MIN, seconds: 90, est: 1, sess: 1 },
    // 没设预计：不该出现标签
    { id: 'x2', key: 'study', name: '语文', start: now - 3 * MIN, end: now - 2.5 * MIN, seconds: 30, est: 0, sess: 1 },
  ];
  const focus = { phase: 'work', name: '语文', start: now - 30000, sess: 1, est: 0 };
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(Object.assign(seedState(now), { records, focus })),
    },
  });
  t.after(() => page.close());

  page.window.renderLive();
  const rows = Array.from(page.document.querySelectorAll('#curTasks .cur-task-row'));

  const over = rows.find((el) => /口算/.test(el.textContent));
  assert.strictEqual(over.querySelector('.cur-seg-tag').textContent, '超时 00:30');
  assert.ok(over.querySelector('.cur-seg-tag').classList.contains('slow'), '超时用超标的颜色');

  const plain = rows.find((el) => /语文/.test(el.textContent));
  assert.strictEqual(plain.querySelector('.cur-seg-tag'), null, '没估过时间就不显示剩余');
});

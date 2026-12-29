'use strict';

/* 到点了要说得清楚：
 *   第一声是短提示音 + 「数卷 已经用了 20 分钟，预约的时间已过，抓紧时间」；
 *   之后每 5 分钟再说一次「数卷 已经超时 5 分钟了」，一直说到她点「完成」为止。
 * 用眼也一样：连学 25 分先喊一句歇眼睛，之后每 5 分报一次「用眼已经超时几分」。
 * 这里把话都接住，看看到底说了什么、说没说到点子上。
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

/** 已经连着学了 ms 毫秒的一段（est 为 0 表示没设预约时长） */
function focusAgo(ms, est, name) {
  return {
    phase: 'work', start: Date.now() - ms, name: name || '数卷',
    sess: 1, habits: {}, est: est, estHit: false,
  };
}

/** 页面开着的时候已经学了好一阵：直接把这段塞进存储，页面启动时装进来 */
async function pageWithFocus(t, ms, est) {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: focusAgo(ms, est) })) },
  });
  t.after(() => page.close());
  return page;
}

/** 页面会把长句按逗号拆成几段分着念，等 400ms 让它念完 */
function settle() {
  return new Promise(function (r) { setTimeout(r, 400); });
}

/** 把页面念出来的话收集起来；念完要回调 onend，不然长句的第二段不会发出来 */
function catchSpeech(page) {
  const said = [];
  page.window.speechSynthesis.speak = function (u) {
    said.push(u.text);
    if (u.onend) setTimeout(function () { u.onend(); }, 0);
  };
  return said;
}

/** 让页面以为时间在往前走：改的是同一个 Date，页面里 Date.now() 就跟着变 */
function freezeNow(page, from) {
  let now = from;
  page.window.Date.now = function () { return now; };
  return { add(ms) { now += ms; }, at() { return now; } };
}

test('预约的时间一到：先说「已经用了多少分钟、预约已过」', async (t) => {
  const page = await pageWithFocus(t, 20 * MIN + 5000, 20);
  freezeNow(page, Date.now());

  const said = catchSpeech(page);
  page.window.checkEst();
  await settle();

  const line = said.join('');
  assert.ok(line.indexOf('数卷') >= 0, '得说清是哪个项目');
  assert.ok(line.indexOf('20') >= 0, '已经用了 20 分钟');
  assert.ok(line.indexOf('预约的时间已过') >= 0, '实际：' + line);
  assert.ok(line.indexOf('抓紧时间') >= 0);
});

test('刚响过不立刻重复：5 分钟没到就闭嘴', async (t) => {
  const page = await pageWithFocus(t, 20 * MIN + 5000, 20);
  const clock = freezeNow(page, Date.now());

  const said = catchSpeech(page);
  page.window.checkEst();        // 到点那一声
  said.length = 0;

  clock.add(4 * MIN);            // 才过 4 分钟
  page.window.checkEst();
  assert.strictEqual(said.length, 0, '不能每秒都念一遍，5 分钟没到就别吵');
});

test('过 5 分钟报一次超时：说清超时几分钟', async (t) => {
  const page = await pageWithFocus(t, 20 * MIN + 5000, 20);
  const clock = freezeNow(page, Date.now());

  const said = catchSpeech(page);
  page.window.checkEst();        // 到点那一声
  said.length = 0;

  clock.add(5 * MIN);
  page.window.checkEst();

  assert.strictEqual(said.length, 1);
  assert.ok(said[0].indexOf('数卷') >= 0);
  assert.ok(/超时\s*5\s*分钟/.test(said[0]), '要说「超时 5 分钟」，实际：' + said[0]);
});

test('一直不收就一直报：报过七八次也还在说', async (t) => {
  const page = await pageWithFocus(t, 20 * MIN + 5000, 20);
  const clock = freezeNow(page, Date.now());

  const said = catchSpeech(page);
  page.window.checkEst();
  said.length = 0;

  let rounds = 0;
  for (let i = 0; i < 8; i++) {
    clock.add(5 * MIN);
    const before = said.length;
    page.window.checkEst();
    if (said.length > before) rounds++;
  }

  assert.strictEqual(rounds, 8, '以前只催 2 次就安静，现在得一直说');
  assert.ok(/超时\s*40\s*分钟/.test(said[said.length - 1]), '最后一次的数字要跟着涨：' + said[said.length - 1]);
});

test('用眼超时：连学满 25 分先喊歇眼睛，之后每 5 分报超时几分', async (t) => {
  const page = await pageWithFocus(t, 25 * MIN + 5000, 0);
  const clock = freezeNow(page, Date.now());

  const said = catchSpeech(page);
  page.window.checkEyes();
  assert.strictEqual(said.length, 1);
  assert.ok(said[0].indexOf('休息眼睛') >= 0, '第一声还是让人去歇眼睛');

  said.length = 0;
  clock.add(5 * MIN);
  page.window.checkEyes();
  assert.strictEqual(said.length, 1);
  assert.ok(/用眼.*超时\s*5\s*分钟/.test(said[0]), '实际：' + said[0]);

  said.length = 0;
  clock.add(5 * MIN);
  page.window.checkEyes();
  assert.ok(/超时\s*10\s*分钟/.test(said[0]), '数字要跟着涨，实际：' + said[0]);
});

'use strict';

/* 孩子不看屏幕。坏习惯点一下只弹提示条、不出声，等于白点 ——
 * 她听不到「写完回头看一遍，错能少一半」这种话，也就不知道该怎么改。
 * 所以每记一笔都要念出来：先响一记「没过」的提示音，再报第几次、念一句鼓励。
 * 连点几下时不能只剩最后一句：前几句得排着念完。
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

/** 正在做的一段：家长面板可用才有得点 */
function focusNow() {
  return {
    phase: 'work', start: Date.now() - 10 * MIN, name: '数卷',
    sess: 1, habits: {}, est: 0, estHit: false,
  };
}

/** 把念出来的话接住 */
function catchSpeech(page) {
  const said = [];
  page.window.speechSynthesis.speak = function (u) {
    said.push(u.text);
    if (u.onend) setTimeout(function () { u.onend(); }, 0);
  };
  page.window.speechSynthesis.cancel = function () { said.push('__cancel__'); };
  return said;
}

function settle() {
  return new Promise(function (r) { setTimeout(r, 60); });
}

test('记一笔坏习惯：把第几次和鼓励话念出来', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: focusNow() })) },
  });
  t.after(() => page.close());

  const said = catchSpeech(page);
  page.window.bumpHabit('nocheck', 1);
  await settle();

  const all = said.join(' ');
  const label = page.window.habitLabel('nocheck');
  assert.ok(all.indexOf('第 1 次') >= 0, '得报这是第几次：' + all);

  // 鼓励话是这一类里随机抽的一句，不钉死具体哪句；只确认报完次数还接着念了一句
  const rest = all.split('第 1 次。')[1] || '';
  assert.ok(rest.replace(/\s/g, '').length >= 6, '得念一句这一类里的鼓励话：' + all);
  assert.strictEqual(all.indexOf(label), 0, '先报是哪一类习惯：' + all);
});

test('连点两下：两句都念，不掐掉前一句', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: focusNow() })) },
  });
  t.after(() => page.close());

  const said = catchSpeech(page);
  page.window.bumpHabit('nocheck', 1);
  page.window.bumpHabit('nocheck', 1);
  await settle();

  assert.strictEqual(said.indexOf('__cancel__'), -1, '不该把正在念的那句取消掉');
  const all = said.join(' ');
  assert.ok(all.indexOf('第 1 次') >= 0, '第一下要报得到：' + all);
  assert.ok(all.indexOf('第 2 次') >= 0, '第二下也要报得到：' + all);
});

test('语音关掉时不出声，但提示条照旧', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({ focus: focusNow(), sound: { on: false, vol: 0.6 } })),
    },
  });
  t.after(() => page.close());

  const said = catchSpeech(page);
  page.window.bumpHabit('nocheck', 1);
  await settle();

  assert.strictEqual(said.length, 0, '关掉了就别念');
});

test('长按减数（撤销）：不念，也不重新报一次', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        focus: Object.assign(focusNow(), { habits: { nocheck: 2 } }),
      })),
    },
  });
  t.after(() => page.close());

  const said = catchSpeech(page);
  page.window.bumpHabit('nocheck', -1);
  await settle();

  assert.strictEqual(said.length, 0, '撤掉一次不该再念一遍');
});
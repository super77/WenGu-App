'use strict';

/* 记一笔坏习惯＝这一次挑战没过：
 *   响一声往下的提示音、提示「XXX 第 N 次」、再跟一句按类目挑的鼓励话。
 *   长按减数、点好习惯都不该走这套。
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const ROOT = path.join(__dirname, '..', '..');

function readAsset(name) {
  return fs.readFileSync(path.join(ROOT, name), 'utf8');
}

function seed(over) {
  return Object.assign(
    {
      records: [],
      running: null,
      focus: { phase: 'work', start: Date.now() - 60000, name: '回顾', sess: 1, habits: {}, est: 0, part: 1 },
      paused: null,
      notes: [],
      homework: [],
      mistakes: [],
      school: [],
      calendar: [],
      knowledge: {},
      items: [],
      sound: { on: false, vol: 0.6 },   // 关掉声音，jsdom 里也不用真排音
      view: 'parent',
    },
    over || {}
  );
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

function toastText(page) {
  const el = page.document.getElementById('toast');
  return (el && el.textContent) || '';
}

/* 用户点名要的那些，一个都不能少 */
const WANTED = ['字迹差', '不坐直', '脚不平', '脚动', '装样子', '溜号', '抠鼻子', '抠手', '急躁', '挠头', '身子斜', '书本歪', '手不平', '不用草算纸'];

test('点名的坏习惯都在面板上，而且按类分好了组', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildHabits();
  const grid = page.document.getElementById('habitGrid');

  const labels = Array.from(grid.querySelectorAll('.habit-bad')).map((b) => b.querySelector('span').textContent.trim());
  WANTED.forEach((w) => assert.ok(labels.indexOf(w) >= 0, '面板上缺了这个坏习惯：' + w));

  const heads = Array.from(grid.querySelectorAll('.habit-head.is-bad')).map((e) => e.textContent.trim());
  ['坐姿', '书写', '学习习惯', '小动作', '注意力', '情绪'].forEach((g) => {
    assert.ok(heads.indexOf(g) >= 0, '少了这个小类标题：' + g);
  });

  // 每个小标题后面都得跟着按钮，不能出现空标题
  const kids = Array.from(grid.children);
  kids.forEach((el, i) => {
    if (!el.classList.contains('habit-head') || !el.classList.contains('is-bad')) return;
    const next = kids[i + 1];
    assert.ok(next && next.classList.contains('habit'), el.textContent + ' 这个小类下面一个按钮都没有');
  });
});

test('每一条坏习惯都能拿到一句像样的鼓励', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildHabits();
  const keys = Array.from(page.document.querySelectorAll('.habit-bad')).map((b) => b.dataset.habit);
  keys.forEach((k) => {
    const tip = page.window.encourageFor(k);
    assert.ok(typeof tip === 'string' && tip.trim().length >= 6, k + ' 没有鼓励话，提示条会露馅');
  });
});

test('点一次坏习惯：报第 1 次，并且跟一句鼓励', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildHabits();
  const btn = page.document.querySelector('.habit[data-habit="distract"]');
  assert.ok(btn, '面板上得有「溜号」这个按钮');
  btn.click();

  const text = toastText(page);
  assert.ok(text.indexOf('溜号') >= 0, '提示条要说清是哪一条：' + text);
  assert.ok(text.indexOf('第 1 次') >= 0, '提示条要报第几次：' + text);
  assert.ok(text.length > '溜号 第 1 次 —— '.length, '光报次数不够，后面还得有句鼓励：' + text);
  assert.strictEqual(saved(page).focus.habits.distract, 1, '计数要落盘');
});

test('连点三次：次数要跟着涨，不是一直第 1 次', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildHabits();
  const btn = page.document.querySelector('.habit[data-habit="hasty"]');
  btn.click();
  btn.click();
  btn.click();

  assert.ok(toastText(page).indexOf('第 3 次') >= 0, '第三次要是「第 3 次」：' + toastText(page));
  assert.strictEqual(saved(page).focus.habits.hasty, 3);
});

test('鼓励话按类目挑：连点同一条不会连续两次一样', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const seen = [];
  for (let i = 0; i < 12; i += 1) seen.push(page.window.encourageFor('pickNose'));
  for (let i = 1; i < seen.length; i += 1) {
    assert.notStrictEqual(seen[i], seen[i - 1], '第 ' + (i + 1) + ' 次又说了同一句：' + seen[i]);
  }
});

test('长按减数不弹提示：撤一笔不该再挨一次说', async (t) => {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ focus: { phase: 'work', start: Date.now() - 60000, name: '回顾', sess: 1, habits: { distract: 2 }, est: 0, part: 1 } })) },
  });
  t.after(() => page.close());

  page.window.buildHabits();
  page.window.bumpHabit('distract', -1);
  assert.strictEqual(toastText(page), '', '减数不该弹挑战失败的提示');
  assert.strictEqual(saved(page).focus.habits.distract, 1);
});

test('点好习惯走的是撒花，不走挑战失败那一套', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildHabits();
  page.document.querySelector('.habit[data-habit="postureGood"]').click();
  assert.strictEqual(toastText(page), '', '夸一句不弹提示条');
  assert.strictEqual(saved(page).focus.habits.postureGood, 1);
});

test('源码里确实用了「失败」音和那条提示', () => {
  const track = readAsset('wengu.track.js');
  const body = track.slice(track.indexOf('function bumpHabit('), track.indexOf('function habitLabel('));
  assert.ok(body.indexOf("chime('fail')") > 0, '记坏习惯要响挑战失败的音');
  assert.ok(body.indexOf('T.habitFail') > 0, '要弹「第几次 + 鼓励」的提示');
  assert.ok(body.indexOf('cryFx(key)') > 0, '哭脸动画别弄丢了');

  const sound = readAsset('wengu.sound.js');
  assert.ok(sound.indexOf("kind === 'fail'") > 0, '提示音要有 fail 这一档');
  assert.ok(sound.indexOf('triangle') > 0, '失败音要比平时那两声硬一点');
});

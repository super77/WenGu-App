'use strict';

/* 补登那排类型怎么摆：
 *   常态化的（上厕所、吃喝、休整、刷牙、睡觉）不管那天记没记过都摆着 ——
 *     补登本来就是补「当时忘了点」的，按记过什么筛反而补不上；
 *   「学习准备」（预习 / 找作业 / 整理书包）看那天是不是上学日；
 *   作业单独列，只列那天这批作业（周五留的作业周末也算）＋ 那天从历史里点上来的那几条。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const DAY = 86400000;
const SAT = '2026-12-26';   // 周六
const TUE = '2026-12-29';   // 周二，上学日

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

function hw(title, at, extra) {
  return Object.assign({
    id: at, title: title, subject: '', status: 'todo', missing: false,
    cat: '', at: at, updated: at,
  }, extra || {});
}

/** 本地时区的 YYYY-MM-DD */
function key(ts) {
  const d = new Date(ts);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function keysOf(page, day) {
  return page.window.bfKeys(day).map(function (a) { return a.key; });
}

test('周六翻补登：日常那些照样都在，学习准备不摆', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const list = page.window.bfKeys(SAT);
  const prep = list.filter(function (a) { return a.group === 'prep'; });
  assert.strictEqual(prep.length, 0, '周末不该有预习 / 找作业 / 整理书包');

  const keys = list.map(function (a) { return a.key; });
  ['toilet', 'rest', 'brush', 'sleep'].forEach(function (k) {
    assert.ok(keys.indexOf(k) >= 0, k + ' 这种天天有的，周末也该能补');
  });
});

test('周二翻补登：学习准备还在', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const keys = keysOf(page, TUE);
  assert.ok(keys.indexOf('preview') >= 0);
  assert.ok(keys.indexOf('seek') >= 0);
});

test('那天只记过上厕所：别的日常照样能选，不按「记过什么」筛', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [{ key: 'toilet', start: now - 60 * 60000, end: now - 55 * 60000 }],
      })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page);
  assert.ok(keys.indexOf('rest') >= 0, '那天没记过休整，也得能补');
  assert.ok(keys.indexOf('toilet') >= 0);
});

test('当天的作业单独列出来，点它就补到那项作业上', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 2 * 3600000)] })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page);
  assert.ok(keys.indexOf('hw:语文卷') >= 0, '今天的作业要能选：' + keys.join('、'));
});

test('今天从历史里点上来的作业，也列出来', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        homework: [hw('上周的数卷', now - 5 * DAY, { usedOn: key(now) })],
      })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page);
  assert.ok(keys.indexOf('hw:上周的数卷') >= 0, '今天点上来做的老作业也能补：' + keys.join('、'));
});

test('没点过的老作业不列出来', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({ homework: [hw('上周的数卷', now - 5 * DAY)] })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page);
  assert.ok(keys.indexOf('hw:上周的数卷') < 0, '老作业留在历史里，别挤进补登：' + keys.join('、'));
});

test('补到某项作业上：落成带名字的学习段', async (t) => {
  const now = Date.now();
  const from = now - 90 * 60000;
  const to = now - 80 * 60000;

  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({ homework: [hw('语文卷', now - 3 * 3600000)] })),
    },
  });
  t.after(() => page.close());

  const r = page.window.backfillRecord('study', from, to, { name: '语文卷' });
  assert.ok(r.ok);
  page.window.saveState();

  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  const rec = saved.records.filter(function (x) { return x.manual; })[0];
  assert.ok(rec, '补登的那条要落下来');
  assert.strictEqual(rec.key, 'study');
  assert.strictEqual(rec.name, '语文卷', '得记住补的是哪项作业');
});

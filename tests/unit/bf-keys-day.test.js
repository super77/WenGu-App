'use strict';

/* 补登那排类型不能一年四季都一样：
 *   翻到周六，还把「预习 / 找作业 / 整理书包」摆出来，家长不知道那天到底上不上学；
 *   翻到只记过「上厕所」和「休整」的一天，还得在一长串里去找这两项。
 * 所以两件事叠起来：那天是不是上学日（决定有没有学习准备），那天真记过什么（只摆这些）。
 * 一条记录都没有的日子（还没开头、或者干脆空着）给全套，不然翻过去一个都补不了。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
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

/** 本地时间的某一刻，返回毫秒 */
function at(m, d, h, mi) {
  return new Date(2026, m - 1, d, h, mi || 0, 0, 0).getTime();
}

function keysOf(page, day) {
  return page.window.bfKeys(day).map(function (a) { return a.key; });
}

test('周六翻补登：学习准备那三项不摆', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const list = page.window.bfKeys(SAT);
  const prep = list.filter(function (a) { return a.group === 'prep'; });

  assert.strictEqual(prep.length, 0, '周末不该有预习 / 找作业 / 整理书包');
  assert.ok(list.some(function (a) { return a.key === 'toilet'; }), '上厕所周末也还在');
});

test('周二翻补登：学习准备还在', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const keys = keysOf(page, TUE);
  assert.ok(keys.indexOf('preview') >= 0);
  assert.ok(keys.indexOf('seek') >= 0);
});

test('那天只记过上厕所和休整：只摆这两项', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [
          { key: 'toilet', start: at(12, 26, 10, 5), end: at(12, 26, 10, 12) },
          { key: 'rest', start: at(12, 26, 16, 0), end: at(12, 26, 16, 20) },
        ],
      })),
    },
  });
  t.after(() => page.close());

  assert.strictEqual(keysOf(page, SAT).sort().join(','), 'rest,toilet');
});

test('别的一天的记录不影响这一天', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [{ key: 'toilet', start: at(12, 26, 10, 5), end: at(12, 26, 10, 12) }],
      })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page, TUE);   // 周二这天没记过东西
  assert.ok(keys.indexOf('rest') >= 0, '空白的一天要给全套，不能只剩厕所');
  assert.ok(keys.indexOf('preview') >= 0, '上学日的学习准备照常在');
});

test('那天只记了「学习」（补登表里本来就没有这项）：退回全套，不是空的', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [{ key: 'study', start: at(12, 29, 19, 0), end: at(12, 29, 19, 30) }],
      })),
    },
  });
  t.after(() => page.close());

  const keys = keysOf(page, TUE);
  assert.ok(keys.length > 1, '不能一个都选不了');
  assert.ok(keys.indexOf('toilet') >= 0);
});

test('不传日期时沿用当前选中的那天', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const keys = page.window.bfKeys().map(function (a) { return a.key; });
  assert.ok(keys.length > 0, '一句话都不传也不能空');
});

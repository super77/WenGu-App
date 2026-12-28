'use strict';

/* 补登：当时忘了点，事后补一条「刚才干了什么」。
 * 关键不是多一行，而是把这几个分钟从学习段里剥出去 ——
 * 学习总时长要跟着少，时间轴不能显示成「一直在学」。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

function at(h, m) {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

function stateWith(records) {
  return JSON.stringify({
    records: records, running: null, focus: null, paused: null,
    notes: [], homework: [], mistakes: [], school: [], calendar: {},
    knowledge: {}, items: [], sound: {}, view: 'parent',
  });
}

async function open(t, records) {
  const page = await loadPage({ storage: { [STORE]: stateWith(records) } });
  t.after(() => page.close());
  return page;
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE));
}

const STUDY = { id: 0, key: 'study', name: '改英卷', sess: 1, part: 1 };

test('补在学习中间：学习被切成两段，这几分钟不算学习', async (t) => {
  const start = at(18, 0);
  const end = at(19, 0);
  const page = await open(t, [Object.assign({}, STUDY, {
    id: end, start: start, end: end, seconds: 3600,
  })]);

  const r = page.window.backfillRecord('toilet', at(18, 35), at(18, 41));

  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cut, 1, '压在学习段上，应该切一段');

  const list = saved(page).records;
  const study = list.filter((x) => x.key === 'study');
  assert.strictEqual(study.length, 2, '一段变两段');

  const total = study.reduce((s, x) => s + x.seconds, 0);
  assert.strictEqual(total, 3240, '一小时减去六分钟 = 54 分钟');

  const head = study.filter((x) => x.start === start)[0];
  const tail = study.filter((x) => x.end === end)[0];
  assert.strictEqual(head.end, at(18, 35), '前一段停在 18:35');
  assert.strictEqual(tail.start, at(18, 41), '后一段从 18:41 接上');
  assert.strictEqual(head.name, '改英卷', '切段不能把学的是哪一项弄丢');

  const toilet = list.filter((x) => x.key === 'toilet')[0];
  assert.ok(toilet, '补登那条要在列表里');
  assert.strictEqual(toilet.seconds, 360);
  assert.strictEqual(toilet.interrupt, true, '压在学习中间 = 打断');
  assert.strictEqual(toilet.manual, true, '标成补登的，跟正常点出来的区分开');
});

test('补在学习之外：只多一条，学习一段都不动', async (t) => {
  const start = at(9, 0);
  const end = at(10, 0);
  const page = await open(t, [Object.assign({}, STUDY, {
    id: end, start: start, end: end, seconds: 3600,
  })]);

  const r = page.window.backfillRecord('rest', at(20, 0), at(20, 10));

  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cut, 0);

  const list = saved(page).records;
  assert.strictEqual(list.filter((x) => x.key === 'study').length, 1, '学习段不该被切');
  const rest = list.filter((x) => x.key === 'rest')[0];
  assert.strictEqual(rest.interrupt, undefined, '没压在学习上就不算打断');
  assert.strictEqual(rest.seconds, 600);
});

test('补在段首：学习往后挪，前头不留碎片', async (t) => {
  const start = at(18, 0);
  const end = at(19, 0);
  const page = await open(t, [Object.assign({}, STUDY, {
    id: end, start: start, end: end, seconds: 3600,
  })]);

  // 17:58 开始上厕所 4 分钟 → 学习从 18:02 才算
  page.window.backfillRecord('toilet', at(17, 58), at(18, 2));

  const study = saved(page).records.filter((x) => x.key === 'study');
  assert.strictEqual(study.length, 1, '前头那 2 分钟不足最小片段，直接丢掉');
  assert.strictEqual(study[0].start, at(18, 2));
  assert.strictEqual(study[0].seconds, 3480);
});

test('同一毫秒不许出两条同 id', async (t) => {
  const start = at(18, 0);
  const end = at(19, 0);
  const page = await open(t, [Object.assign({}, STUDY, {
    id: end, start: start, end: end, seconds: 3600,
  })]);

  page.window.backfillRecord('toilet', at(18, 35), at(18, 41));

  const ids = saved(page).records.map((x) => x.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'id 必须唯一，否则同步会互相覆盖');
});

test('补在两条学习中间的空档：也算打断，但不动学习段', async (t) => {
  const page = await open(t, [
    Object.assign({}, STUDY, { id: at(18, 35), start: at(18, 25), end: at(18, 35), seconds: 600 }),
    Object.assign({}, STUDY, { id: at(18, 50), start: at(18, 43), end: at(18, 50), seconds: 420 }),
  ]);

  const r = page.window.backfillRecord('toilet', at(18, 35), at(18, 41));

  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cut, 0, '两条学习之间本来就是空档，不用切');

  const list = saved(page).records;
  const toilet = list.filter((x) => x.key === 'toilet')[0];
  assert.strictEqual(toilet.interrupt, true, '夹在两段学习中间 = 学习被打断');
});

test('时长太短：不记', async (t) => {
  const page = await open(t, []);
  const r = page.window.backfillRecord('toilet', at(18, 35), at(18, 35) + 2000);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(saved(page).records.length, 0);
});
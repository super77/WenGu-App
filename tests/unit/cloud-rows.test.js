'use strict';

/* 行映射：state 和表结构之间的往返要一个字段都不丢，
   否则同步一次就悄悄丢一次数据。 */

const test = require('node:test');
const assert = require('node:assert');

require('../../wengu.cloud.js');
const Cloud = globalThis.WGCloud;

function stateOf(over) {
  return Object.assign(
    {
      records: [],
      homework: [],
      notes: [],
      school: [],
      mistakes: [],
      knowledge: {},
      items: [],
    },
    over
  );
}

test('七类数据都映射成行，列名对得上表结构', function () {
  const rows = Cloud.rowsFromState(
    stateOf({
      records: [{ id: 1000, key: 'study', start: 900, end: 1000, seconds: 100, sess: 1 }],
      homework: [{ id: 2000, title: '口算', subject: 'math', status: 'todo', at: 2000 }],
      notes: [{ id: 3000, type: 'study', name: '背诗', at: 3000, deducts: [{ why: '错字', pts: 2 }] }],
      school: [{ id: 4000, slot: 'class', subject: '语文', what: '第七课', at: 4000 }],
      mistakes: [{ id: 5000, title: '两位数乘法', subject: 'math', at: 5000 }],
      knowledge: { 'chn-3-1-1': { level: 2, streak: 3, pass: 5, fail: 1, lastAt: 6000, log: [{ at: 6000, ok: true }] } },
      items: [{ name: '口算', cat: 'math', at: 7000, n: 3 }],
    })
  );

  assert.equal(rows.lesson_record[0].start_ms, 900);
  assert.equal(rows.lesson_record[0].end_ms, 1000);
  assert.equal(rows.homework[0].at_ms, 2000);
  assert.equal(rows.note[0].at_ms, 3000);
  assert.equal(rows.school_day[0].at_ms, 4000);
  assert.equal(rows.mistake[0].at_ms, 5000);
  assert.equal(rows.knowledge[0].point_id, 'chn-3-1-1');
  assert.equal(rows.knowledge[0].last_at_ms, 6000);
  assert.equal(rows.learning_item[0].name, '口算');
  assert.equal(rows.learning_item[0].n, 3);
});

test('记录往返不丢字段，连没建列的也算上', function () {
  const origin = {
    id: 1000,
    key: 'study',
    start: 900,
    end: 1000,
    seconds: 100,
    sess: 1,
    est: 25,
    submitted: true,
    somethingNew: '以后才加的功能',
  };

  const row = Cloud.rowsFromState(stateOf({ records: [origin] })).lesson_record[0];
  const back = Cloud.mergeIntoState(stateOf(), { lesson_record: [row] }).records[0];

  assert.equal(back.id, 1000);
  assert.equal(back.start, 900);
  assert.equal(back.end, 1000);
  assert.equal(back.seconds, 100);
  assert.equal(back.est, 25);
  assert.equal(back.submitted, true);
  assert.equal(back.somethingNew, '以后才加的功能');
});

test('fromDay 空着就存 null，不存空串', function () {
  const rows = Cloud.rowsFromState(
    stateOf({
      homework: [
        { id: 1, title: '当天作业', at: 1 },
        { id: 2, title: '补做作业', at: 2, fromDay: '2026-11-20' },
      ],
    })
  );
  assert.equal(rows.homework[0].from_day, null);
  assert.equal(rows.homework[1].from_day, '2026-11-20');

  const back = Cloud.mergeIntoState(stateOf(), { homework: rows.homework }).homework;
  assert.equal(back[0].fromDay, '');
  assert.equal(back[1].fromDay, '2026-11-20');
});

test('知识点按 point_id 存，往返保住 log 和 nextAt', function () {
  const origin = { level: 3, streak: 4, pass: 9, fail: 2, lastAt: 6000, nextAt: 9000, log: [{ at: 6000, ok: true }] };
  const row = Cloud.rowsFromState(stateOf({ knowledge: { 'math-3-2': origin } })).knowledge[0];

  assert.equal(row.point_id, 'math-3-2');

  const back = Cloud.mergeIntoState(stateOf(), { knowledge: [row] }).knowledge['math-3-2'];
  assert.equal(back.level, 3);
  assert.equal(back.streak, 4);
  assert.equal(back.pass, 9);
  assert.equal(back.lastAt, 6000);
  assert.equal(back.nextAt, 9000);
  assert.deepEqual(back.log, [{ at: 6000, ok: true }]);
});

test('软删除的行到了本地就把本地那条删掉', function () {
  const local = stateOf({
    records: [
      { id: 1, key: 'study', start: 0, end: 1, seconds: 1 },
      { id: 2, key: 'study', start: 2, end: 3, seconds: 1 },
    ],
    knowledge: { 'chn-1': { level: 1, streak: 0, pass: 0, fail: 0, lastAt: 1, log: [] } },
  });

  const merged = Cloud.mergeIntoState(local, {
    lesson_record: [{ id: 1, key: 'study', start_ms: 0, end_ms: 1, seconds: 1, deleted_at: '2026-12-26T00:00:00Z', raw: null }],
    knowledge: [{ point_id: 'chn-1', deleted_at: '2026-12-26T00:00:00Z', raw: null }],
  });

  assert.deepEqual(merged.records.map(function (r) { return r.id; }), [2]);
  assert.equal(merged.knowledge['chn-1'], undefined);
});

test('同 id 覆盖、新 id 追加，本地顺序不乱', function () {
  const local = stateOf({
    notes: [
      { id: 1, type: 'study', name: '旧的', at: 1 },
      { id: 2, type: 'study', name: '第二条', at: 2 },
    ],
  });

  const merged = Cloud.mergeIntoState(local, {
    note: [
      { id: 1, type: 'study', name: '云端改过', at_ms: 1, done: true },
      { id: 3, type: 'study', name: '别的设备加的', at_ms: 3 },
    ],
  });

  assert.deepEqual(merged.notes.map(function (n) { return n.name; }), ['云端改过', '第二条', '别的设备加的']);
  assert.equal(merged.notes[0].done, true);
});

test('主键列名：只有这两张表不叫 id', function () {
  assert.equal(Cloud.keyColumn('lesson_record'), 'id');
  assert.equal(Cloud.keyColumn('learning_item'), 'name');
  assert.equal(Cloud.keyColumn('knowledge'), 'point_id');
});
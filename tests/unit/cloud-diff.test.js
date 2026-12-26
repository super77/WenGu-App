'use strict';

/* 增量比对：只发变了的行、只删真没了的行。
   这一层算错的后果是「有的改动永远推不上去」或者「推了一堆没变的」，
   两种都很难从界面上看出来，所以单独钉住。 */

const test = require('node:test');
const assert = require('node:assert');

require('../../wengu.cloud.js');
const Cloud = globalThis.WGCloud;

function stateOf(over) {
  return Object.assign(
    { records: [], homework: [], notes: [], school: [], mistakes: [], knowledge: {}, items: [] },
    over
  );
}

function rowsOf(over) {
  return Cloud.rowsFromState(stateOf(over));
}

test('第一次（快照是空的）全部要推', function () {
  const rows = rowsOf({
    homework: [{ id: 1, title: '口算', at: 1 }, { id: 2, title: '背诵', at: 2 }],
    knowledge: { 'chn-1': { level: 1, streak: 0, pass: 0, fail: 0, lastAt: 3, log: [] } },
  });

  const ops = Cloud.diffRows(rows, {});
  assert.deepStrictEqual(ops.upserts.map((u) => u.table + '/' + u.key).sort(), [
    'homework/1',
    'homework/2',
    'knowledge/chn-1',
  ]);
  assert.deepStrictEqual(ops.deletes, []);
});

test('一点没变就什么都不发', function () {
  const rows = rowsOf({ homework: [{ id: 1, title: '口算', at: 1 }] });

  // 推成功之后会把指纹记进快照
  const snap = {};
  Cloud.diffRows(rows, snap).upserts.forEach((u) => {
    snap[u.table] = snap[u.table] || {};
    snap[u.table][u.key] = u.fp;
  });

  const again = Cloud.diffRows(Cloud.rowsFromState(stateOf({ homework: [{ id: 1, title: '口算', at: 1 }] })), snap);
  assert.deepStrictEqual(again.upserts, []);
  assert.deepStrictEqual(again.deletes, []);
});

test('改了一条就只推那一条', function () {
  const snap = { homework: { 1: Cloud.fingerprint(rowsOf({ homework: [{ id: 1, title: '口算', at: 1 }] }).homework[0]) } };

  const ops = Cloud.diffRows(
    rowsOf({ homework: [{ id: 1, title: '口算', at: 1, status: 'done' }, { id: 2, title: '背诵', at: 2 }] }),
    snap
  );

  assert.deepStrictEqual(ops.upserts.map((u) => u.key).sort(), ['1', '2'], '改过的和新的都要推');
});

test('本机删掉的靠「快照有、现在没」反推出来', function () {
  const snap = { homework: { 1: 'x', 2: 'y' } };
  const ops = Cloud.diffRows(rowsOf({ homework: [{ id: 2, title: '背诵', at: 2 }] }), snap);

  assert.deepStrictEqual(ops.deletes, [{ table: 'homework', key: '1' }]);
  assert.deepStrictEqual(ops.upserts.map((u) => u.key), ['2'], '内容一样，不用重推');
});

test('learning_item 和 knowledge 用它们自己的主键', function () {
  const rows = rowsOf({
    items: [{ name: '口算', cat: 'math', at: 1, n: 2 }],
    knowledge: { 'math-3-2': { level: 2, streak: 1, pass: 2, fail: 0, lastAt: 5, log: [] } },
  });

  const ops = Cloud.diffRows(rows, {});
  assert.deepStrictEqual(ops.upserts.map((u) => u.table + '/' + u.key).sort(), [
    'knowledge/math-3-2',
    'learning_item/口算',
  ]);

  const snap = { learning_item: { 口算: 'x' }, knowledge: { 'math-3-2': 'y' } };
  assert.deepStrictEqual(Cloud.diffRows(rowsOf({}), snap).deletes.map((d) => d.table + '/' + d.key).sort(), [
    'knowledge/math-3-2',
    'learning_item/口算',
  ]);
});

test('指纹跟着内容走：值变了指纹就变', function () {
  const a = Cloud.fingerprint({ id: 1, title: '口算' });
  const b = Cloud.fingerprint({ id: 1, title: '口算 ' });
  const c = Cloud.fingerprint({ id: 1, title: '口算' });
  assert.notStrictEqual(a, b);
  assert.strictEqual(a, c);
});
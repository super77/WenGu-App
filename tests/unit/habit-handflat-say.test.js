'use strict';

/* 「手不平」不只是手的事：手一摊开，背往往也跟着塌。
 * 所以这一项自己有一套说法（连背一起提），不再跟「抠鼻子 / 挠头」共用那一组。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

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

test('「手不平」说的是连背一起正过来的话', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const said = [];
  for (let i = 0; i < 8; i += 1) said.push(page.window.encourageFor('handFlat'));

  assert.ok(said.indexOf('两只手都放平，背挺直') >= 0, '她点名的那句要在这套话里：' + said.join(' / '));
  said.forEach(function (s) {
    assert.ok(s.indexOf('背') >= 0, '「手不平」这套话都该带一句背：' + s);
  });
});

test('连点「手不平」不会连着两次说同一句', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const said = [];
  for (let i = 0; i < 12; i += 1) said.push(page.window.encourageFor('handFlat'));
  for (let i = 1; i < said.length; i += 1) {
    assert.notStrictEqual(said[i], said[i - 1], '第 ' + (i + 1) + ' 次又说了同一句：' + said[i]);
  }
});

test('同一组的别的项照旧用组里的那套，不串味', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const own = [];
  for (let i = 0; i < 8; i += 1) own.push(page.window.encourageFor('handFlat'));

  const other = [];
  for (let i = 0; i < 8; i += 1) other.push(page.window.encourageFor('pickNose'));

  other.forEach(function (s) {
    assert.ok(own.indexOf(s) < 0, '「抠鼻子」不该说「手不平」那几句：' + s);
  });
});

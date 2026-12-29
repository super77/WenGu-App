'use strict';

/* 活动按钮分两段：「生活」（吃喝拉撒睡）和「学习准备」（预习、找作业、整理书包）。
 * 每段一行小标题 + 一排按钮，列数按本段可见的按钮数各算各的；
 * 按时段藏起来的按钮（只剩一顿饭）不会把别段的排版带歪。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

function seed(over) {
  return Object.assign(
    {
      records: [],
      running: null,
      focus: null,
      paused: null,
      notes: [],
      homework: [],
      mistakes: [],
      school: [],
      calendar: [],
      knowledge: {},
      items: [],
      sound: { on: false, vol: 0.6 },
      view: 'parent',
    },
    over || {}
  );
}

function groups(page) {
  return Array.from(page.document.querySelectorAll('#grid .act-group')).map((box) => ({
    key: box.dataset.group,
    head: box.querySelector('.act-group-head').textContent.trim(),
    hidden: box.hidden,
    cols: box.querySelector('.act-row').style.getPropertyValue('--act-cols'),
    visible: Array.from(box.querySelectorAll('.act.mini:not([hidden])')).map((b) => b.querySelector('.name').textContent.trim()),
  }));
}

test('活动分成「生活」和「学习准备」两段，各带小标题', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildGrid();
  const gs = groups(page);
  const heads = gs.map((g) => g.head);

  assert.ok(heads.indexOf('生活') >= 0, '少了「生活」这一段');
  assert.ok(heads.indexOf('学习准备') >= 0, '少了「学习准备」这一段');
  assert.ok(heads.indexOf('生活') < heads.indexOf('学习准备'), '生活排在学习准备前面');
});

test('七个日常在「生活」，预习和整理书包在「学习准备」', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildGrid();
  const gs = groups(page);
  const life = gs.filter((g) => g.key === 'life')[0].visible;
  const prep = gs.filter((g) => g.key === 'prep')[0].visible;

  ['上厕所', '休整', '刷牙', '睡觉'].forEach((n) => {
    assert.ok(life.indexOf(n) >= 0, '「' + n + '」应该在生活里，现在在：' + life.join('、'));
  });
  // 一天只出现一顿饭：这时候屏幕上那顿要在生活组
  assert.ok(life.some((n) => n.indexOf('吃') === 0), '当前时段的那顿饭要在生活组：' + life.join('、'));

  ['预习', '找作业', '整理书包'].forEach((n) => {
    assert.ok(prep.indexOf(n) >= 0, '「' + n + '」应该在学习准备里，现在在：' + prep.join('、'));
  });
});

test('「找作业」是能点的活动，点了就开始计时', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildGrid();
  const btn = page.document.querySelector('.act[data-key="seek"]');
  assert.ok(btn, '屏幕上得有「找作业」这个按钮');
  assert.strictEqual(btn.querySelector('.name').textContent.trim(), '找作业');

  btn.click();
  const s = JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
  assert.strictEqual(s.running && s.running.key, 'seek', '点一下就该开始记这趟');
});

test('两段用同一个列数，按钮宽度一致、上下对得齐', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildGrid();
  const shown = groups(page).filter((g) => !g.hidden);
  assert.ok(shown.length >= 2, '至少得有生活和学习准备两段');

  const cols = shown.map((g) => Number(g.cols));
  cols.forEach((c) => assert.strictEqual(c, cols[0], '各段列数应该一样：' + JSON.stringify(shown.map((g) => [g.head, g.cols]))));

  // 列数不能小于任何一段的按钮数，否则会掉行
  shown.forEach((g) => {
    assert.ok(cols[0] >= g.visible.length, g.head + ' 的按钮数（' + g.visible.length + '）超过了列数（' + cols[0] + '）');
  });
});

test('学习区不归到任何一段，仍然独占第一行', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.buildGrid();
  const study = page.document.getElementById('studyArea');
  assert.ok(study, '学习区不见了');
  assert.ok(!study.closest('.act-group'), '学习区不该被塞进生活或学习准备里');
});

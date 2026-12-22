'use strict';

/**
 * 从历史里补上来的作业，原来那天的日期（fromDay）要一路活到渲染：
 * 进来时经 normalizeHomework 的白名单不能丢，渲染时才有「（12/18）」。
 * 这条是线上真出过的坑：白名单漏字段 → 换设备/刷新后括号就没了。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

function seedState() {
  return {
    records: [],
    running: null,
    focus: null,
    paused: false,
    notes: [],
    homework: [
      { id: 1, at: Date.now(), title: '口算第 18 页', status: 'todo', cat: 'math', fromDay: '2026-12-18' },
      { id: 2, at: Date.now(), title: '口算', status: 'todo', cat: 'math' },
      { id: 3, at: Date.now(), title: '脏数据', status: 'todo', cat: 'math', fromDay: '不是日期' },
    ],
    mistakes: [],
    school: [],
    calendar: [],
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

async function openSeeded() {
  return loadPage({ storage: { [STORE]: JSON.stringify(seedState()) } });
}

test('normalizeHomework：fromDay 按 YYYY-MM-DD 收，脏值当没有', async (t) => {
  const page = await openSeeded();
  t.after(() => page.close());

  const list = page.window.todayHomework();
  const byId = {};
  Array.from(list).forEach((h) => { byId[h.id] = h; });

  assert.strictEqual(byId[1].fromDay, '2026-12-18', '合法日期要留下来');
  assert.strictEqual(byId[2].fromDay, '', '没写过就是空串');
  assert.strictEqual(byId[3].fromDay, '', '格式不对的一律丢掉');
});

test('renderHomework：带 fromDay 的那条渲染出括号，普通那条没有', async (t) => {
  const page = await openSeeded();
  t.after(() => page.close());

  page.window.renderHomework();

  const items = Array.from(page.document.querySelectorAll('#hwList .hw'));
  const withFrom = items.filter((el) => el.querySelector('.hw-from'));
  assert.strictEqual(withFrom.length, 1, '只有带 fromDay 的那条出括号');
  assert.strictEqual(withFrom[0].querySelector('.hw-from').textContent, '（12/18）');
  assert.match(withFrom[0].textContent, /口算第 18 页（12\/18）/);
});

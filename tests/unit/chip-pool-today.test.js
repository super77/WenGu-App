'use strict';

/* 学习卡上的任务备选区只摆今天这一批：
 *   今天的作业 + 今天起过的项目。
 * 昨天、上周五用过的名字不再占位置（那些没做完的留在「历史作业」里，
 * 想接着做去那里点），否则每天一打开就是一堆带着旧日期的 chip。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const DAY = 86400000;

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

test('昨天和上周五用过的名字，不再出现在备选区', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        items: [
          { name: '上周五的语卷', cat: 'chi', at: now - 4 * DAY, n: 1 },
          { name: '昨天没做完的数卷', cat: 'mat', at: now - 1 * DAY, n: 1 },
          { name: '今天起的口算', cat: 'mat', at: now, n: 1 },
        ],
      })),
    },
  });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.indexOf('上周五的语卷') < 0, '上周五的名字不该还在备选里：' + pool.join('、'));
  assert.ok(pool.indexOf('昨天没做完的数卷') < 0, '昨天的名字不该还在备选里：' + pool.join('、'));
  assert.ok(pool.indexOf('今天起的口算') >= 0, '今天起过的要留着：' + pool.join('、'));
});

test('今天的作业照旧排在备选区里', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        homework: [
          { id: now, title: '今天的语卷', subject: '', status: 'todo', missing: false, cat: '', at: now, updated: now },
        ],
      })),
    },
  });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.indexOf('今天的语卷') >= 0, '今天的作业得在：' + pool.join('、'));
});

test('两边都没有：退回默认那几项', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.length > 0, '一条备选都不该没有');
});

test('老名字只是不显示，项目库里还留着', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        items: [{ name: '上周五的语卷', cat: 'chi', at: now - 4 * DAY, n: 1 }],
      })),
    },
  });
  t.after(() => page.close());

  page.window.chipPool();
  page.window.saveState();
  const saved = JSON.parse(page.window.localStorage.getItem(STORE));
  assert.strictEqual(saved.items.length, 1, '项目库里的老名字不该被删掉');
});
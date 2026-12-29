'use strict';

/* 学习卡上的任务备选区只摆「今日作业」这一批：
 *   今天的作业 + 今天从「历史作业」里点到上面来的那几条。
 * 手输过的项目名、昨天用过的名字都不占位置（那些没做完的留在「历史作业」里，
 * 想接着做去那里点，点上来之后它自己就会出现在备选区），
 * 否则每天一打开就是一堆带着旧日期的 chip。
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

function hw(title, at, extra) {
  return Object.assign({
    id: at, title: title, subject: '', status: 'todo', missing: false,
    cat: '', at: at, updated: at,
  }, extra || {});
}

/** 本地时区的 YYYY-MM-DD，和页面里 dayKey 一个口径 */
function key(ts) {
  const d = new Date(ts);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

test('手输过的名字不占备选区，哪怕今天就起过', async (t) => {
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
  assert.ok(pool.indexOf('今天起的口算') < 0, '手输的项目名也不该占位置：' + pool.join('、'));
});

test('今天的作业照旧排在备选区里', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({ homework: [hw('今天的语卷', now)] })),
    },
  });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.indexOf('今天的语卷') >= 0, '今天的作业得在：' + pool.join('、'));
});

test('今天从历史里点上来的作业，也在备选区', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        homework: [
          hw('今天的语卷', now),
          hw('上周没做完的数卷', now - 5 * DAY, { usedOn: key(now) }),
        ],
      })),
    },
  });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.indexOf('上周没做完的数卷') >= 0, '今天点上来做的那条要在：' + pool.join('、'));
});

test('没点过的历史作业不占备选区', async (t) => {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        homework: [
          hw('今天的语卷', now),
          hw('上周没做完的数卷', now - 5 * DAY),
        ],
      })),
    },
  });
  t.after(() => page.close());

  const pool = page.window.chipPool();
  assert.ok(pool.indexOf('上周没做完的数卷') < 0, '老作业留在历史里，别挤进来：' + pool.join('、'));
});

test('周五留的作业：周五、周六、周日看到的是同一批', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  const fri = new Date(2026, 0, 2, 10, 0, 0).getTime();      // 2026-01-02 周五
  const sat = fri + DAY;
  const sun = fri + 2 * DAY;
  const friKey = page.window.dayKey(fri);

  [fri, sat, sun].forEach(function (ts) {
    const keys = page.window.hwTodayKeys(ts);
    assert.ok(keys.indexOf(friKey) >= 0, page.window.dayKey(ts) + ' 这天看不见周五那批作业');
  });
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

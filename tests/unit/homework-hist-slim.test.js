'use strict';

/* 历史清单：
 *   - 「回顾」「讲题」是每天自动加一条的，昨天那条没做完也别占历史（数据不删）
 *   - 同名的一条都不折：名字一样不代表是同一张卷子，「改英卷」可能是 A4、U8 好几张，
 *     折起来家长会以为那份活儿没了
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const DAY = 86400000;

function seed(homework) {
  return {
    records: [],
    running: null,
    focus: null,
    paused: false,
    notes: [],
    homework: homework,
    mistakes: [],
    school: [],
    calendar: [],
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

/* 昨天 19:00：永远和「今天」隔着一天，跨不跨周末都不影响判断 */
function yesterday(now) {
  const d = new Date(now - DAY);
  d.setHours(19, 0, 0, 0);
  return d.getTime();
}

async function open(homework) {
  return loadPage({ storage: { [STORE]: JSON.stringify(seed(homework(Date.now()))) } });
}

test('昨天的「回顾」「讲题」没做完：不占历史清单，数据也不删', async (t) => {
  let autoAt = 0;
  const page = await open((ts) => {
    autoAt = yesterday(ts);
    return [
      { id: 41, at: autoAt, title: '回顾', status: 'todo', auto: 'review' },
      { id: 42, at: autoAt, title: '讲题', status: 'doing', auto: 'talk' },
      { id: 43, at: autoAt, title: '改英卷', status: 'todo', cat: 'english' },
    ];
  });
  t.after(() => page.close());

  assert.deepStrictEqual(
    Array.from(page.window.histHomework(), (h) => h.id),
    [43],
    '两条过期的自动作业不列，普通作业照列'
  );
  assert.ok(page.window.findHomework(41), '数据还在，只是不显示');
  assert.ok(page.window.findHomework(42));
});

test('历史里同名好几条：一条都不折，按日期从近到远全列出来', async (t) => {
  const page = await open((ts) => {
    const old = yesterday(ts);
    const older = old - 3 * DAY;
    return [
      { id: 51, at: older, title: '改英卷', status: 'todo', cat: 'english' },
      { id: 52, at: old, title: '改英卷', status: 'todo', cat: 'english' },
      { id: 53, at: older, title: '改数本', status: 'todo', cat: 'math' },
    ];
  });
  t.after(() => page.close());

  assert.deepStrictEqual(
    Array.from(page.window.histHomework(), (h) => h.id),
    [52, 51, 53],
    '两条「改英卷」各占一行，近的在前'
  );
});
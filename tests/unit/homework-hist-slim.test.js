'use strict';

/* 历史清单别越堆越长：
 *   - 「回顾」「讲题」是每天自动加一条的，昨天那条没做完也别占历史（数据不删）
 *   - 同名的未完成作业只列最近一条：一天录一遍「改英卷」，会攒成好几行，
 *     看着像有十几份活没干，其实是同一条活儿拖了几天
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

test('历史里同名好几条：只列最近的那条', async (t) => {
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
    [52, 53],
    '两条「改英卷」只留最近那条，别的作业照列'
  );
  assert.ok(page.window.findHomework(51), '被折叠的那条数据还在');
});
'use strict';

/* 上完厕所没按「停止」就直接点作业：
 *   以前会变成「一边跑厕所一边学」，卡头永远停在「上厕所」；
 *   现在点作业等于结束那趟厕所 —— 先补洗手确认，确认完那趟结算掉、学习正常开始。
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
      paused: false,
      notes: [],
      homework: [],
      mistakes: [],
      school: [],
      calendar: [],
      knowledge: {},
      items: [],
      sound: {},
      view: 'parent',
    },
    over || {}
  );
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

/* 造一个「正在学回顾，点了上厕所」的状态：和真机上点完 上厕所 之后一模一样 */
function toiletState(now) {
  return {
    running: { key: 'toilet', start: now - 9 * 1000, interrupt: true },
    paused: { name: '回顾', sess: 1, est: 15, left: 14.8, endAt: now - 9 * 1000, later: false },
    focus: null,
  };
}

test('厕所没停就点同名作业：先问洗手，确认后那趟厕所结算、学习开始', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(toiletState(Date.now()))) } });
  t.after(() => page.close());

  page.window.startByName('回顾');

  const dlg = page.document.getElementById('washDialog');
  assert.ok(dlg.classList.contains('open'), '上厕所没结束就换事，得先确认洗手');

  page.window.closeWash(true);          // 洗了

  const s = saved(page);
  assert.strictEqual(s.running, null, '厕所那趟必须结算掉，不能继续挂着');
  assert.strictEqual(s.focus && s.focus.phase, 'work', '确认完就该开始学习');
  assert.strictEqual(s.focus.name, '回顾', '接着写的就是刚点的那项');

  const toilet = (s.records || []).filter(function (r) { return r.key === 'toilet'; });
  assert.strictEqual(toilet.length, 1, '厕所这 9 秒要记成一条记录');
  assert.strictEqual(toilet[0].interrupt, true, '这条还是「打断学习」');
});

test('点的是别的作业：厕所照样结算，换成新的那项', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(toiletState(Date.now()))) } });
  t.after(() => page.close());

  page.window.startByName('讲题');
  page.window.closeWash(true);

  const s = saved(page);
  assert.strictEqual(s.running, null, '厕所那趟必须结算掉');
  assert.strictEqual(s.focus && s.focus.name, '讲题', '换项就该学新的这项');
  assert.strictEqual(s.paused, null, '换项后旧的暂停项不作废就会两个名字打架');
});

test('确认洗手时点「没洗」：厕所继续留着，不会偷偷开始学习', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(toiletState(Date.now()))) } });
  t.after(() => page.close());

  page.window.startByName('回顾');
  page.window.closeWash(false);

  const s = saved(page);
  assert.strictEqual(s.running && s.running.key, 'toilet', '还没洗，厕所那趟不该被结算');
  assert.strictEqual(s.focus, null, '没确认就不能开学习');
  assert.strictEqual((s.records || []).filter(function (r) { return r.key === 'toilet'; }).length, 0);
});

test('不在厕所时点作业：不弹洗手，直接开始', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed()) } });
  t.after(() => page.close());

  page.window.startByName('回顾');
  assert.ok(!page.document.getElementById('washDialog').classList.contains('open'), '没上厕所就别弹洗手');

  const s = saved(page);
  assert.strictEqual(s.focus && s.focus.name, '回顾');
});

test('settleRunning：结算后 running 清空，并给一句「刚才那趟用了多久」', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(seed(toiletState(Date.now()))) } });
  t.after(() => page.close());

  const note = page.window.settleRunning();
  assert.strictEqual(saved(page).running, null);
  assert.ok(typeof note === 'string' && note.length > 0, '结算完要说一句，别静默切走');
  assert.strictEqual(page.window.settleRunning(), '', '没有在跑的活动就返回空串');
});

'use strict';

/* 学习日报按日期生成：以前只出「今天」这一张，前面几天想看也看不了。
 *
 * 现在弹窗顶上有一条日期杠：左右各一天、中间点开系统日历、右边一键回今天，
 * 选哪天就画哪天（未来的日子不给看）。这里守住：
 *   1. 分组只算那一天，不串日子
 *   2. 传进来的日期真的被用上了（日期框跟着变）
 *   3. 未来日期被夹回今天
 *   4. 跨月、跨年位移不会算错
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage, readAsset } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

/** 12-28 口算 30 分 + 休息 10 分；12-27 英语 20 分 */
function seed() {
  const D = (y, m, d, hh, mm) => new Date(y, m - 1, d, hh, mm, 0).getTime();
  return {
    wengu_activity_v1: JSON.stringify({
      records: [
        { id: 1, key: 'study', name: '口算', start: D(2026, 12, 28, 9, 0), end: D(2026, 12, 28, 9, 30), seconds: 1800 },
        { id: 2, key: 'break', start: D(2026, 12, 28, 9, 30), end: D(2026, 12, 28, 9, 40), seconds: 600 },
        { id: 3, key: 'study', name: '英语', start: D(2026, 12, 27, 10, 0), end: D(2026, 12, 27, 10, 20), seconds: 1200 },
      ],
      running: null, focus: null, paused: null,
      notes: [], homework: [], mistakes: [], school: [], calendar: {},
      knowledge: {}, items: [], sound: {}, view: 'kid',
    }),
  };
}

async function load(t) {
  const page = await loadPage({ storage: seed() });
  t.after(async () => {
    await new Promise((r) => setTimeout(r, 80));
    page.close();
  });
  await new Promise((r) => setTimeout(r, 40));
  return page;
}

test('分组只算指定那一天，不串日子', async (t) => {
  const page = await load(t);

  const d28 = page.window.groupDay('2026-12-28');
  assert.strictEqual(d28.total, 2400, '12-28 一共 30 分学习 + 10 分休息');
  assert.strictEqual(d28.items.length, 2, '两条记录合并成两个条目');

  const d27 = page.window.groupDay('2026-12-27');
  assert.strictEqual(d27.total, 1200, '12-27 只有英语那 20 分钟');
  assert.strictEqual(d27.items[0].label, '英语');

  const d26 = page.window.groupDay('2026-12-26');
  assert.strictEqual(d26.total, 0, '没记过的那天就是空的');
  assert.strictEqual(d26.items.length, 0);
});

test('打开日报时用传进来的日期，日期框跟着变', async (t) => {
  const page = await load(t);
  const doc = page.document;
  assert.ok(doc.getElementById('reportDate'), '弹窗里得有日期控件');

  page.window.openReport('2026-12-27');
  assert.strictEqual(doc.getElementById('reportDate').value, '2026-12-27', '选的哪天就该是哪天');

  page.window.openReport('2026-12-28');
  assert.strictEqual(doc.getElementById('reportDate').value, '2026-12-28');
});

test('未来的日期不给看，夹回今天', async (t) => {
  const page = await load(t);
  const doc = page.document;
  const today = page.window.todayKey();

  page.window.openReport('2099-01-01');
  assert.strictEqual(doc.getElementById('reportDate').value, today, '未来的日子没有记录可看，直接回今天');

  page.window.setReportDay('2099-01-01');
  assert.strictEqual(doc.getElementById('reportDate').value, today);
});

test('前后翻一天：跨月、跨年都不算错', async (t) => {
  const page = await load(t);
  assert.strictEqual(page.window.shiftDayKey('2026-12-28', -1), '2026-12-27');
  assert.strictEqual(page.window.shiftDayKey('2026-12-31', 1), '2027-01-01', '跨年');
  assert.strictEqual(page.window.shiftDayKey('2026-03-01', -1), '2026-02-28', '跨月');
  assert.strictEqual(page.window.shiftDayKey('2028-02-28', 1), '2028-02-29', '闰年二月');
});

test('画图的每一处都跟着传入的那天走，没有偷偷用今天', () => {
  const js = readAsset('wengu.report.js');
  const body = js.slice(js.indexOf('function buildReport('), js.indexOf('function openReport('));
  assert.ok(body.indexOf('todayStats()') < 0, '不能再有「取今天的统计」这种写死');
  assert.ok(body.indexOf('daySpan(todayKey())') < 0, '时间跨度也得按那天算');
  assert.ok(body.indexOf('groupDay(k)') > 0, '分组要吃传入的日期');
  assert.ok(body.indexOf('statsOfDay(k)') > 0, '小字统计也要按那天算');
  assert.ok(body.indexOf('const k = day || todayKey();') > 0, '不传日期才退回今天');

  const html = readAsset('index.html');
  ['reportPrev', 'reportNext', 'reportToday', 'reportDate'].forEach((id) => {
    assert.ok(html.indexOf('id="' + id + '"') > 0, '日期条少了 ' + id);
  });
});

test('奖励与惩罚拆成两组：标了 bad 的算惩罚，没标的算奖励', async (t) => {
  const page = await load(t);
  const split = page.window.splitRewardNotes;
  assert.strictEqual(typeof split, 'function', '日报得按 kind 拆组');

  const out = split([
    { name: 'A', kind: 'good' },
    { name: 'B', kind: 'bad' },
    { name: 'C' },                    // 老数据没有 kind
    { name: 'D', kind: 'bad' },
    null
  ]);
  assert.deepStrictEqual(out.good.map((n) => n.name).join(','), 'A,C');
  assert.deepStrictEqual(out.bad.map((n) => n.name).join(','), 'B,D');

  const empty = split([]);
  assert.strictEqual(empty.good.length + empty.bad.length, 0, '没记录时两组都空');
  const none = split(undefined);
  assert.strictEqual(none.good.length + none.bad.length, 0, '传空也不炸');
});

test('惩罚要有自己的样子，不是换个符号了事', () => {
  const js = readAsset('wengu.report.js');
  const at = js.indexOf('const drawNoteCard = function');
  assert.ok(at > 0, '找不到 drawNoteCard');
  const card = js.slice(at, at + 6000);
  assert.ok(card.indexOf('CFG.palette.punishTint') > 0, '惩罚行要垫淡红底');
  assert.ok(card.indexOf('CFG.palette.punish') > 0, '惩罚文字用惩罚色');
  assert.ok(card.indexOf('CFG.palette.reward') > 0, '奖励文字用奖励色');
  assert.ok(card.indexOf("'✗ '") > 0 && card.indexOf("'✓ '") > 0, '两种符号都要在');
  assert.ok(card.indexOf('counts') > 0, '标题旁边要报奖励/惩罚各几条');

  // 奖励排在惩罚前面：先排 good，再把 bad 接在后面
  const rowsAt = js.indexOf('const rewardRows');
  assert.ok(rowsAt > 0, '找不到排序 rewardRows');
  const rows = js.slice(rowsAt, rowsAt + 400);
  assert.ok(rows.indexOf('bad: false') < rows.indexOf('bad: true'), '奖励得排在惩罚前面');

  const cfg = readAsset('wengu.config.js');
  assert.ok(cfg.length > 0, '配置要能读到');
});
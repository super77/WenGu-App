'use strict';

/* 事后改时间最容易把时间轴弄乱：把一条记录往后拉长，就压住了后面那件事，
 * 而以前是静默重叠 —— 同一段时间算两遍，日报里两份时长都对不上。
 * 现在改完先看压住了谁，说清楚再问：切开它们，还是回去改时间。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const MIN = 60000;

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

function atMin(offsetMin) {
  const d = new Date(Date.now() + offsetMin * MIN);
  d.setSeconds(0, 0);
  return d.getTime();
}

function hm(ts) {
  const d = new Date(ts);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return p(d.getHours()) + ':' + p(d.getMinutes());
}

function rec(key, from, to, extra) {
  return Object.assign({
    id: to, key: key, start: from, end: to,
    seconds: Math.round((to - from) / 1000),
  }, extra || {});
}

function saved(page) {
  return JSON.parse(page.window.localStorage.getItem(STORE) || '{}');
}

function tick() {
  return new Promise(function (r) { setTimeout(r, 30); });
}

/* 休整在前，上厕所在后，中间隔着空 */
const A = { from: atMin(-95), to: atMin(-80) };   // 休整
const B = { from: atMin(-60), to: atMin(-50) };   // 上厕所

function baseSeed() {
  return seed({
    records: [
      rec('rest', A.from, A.to),
      rec('toilet', B.from, B.to),
    ],
  });
}

/** 打开「休整」那条，把结束时间改成 endAt，点保存 */
function editRestEnd(page, endAt) {
  page.window.openRecDialog(A.to);
  page.document.getElementById('recEnd').value = hm(endAt);
  page.document.getElementById('recSave').click();
}

test('改完压住别的记录：先弹窗说清是压住了谁', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  editRestEnd(page, atMin(-40));       // 一路拉长，压过上厕所
  await tick();

  const dlg = page.document.getElementById('askDialog');
  assert.ok(dlg.classList.contains('open'), '压住了要问一句');
  const tip = page.document.getElementById('askTip').textContent;
  assert.ok(tip.indexOf('上厕所') >= 0, '得说清压住了哪件事：' + tip);
  assert.ok(tip.indexOf(hm(B.from)) >= 0 && tip.indexOf(hm(B.to)) >= 0, '得说清占着哪一段：' + tip);
  assert.strictEqual(saved(page).records.length, 2, '还没确认，数据不能动');
});

test('点「切开它们」：改的那条拉长，被压的那条让开', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  editRestEnd(page, atMin(-40));
  await tick();
  page.document.getElementById('askYes').click();
  await tick();

  const list = saved(page).records;
  const rest = list.filter(function (r) { return r.key === 'rest'; })[0];
  assert.strictEqual(rest.end, atMin(-40), '改的这条要拉长');

  const toilet = list.filter(function (r) { return r.key === 'toilet'; });
  assert.strictEqual(toilet.length, 0, '整条被压住的就没了，不留几秒的渣');

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'));
  assert.ok(!page.document.getElementById('recDialog').classList.contains('open'), '改完要收起编辑框');
});

test('点「我改改时间」：一条都不动，编辑框还开着', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  editRestEnd(page, atMin(-40));
  await tick();
  page.document.getElementById('askNo').click();
  await tick();

  const list = saved(page).records;
  assert.strictEqual(list.filter(function (r) { return r.key === 'rest'; })[0].end, A.to, '不能先改掉');
  assert.strictEqual(list.filter(function (r) { return r.key === 'toilet'; }).length, 1, '别人的也别动');
  assert.ok(!page.document.getElementById('recDialog').classList.contains('open') === false,
    '编辑框留着，让她接着改');
});

test('压住一截：被切的那条只留没被压的部分', async (t) => {
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [
          rec('rest', A.to, atMin(-50)),            // 休整 这一条要改
          rec('toilet', atMin(-70), atMin(-30)),    // 上厕所比较长，只被压住前一半
        ],
      })),
    },
  });
  t.after(() => page.close());

  page.window.openRecDialog(atMin(-50));
  page.document.getElementById('recEnd').value = hm(atMin(-60));
  page.document.getElementById('recSave').click();
  await tick();
  page.document.getElementById('askYes').click();
  await tick();

  const toilet = saved(page).records.filter(function (r) { return r.key === 'toilet'; })[0];
  assert.strictEqual(toilet.start, atMin(-60), '重叠的 -70 到 -60 被切掉');
  assert.strictEqual(toilet.end, atMin(-30), '后半截原样留下');
});

test('没压住谁：不弹窗，直接改', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  editRestEnd(page, atMin(-85));       // 只缩短自己，碰不到上厕所
  await tick();

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'), '没冲突就别拦着');
  assert.strictEqual(saved(page).records.filter(function (r) { return r.key === 'rest'; })[0].end, atMin(-85));
});

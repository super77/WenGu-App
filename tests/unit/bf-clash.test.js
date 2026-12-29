'use strict';

/* 补登最怕「时间撞上了还不吭声」：同一段时间既记着休整又补了一条上厕所，
 * 时长会重复算，时间轴看着也乱。
 * 现在撞上就先问一句：说清是哪条占着哪一段，点了「按补登的记」才把旧的切开，
 * 点「我改一下时间」就什么都不动，表单还留着让她改。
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

/** 相对此刻的某个整分钟（往前为负）；补登不能补到未来，所以一律用过去的时间 */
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

/** 填好补登表单，点「记上」 */
function backfill(page, startHM, mins) {
  page.document.getElementById('bfOpen').click();
  page.document.getElementById('bfStart').value = startHM;
  page.document.getElementById('bfMin').value = String(mins);
  page.document.getElementById('bfSave').click();
}

/** 等一个定时器周期，让 async 的 saveBackfill 走到弹窗或落库 */
function tick() {
  return new Promise(function (r) { setTimeout(r, 30); });
}

/* 一段固定的过去时间：早饭 → 休整，中间留着空 */
const T = {
  toiletFrom: atMin(-180), toiletTo: atMin(-170),
  restFrom: atMin(-95), restTo: atMin(-80),
  clashFrom: atMin(-100),   // 补登落在这，压住休整的前 15 分钟
  freeFrom: atMin(-40),     // 这段没人占
};

function baseSeed() {
  return seed({
    records: [
      rec('toilet', T.toiletFrom, T.toiletTo),
      rec('rest', T.restFrom, T.restTo),
    ],
  });
}

test('时间撞上已有记录：先弹窗说清楚是谁占着', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  backfill(page, hm(T.clashFrom), 10);
  await tick();

  const dlg = page.document.getElementById('askDialog');
  assert.ok(dlg.classList.contains('open'), '撞上了要问一句');
  const tip = page.document.getElementById('askTip').textContent;
  assert.ok(tip.indexOf('休整') >= 0, '得说清是哪件事：' + tip);
  assert.ok(tip.indexOf(hm(T.restFrom)) >= 0 && tip.indexOf(hm(T.restTo)) >= 0,
    '得说清占了哪一段：' + tip);
  assert.strictEqual(saved(page).records.length, 2, '还没点确认，不能先落库');
});

test('点「按补登的记」：旧的被切开，新的补上', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  backfill(page, hm(T.clashFrom), 10);
  await tick();
  page.document.getElementById('askYes').click();
  await tick();

  const list = saved(page).records;
  assert.strictEqual(list.length, 3, '新的一条 + 被切剩的一段');

  const mine = list.filter(function (r) { return r.manual; })[0];
  assert.ok(mine, '补登的那条要落下来');
  assert.strictEqual(mine.key, 'toilet');

  const rest = list.filter(function (r) { return r.key === 'rest'; });
  assert.strictEqual(rest.length, 1);
  assert.strictEqual(rest[0].start, T.clashFrom + 10 * MIN, '重叠的那截被切掉');
  assert.strictEqual(rest[0].end, T.restTo);

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'), '点完要收起');
});

test('点「我改一下时间」：一条都不动，表单还开着', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  backfill(page, hm(T.clashFrom), 10);
  await tick();
  page.document.getElementById('askNo').click();
  await tick();

  const list = saved(page).records;
  assert.strictEqual(list.length, 2, '取消就不要动数据');
  assert.strictEqual(list.filter(function (r) { return r.key === 'rest'; })[0].start, T.restFrom);
  assert.ok(!page.document.getElementById('bfForm').hidden, '表单留着，让她改时间');
});

test('没撞上：不弹窗，直接记上', async (t) => {
  const page = await loadPage({ storage: { [STORE]: JSON.stringify(baseSeed()) } });
  t.after(() => page.close());

  backfill(page, hm(T.freeFrom), 10);
  await tick();

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'), '没冲突就别拦着');
  assert.strictEqual(saved(page).records.length, 3);
});

test('压在学习段上：照旧直接切开学习段，不弹窗', async (t) => {
  const s = atMin(-90);
  const e = atMin(-30);
  const bs = atMin(-80);
  const be = atMin(-70);

  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seed({
        records: [
          rec('toilet', atMin(-120), atMin(-110)),
          rec('study', s, e, { name: '数卷', sess: 1 }),
        ],
      })),
    },
  });
  t.after(() => page.close());

  backfill(page, hm(bs), 10);
  await tick();

  assert.ok(!page.document.getElementById('askDialog').classList.contains('open'), '学习段不该拦着补登');

  const list = saved(page).records;
  const study = list.filter(function (r) { return r.key === 'study'; });
  assert.strictEqual(study.length, 2, '学习段被切成前后两截');
  assert.ok(study.some(function (r) { return r.start === s && r.end === bs; }), '前半截');
  assert.ok(study.some(function (r) { return r.start === be && r.end === e; }), '后半截');
});

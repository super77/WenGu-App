'use strict';

/**
 * 学习卡里的「历史未完成作业」三件事：
 *   - histHomework：只挑不是今天、状态还没 done 的，按日期从近到远
 *   - renderHistHw：开关开着才渲染，一行一项，名字 + 一个日期小圆点
 *   - promoteHomework：点一下就把这条作业的日期改成现在，于是它变成今天的作业
 *
 * 开关走真实交互（点学习卡头的 #studyHist、点清单行），不直接改内部变量。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const HIST = 'wengu_hw_hist_v1';
const DAY = 86400000;

/** 相对今天造历史：今天一条没开始、昨天一条没做完、前天一条做到一半、三天前一条做完 */
function buildHomework(now) {
  const d = new Date(now);
  const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 19, 0, 0).getTime();
  return [
    { id: 1, at: now - 60 * 60000, title: '口算第 18 页', status: 'todo', cat: 'math' },
    { id: 2, at: base - DAY, title: '数学练习册 P32 应用题', status: 'todo', cat: 'math' },
    { id: 3, at: base - 2 * DAY, title: '语文生字抄写第 9 课', status: 'doing', cat: 'chinese' },
    { id: 4, at: base - 3 * DAY, title: '英语 Unit5 单词默写', status: 'done', cat: 'english' },
  ];
}

function seedState(now, homework) {
  return {
    records: [],
    running: null,
    focus: null,
    paused: false,
    notes: [],
    homework: homework || buildHomework(now),
    mistakes: [],
    school: [],
    calendar: [],
    knowledge: {},
    items: [],
    sound: {},
    view: 'home',
  };
}

async function openSeeded(histOn, homework) {
  const now = Date.now();
  const page = await loadPage({
    storage: {
      [STORE]: JSON.stringify(seedState(now, homework)),
      [HIST]: histOn ? '1' : '0',
    },
  });
  return { page, now };
}

test('histHomework：只收不是今天、还没做完的，按日期倒序', async (t) => {
  const { page } = await openSeeded(true);
  t.after(() => page.close());

  const items = page.window.histHomework();

  assert.deepStrictEqual(
    Array.from(items, (h) => h.id),
    [2, 3],
    '今天那条不算历史；昨天没做完的排在前面；做完的英语不出现'
  );
});

test('renderHistHw：开关关着不渲染，点开卡头才排清单并带日期圆点', async (t) => {
  const { page } = await openSeeded(false);
  t.after(() => page.close());

  const box = page.document.getElementById('histHw');
  assert.strictEqual(box.hidden, true, '默认只看今天，容器藏着');
  assert.strictEqual(box.innerHTML, '', '关着也不留残影');

  page.document.getElementById('studyHist').click();

  assert.strictEqual(box.hidden, false, '点一下卡头就摊开');
  const rows = Array.from(box.querySelectorAll('.hist-hw-item'));
  assert.deepStrictEqual(Array.from(rows, (el) => el.dataset.histHw), ['2', '3']);

  rows.forEach((el) => {
    assert.ok(el.querySelector('.hist-hw-name').textContent.trim(), '每行都有作业名');
    assert.ok(el.querySelector('.hist-hw-dot'), '每行都有日期圆点');
    assert.match(el.querySelector('.hist-hw-day').textContent, /^\d{1,2}\/\d{1,2}$/, '日期只写数字');
  });
  assert.notStrictEqual(
    rows[0].querySelector('.hist-hw-day').textContent,
    rows[1].querySelector('.hist-hw-day').textContent,
    '不同日期要显示各自的日期'
  );
});

test('renderHistHw：没有未完成的历史作业时给一句空提示', async (t) => {
  const onlyDone = [
    { id: 2, at: Date.now() - DAY, title: '数学练习册 P32 应用题', status: 'done', cat: 'math' },
  ];
  const { page } = await openSeeded(true, onlyDone);
  t.after(() => page.close());

  const box = page.document.getElementById('histHw');
  assert.strictEqual(box.querySelectorAll('.hist-hw-item').length, 0, '做完的不出现');
  assert.ok(box.querySelector('.hist-hw-empty'), '空清单要有兜底文案');
});

test('promoteHomework：点一下就把这条历史作业变成今天的作业', async (t) => {
  const { page } = await openSeeded(true);
  t.after(() => page.close());

  assert.deepStrictEqual(Array.from(page.window.histHomework(), (h) => h.id), [2, 3]);

  page.document.querySelector('[data-hist-hw="3"]').click();

  assert.deepStrictEqual(
    Array.from(page.window.histHomework(), (h) => h.id),
    [2],
    '搬走的那条不再留在历史清单里'
  );
  assert.ok(
    Array.from(page.window.todayHomework(), (h) => h.id).indexOf(3) >= 0,
    '它现在出现在今天的作业里'
  );

  const hwList = page.document.getElementById('hwList');
  assert.match(hwList.textContent, /语文生字抄写第 9 课/, '在校页的今日作业也能看到它');
  const fromTag = hwList.querySelector('.hw-from');
  assert.ok(fromTag, '补上来的作业要带一个原来那天的标记');
  assert.match(fromTag.textContent, /^（\d{1,2}\/\d{1,2}）$/, '标记是括号包着的数字日期');
  assert.strictEqual(
    page.document.querySelectorAll('#histHw .hist-hw-item').length,
    1,
    '清单当场就少一行，不用刷新'
  );
});

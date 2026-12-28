'use strict';

/**
 * 学习卡里的「历史未完成作业」三件事：
 *   - histHomework：只挑不是今天、状态还没 done 的，按日期从近到远
 *   - renderHistHw：开关开着才渲染，一行一项，名字 + 一个日期小圆点
 *   - promoteHomework：点一下把它拿到今天的清单里（状态变在做），历史清单里还留着
 *
 * 开关走真实交互（点学习卡头的 #studyHist、点清单行），不直接改内部变量。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';
const HIST = 'wengu_hw_hist_v1';
const DAY = 86400000;

function pad(n) { return n < 10 ? '0' + n : String(n); }

/* 跟 wengu.app.js 里的 dayKey 同一套：本地日期，YYYY-MM-DD */
function dayKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

/* 跟 hwTodayKeys 同一套规则：周末从周五一路算到今天（周五作业周末能编辑）。
   这里复制一份是为了能在造数据时就避开那些天；第一个用例会核对它和 app 里的一致。 */
function todayKeysOf(ts) {
  const d = new Date(ts);
  const keys = [dayKeyOf(ts)];
  const wd = d.getDay();
  if (wd === 0 || wd === 6) {
    const back = wd === 0 ? 2 : 1;
    for (let i = 1; i <= back; i += 1) {
      const t = new Date(ts);
      t.setDate(t.getDate() - i);
      const k = dayKeyOf(t.getTime());
      if (keys.indexOf(k) < 0) keys.push(k);
    }
  }
  return keys;
}

/**
 * 造历史：今天一条没开始、再往前三条。
 *
 * 「往前几天」不能写死 1/2/3 天 —— 周六的昨天是周五，而周五作业在周末
 * 也算今天的，写死的话一到周末这条用例就翻车。所以往回数的时候
 * 跳过所有被算作今天的日子，断言里的顺序才有意义。
 */
function buildHomework(now) {
  const base = new Date(now);
  base.setHours(19, 0, 0, 0);

  const skip = todayKeysOf(now);
  const back = [];
  for (let i = 1; back.length < 3; i += 1) {
    const t = base.getTime() - i * DAY;
    if (skip.indexOf(dayKeyOf(t)) < 0) back.push(t);
  }

  return [
    { id: 1, at: now, title: '口算第 18 页', status: 'todo', cat: 'math' },
    { id: 2, at: back[0], title: '数学练习册 P32 应用题', status: 'todo', cat: 'math' },
    { id: 3, at: back[1], title: '语文生字抄写第 9 课', status: 'doing', cat: 'chinese' },
    { id: 4, at: back[2], title: '英语 Unit5 单词默写', status: 'done', cat: 'english' },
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
  const { page, now } = await openSeeded(true);
  t.after(() => page.close());

  // 造数据时复制的规则得和 app 里的一致，不然周末的假数据还是错的
  assert.deepStrictEqual(
    todayKeysOf(now).sort(),
    Array.from(page.window.hwTodayKeys()).sort(),
    '用例里的「今天」要和 hwTodayKeys 判出来的一样'
  );

  const items = page.window.histHomework();

  assert.deepStrictEqual(
    Array.from(items, (h) => h.id),
    [2, 3],
    '今天那条不算历史；越近的排在前面；做完的英语不出现'
  );
});

test('renderHistHw：折叠头关着不渲染，点开才排清单并带日期圆点', async (t) => {
  const { page } = await openSeeded(false);
  t.after(() => page.close());

  const box = page.document.getElementById('histHw');
  assert.strictEqual(box.hidden, true, '默认收起，容器藏着');
  assert.strictEqual(box.innerHTML, '', '关着也不留残影');

  const fold = page.document.getElementById('histHwFold');
  assert.ok(fold, '学习卡里有一行「历史作业」折叠头');
  assert.strictEqual(fold.getAttribute('aria-expanded'), 'false', '收起时箭头朝下');
  assert.strictEqual(fold.querySelector('.hist-hw-fold-num').textContent, '2', '头上一开始就写着有几条');

  fold.click();

  assert.strictEqual(box.hidden, false, '点一下折叠头就摊开');
  assert.strictEqual(fold.getAttribute('aria-expanded'), 'true', '展开时状态跟着变');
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

test('promoteHomework：点一下拿到今天的清单里，变成在做，历史里还留着', async (t) => {
  const { page } = await openSeeded(true);
  t.after(() => page.close());

  assert.deepStrictEqual(Array.from(page.window.histHomework(), (h) => h.id), [2, 3]);

  page.document.querySelector('[data-hist-hw="2"]').click();   // id 2 是「数学练习册 P32 应用题」，本来没开始

  assert.deepStrictEqual(
    Array.from(page.window.histHomework(), (h) => h.id),
    [2, 3],
    '历史清单一行都不少，原日期还在那儿'
  );

  const todayIds = Array.from(page.window.todayHomework(), (h) => h.id);
  assert.ok(todayIds.indexOf(2) >= 0, '它同时出现在今天的作业里');
  assert.strictEqual(todayIds[0], 2, '老作业排在上面，先做它');

  const hwList = page.document.getElementById('hwList');
  const row = hwList.querySelector('.hw[data-hw="2"]');
  assert.ok(row, '上面的清单能看到这条');
  assert.strictEqual(row.querySelector('.hw-status').textContent, '在做', '点一下就当成在做');
  assert.ok(row.querySelector('.hw-flag'), '标题后面标着它是哪天的');
  // 标记有两种写法：平时是「12/27」这种数字日期，落在周五～周日一律写「周五」
  // （那几天留的作业周末还能编辑，算同一批），所以按周几跑都会命中其中一个
  assert.match(
    row.querySelector('.hw-flag').textContent,
    /^（(\d{1,2}\/\d{1,2}|周[一二三四五六日])）$/,
    '标记是括号包着的日期'
  );

  assert.strictEqual(
    page.document.querySelectorAll('#histHw .hist-hw-item').length,
    2,
    '下面还是两行，没被抽走'
  );
});

test('ensureHomework：今天在做的老作业不会被再记成一条新作业', async (t) => {
  const { page } = await openSeeded(true);
  t.after(() => page.close());

  page.document.querySelector('[data-hist-hw="2"]').click();   // 拿到今天的清单里
  const rowsBefore = page.document.querySelectorAll('#hwList .hw').length;

  const added = page.window.ensureHomework('数学练习册 P32 应用题');

  assert.strictEqual(added, null, '同名的今天在用，就不新建');
  assert.strictEqual(page.document.querySelectorAll('#hwList .hw').length, rowsBefore, '清单上没有多出一行');
});

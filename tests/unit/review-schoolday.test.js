'use strict';

/* 默认那条「回顾」作业只在上学日出现：
 *   周六周日不加
 *   法定假日、手动放假不加（跟学习日历同一套判据）
 *   串休、手动补课要加（那天确实是上学日）
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

function at(y, m, d) {
  return new Date(y, m - 1, d, 9, 0, 0).getTime();
}

function reviewsOn(page) {
  page.window.saveState();          // 加进去的那条要落盘才读得到
  const st = JSON.parse(page.window.localStorage.getItem('wengu_activity_v1') || '{}');
  return (st.homework || []).filter((h) => h.auto === 'review');
}

test('周六不加「回顾」', async (t) => {
  const page = await loadPage({ cloud: null });
  t.after(() => page.close());

  // 2026-12-26 是周六
  const added = page.window.ensureReviewHomework(at(2026, 12, 26));
  assert.strictEqual(added, false);
  assert.strictEqual(reviewsOn(page).length, 0);
});

test('周五照常加「回顾」', async (t) => {
  const page = await loadPage({ cloud: null });
  t.after(() => page.close());

  // 2026-12-25 是周五
  const added = page.window.ensureReviewHomework(at(2026, 12, 25));
  assert.strictEqual(added, true);
  assert.strictEqual(reviewsOn(page).length, 1);
});

test('寒假里的周一也不加', async (t) => {
  const page = await loadPage({ cloud: null });
  t.after(() => page.close());

  // 2027-02-01 是周一，但在寒假里
  const added = page.window.ensureReviewHomework(at(2027, 2, 1));
  assert.strictEqual(added, false);
  assert.strictEqual(reviewsOn(page).length, 0);
});
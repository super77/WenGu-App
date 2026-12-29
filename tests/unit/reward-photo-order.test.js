'use strict';

/* 「奖励与犯错」那一行：看完「奖励 / 犯错」就顺手贴张照片，
 * 所以照片条紧跟在那个切换标签后面，处理办法那行话摆在照片底下。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const STORE = 'wengu_activity_v1';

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

function note(extra) {
  return Object.assign({
    id: 1, type: 'reward', name: '玩半小时', kind: 'good',
    at: Date.now(), memo: '', fix: '', photos: [],
  }, extra || {});
}

async function render(t) {
  const page = await loadPage({
    storage: { [STORE]: JSON.stringify(seed({ notes: [note()] })) },
  });
  t.after(() => page.close());
  page.window.renderNoteList('reward');
  return page.document.getElementById('rewardList').innerHTML;
}

test('照片条跟在「奖励 / 犯错」后面，处理办法摆在它底下', async (t) => {
  const html = await render(t);

  const toggle = html.indexOf('data-kind');
  const photo = html.indexOf('note-photo-strip');
  const fix = html.indexOf('note-fix');

  assert.ok(toggle >= 0, '得有「奖励 / 犯错」那个切换');
  assert.ok(photo >= 0, '得有照片条');
  assert.ok(fix >= 0, '得有处理办法');
  assert.ok(toggle < photo, '照片在切换标签后面');
  assert.ok(photo < fix, '处理办法在照片底下');
});

test('没照片时也留着「＋ 照片」，位置照旧在切换标签后面', async (t) => {
  const html = await render(t);

  const add = html.indexOf('data-photo-add');
  assert.ok(add >= 0, '还没贴图时要有「＋ 照片」');
  assert.ok(html.indexOf('data-kind') < add, '「＋ 照片」也在切换标签后面');
  assert.ok(add < html.indexOf('note-fix'), '「＋ 照片」在处理办法之前');
});
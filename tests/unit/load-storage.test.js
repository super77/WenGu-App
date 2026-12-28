'use strict';

/**
 * 读存档：浏览器里已经有一份数据时，页面初始化必须把它读回来。
 *
 * 这条守的是一个真实踩过的坑：normalizeRecord → normalizePhotos 用到 PHOTO_MAX，
 * 而这个常量一度声明在 `let state = loadState()` 之后 —— loadState 里的 TDZ 报错被
 * try/catch 吞掉，整份本地数据被当成「坏数据」丢掉，页面显示 0 段记录。
 * 所以这里不看 loadState()（它事后调用是好的），只看页面启动之后 state 有没有数据。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const now = Date.now();

function rec(startOffsetSec, durSec, key) {
  const start = now - startOffsetSec * 1000;
  return {
    id: start,
    key: key || 'study',
    start: start,
    end: start + durSec * 1000,
    seconds: durSec,
    name: '抄六单元作文',
  };
}

test('存档里有记录时，页面启动后能读回来', async (t) => {
  const page = await loadPage({
    storage: {
      wengu_activity_v1: JSON.stringify({
        records: [rec(1800, 600), rec(600, 300)],
        view: 'parent',
        homework: [],
      }),
    },
  });
  t.after(() => page.close());

  assert.equal(page.errors.length, 0, '页面不该报错：' + page.errors.join(' / '));
  assert.equal(page.window.todayRecords().length, 2, '两条今天的学习记录都该还在');
});

test('带照片的记录也能读回来（PHOTO_MAX 不能踩 TDZ）', async (t) => {
  const withPhoto = rec(2400, 300);
  withPhoto.photos = [{ path: 'fam/a.jpg', w: 100, h: 80, at: now }];

  const page = await loadPage({
    storage: {
      wengu_activity_v1: JSON.stringify({ records: [withPhoto], view: 'parent' }),
    },
  });
  t.after(() => page.close());

  assert.equal(page.window.todayRecords().length, 1, '带照片的记录不该被丢掉');
  const one = page.window.todayRecords()[0];
  assert.equal(one.photos.length, 1);
  assert.equal(one.photos[0].path, 'fam/a.jpg');
});
'use strict';

/* 记录的「奖励与犯错」要真的进库：
 *   habits / habit_fix / photos 三个新列往返一次，一个都不能丢；
 *   老行只有 raw.habits 的，拉回来也得能看见。
 */

const test = require('node:test');
const assert = require('node:assert');

require('../../wengu.cloud.js');
const Cloud = globalThis.WGCloud;

function stateOf(over) {
  return Object.assign(
    { records: [], homework: [], notes: [], school: [], mistakes: [], knowledge: {}, items: [] },
    over
  );
}

test('习惯、处理办法、照片都落成列，往返不丢', function () {
  const origin = {
    id: 1000,
    key: 'study',
    start: 900,
    end: 1000,
    seconds: 100,
    habits: { feet: 3, handGood: 1 },
    habitFix: { feet: '脚放平再去拿本子' },
    photos: [{ path: 'fam/1000/a.jpg', w: 1280, h: 960, at: 1000 }],
  };

  const row = Cloud.rowsFromState(stateOf({ records: [origin] })).lesson_record[0];
  assert.deepEqual(row.habits, { feet: 3, handGood: 1 });
  assert.deepEqual(row.habit_fix, { feet: '脚放平再去拿本子' });
  assert.deepEqual(row.photos, [{ path: 'fam/1000/a.jpg', w: 1280, h: 960, at: 1000 }]);

  const back = Cloud.mergeIntoState(stateOf(), { lesson_record: [row] }).records[0];
  assert.deepEqual(back.habits, { feet: 3, handGood: 1 });
  assert.deepEqual(back.habitFix, { feet: '脚放平再去拿本子' });
  assert.deepEqual(back.photos, [{ path: 'fam/1000/a.jpg', w: 1280, h: 960, at: 1000 }]);
});

test('没点习惯的记录：列是空对象/空数组，不塞 null', function () {
  const row = Cloud.rowsFromState(
    stateOf({ records: [{ id: 1, key: 'break', start: 0, end: 1, seconds: 1 }] })
  ).lesson_record[0];

  assert.deepEqual(row.habits, {});
  assert.deepEqual(row.habit_fix, {});
  assert.deepEqual(row.photos, []);
});

test('老行只有 raw.habits：列还空着也能读回来', function () {
  const merged = Cloud.mergeIntoState(stateOf(), {
    lesson_record: [
      {
        id: 5,
        key: 'study',
        start_ms: 0,
        end_ms: 1,
        seconds: 1,
        habits: {},
        habit_fix: {},
        photos: [],
        raw: { id: 5, key: 'study', start: 0, end: 1, seconds: 1, habits: { posture: 2 } },
      },
    ],
  });

  assert.deepEqual(merged.records[0].habits, { posture: 2 }, 'raw 里的老习惯不能丢');
});
test('奖励与犯错条目：处理办法和照片也往返', function () {
  const origin = {
    id: 3000, type: 'reward', name: '字迹差', at: 3000, kind: 'bad',
    fix: '重写一遍',
    photos: [{ path: 'fam/3000/b.jpg', w: 1280, h: 960, at: 3000 }],
  };

  const row = Cloud.rowsFromState(stateOf({ notes: [origin] })).note[0];
  assert.equal(row.fix, '重写一遍');
  assert.equal(row.photos.length, 1);

  const back = Cloud.mergeIntoState(stateOf(), { note: [row] }).notes[0];
  assert.equal(back.fix, '重写一遍');
  assert.equal(back.kind, 'bad');
  assert.deepEqual(back.photos, [{ path: 'fam/3000/b.jpg', w: 1280, h: 960, at: 3000 }]);
});

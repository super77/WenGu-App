'use strict';

/* 首次登录那一刻的「整批推上去」：本机一条记录都没有云端快照，
 * cloudSnap 是空对象。曾经这里写成 cloudSnap[table][key] = fp，
 * 直接抛 Cannot set properties of undefined，63 条一条都推不出去，
 * 而界面只显示一句「没成功」。这条用例就是钉住那个坑。
 */

const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('../helpers/page');

const CONFIGURED = { url: 'https://example.supabase.co', key: 'sb_publishable_test' };
const FAMILY = '11111111-1111-4111-8111-111111111111';
const REC_ID = 1797668492799;

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    headers: { get() { return 'application/json'; } },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

/** 只认三件事：换票、查家庭、写表；其余一律当成功 */
function makeFetch(calls) {
  return function (url, init) {
    const u = String(url);
    calls.push({ url: u, method: (init && init.method) || 'GET', body: init && init.body });

    if (u.indexOf('/auth/v1/token') >= 0) {
      return Promise.resolve(jsonResponse({
        access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600,
        user: { id: 'user-1', email: 'kid@example.com' },
      }));
    }
    if (u.indexOf('/family_member') >= 0) {
      return Promise.resolve(jsonResponse([{ family_id: FAMILY }]));
    }
    return Promise.resolve(jsonResponse([]));
  };
}

test('首次推送：快照是空的也能把整批写上去，快照跟着建起来', async (t) => {
  const calls = [];
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: makeFetch(calls),
    storage: {
      wengu_cloud_session_v1: JSON.stringify({
        access_token: 'token-1', refresh_token: 'refresh-1',
        expires_at: Date.now() + 3600 * 1000, email: 'kid@example.com',
      }),
      wengu_cloud_family_v1: JSON.stringify(FAMILY),
      wengu_activity_v1: JSON.stringify({
        records: [{
          id: REC_ID, key: 'study', start: 1797666100967, end: REC_ID,
          seconds: 2392, name: 'U8 混合运算', sess: 1, part: 1,
        }],
      }),
    },
  });
  t.after(() => page.close());

  const ok = await page.window.cloudFlush();
  assert.strictEqual(ok, true, '首次推送必须成功，不能静默失败');

  const snap = JSON.parse(page.window.localStorage.getItem('wengu_cloud_snap_v1') || '{}');
  assert.ok(snap.lesson_record, '快照里要建出这张表');
  assert.ok(snap.lesson_record[String(REC_ID)], '这一行的指纹要记下来，否则下一轮会重复推');

  const wrote = calls.filter((c) => c.method === 'POST' && c.url.indexOf('/lesson_record') >= 0);
  assert.strictEqual(wrote.length, 1, '确实发出了一次 upsert');
});

test('推完再推：内容没变就一条都不发', async (t) => {
  const calls = [];
  const page = await loadPage({
    cloud: CONFIGURED,
    fetch: makeFetch(calls),
    storage: {
      wengu_cloud_session_v1: JSON.stringify({
        access_token: 'token-1', refresh_token: 'refresh-1',
        expires_at: Date.now() + 3600 * 1000, email: 'kid@example.com',
      }),
      wengu_cloud_family_v1: JSON.stringify(FAMILY),
      wengu_activity_v1: JSON.stringify({
        records: [{
          id: REC_ID, key: 'study', start: 1797666100967, end: REC_ID,
          seconds: 2392, name: 'U8 混合运算', sess: 1, part: 1,
        }],
      }),
    },
  });
  t.after(() => page.close());

  await page.window.cloudFlush();
  const before = calls.filter((c) => c.method === 'POST').length;

  await page.window.cloudFlush();
  const after = calls.filter((c) => c.method === 'POST').length;

  assert.strictEqual(after, before, '第二轮不该重复推同样的行');
});
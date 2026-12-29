/* 温故 WenGu · 多端同步
 * 直连 Supabase、状态与日历同步、登录闸门、离线外壳、上传下载。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 云端（直连 Supabase） =====================
 * 不再经过 Python 后台：页面直接对 Supabase 的 REST / Auth 发请求，
 * 安全全靠库里的 RLS，而 RLS 认的是 auth.uid()。
 *
 * 所以「页面一打开就登录」不是多一道门槛，是前提：
 * 孩子模式如果没 session，写上去的行不带 auth.uid()，RLS 会一路拒绝。
 * 家长在这台设备登录一次，孩子模式复用的是同一个会话 —— 孩子碰不到登录框。
 */

const CLOUD_SNAP_KEY = 'wengu_cloud_snap_v1';

const cloud = WGCloud.createCloud({
  url: (CFG.cloud && CFG.cloud.url) || '',
  key: (CFG.cloud && CFG.cloud.key) || '',
});

let cloudSnap = {};          // 表 -> { 主键: 行指纹 }，用来算「哪几行变了」
let cloudPushTimer = null;
let cloudLastAt = 0;         // 最近一次推成功的时刻，管理页要显示
let cloudErr = '';
let cloudBusy = false;
let cloudLock = Promise.resolve();   // 云端请求串行队列

/* ===================== 云同步的开/关 =====================
 * 只有一条规则：配了云项目、而且这台设备有会话，就同步。
 * 以前有过「只在这台电脑上用」的勾和「本地起服务默认当测试环境」的推断，
 * 都要靠人记得去勾 / 去加 ?cloud=1 才能连云，换账号测反而被挡住，已去掉。
 * 想彻底不上云，就在登录门那一步不登录；本机数据照样存在 localStorage 里。
 */
function cloudReady() {
  return cloud.enabled && cloud.hasSession();
}

function snapLoad() {
  try {
    const raw = localStorage.getItem(CLOUD_SNAP_KEY);
    const data = raw ? JSON.parse(raw) : null;
    cloudSnap = data && typeof data === 'object' ? data : {};
  } catch (e) {
    cloudSnap = {};
  }
}

function snapSave() {
  try {
    localStorage.setItem(CLOUD_SNAP_KEY, JSON.stringify(cloudSnap));
  } catch (e) { /* 存不下就退化成下次全量推，不影响正确性 */ }
}

/* 行指纹由 cloud 模块统一算，这里只负责把当前状态交给它比对 */
function cloudOps() {
  return WGCloud.diffRows(WGCloud.rowsFromState(state), cloudSnap);
}

/* ---------- 当前状态（正在学什么 / 在休息 / 暂停）----------
 * 它不属于任何一张行表：整个家庭同一时刻只有一份「现在在干什么」，
 * 所以单独走 app_state，跟行表一样「本机推、云端回」。 */
const CLOUD_STATUS_KEY = 'wengu_cloud_status_v1';
let cloudStatusFp = '';

function statusPieces(s) {
  return {
    running: s.running || null,
    focus: s.focus || null,
    paused: s.paused || null
  };
}

function statusLoad() {
  try { cloudStatusFp = localStorage.getItem(CLOUD_STATUS_KEY) || ''; } catch (e) { cloudStatusFp = ''; }
}

function statusSave() {
  try { localStorage.setItem(CLOUD_STATUS_KEY, cloudStatusFp || ''); } catch (e) {}
}

/** 这份状态「最后一次动过」是什么时候：学习和活动从开始那刻算，收住的按停下那刻算。
 *  两台设备各开各的时，就靠它判断哪一份更晚。 */
function statusAt(p) {
  if (!p || typeof p !== 'object') return 0;
  const r = (p.running && Number(p.running.start)) || 0;
  const f = (p.focus && Number(p.focus.start)) || 0;
  const q = (p.paused && Number(p.paused.endAt)) || 0;
  return Math.max(r, f, q);
}

/**
 * 把云端那份状态装回本机，字段照老数据的规矩兜一遍。
 *
 * 两个坑：
 *  ① 谁最后同步谁赢是不对的。另一端可能只是打开了一下，就把自己手上更旧的那份推上来，
 *     正在给孩子计时的那台一刷新，「做数卷」就跳回「上厕所」了。只认更晚的那份。
 *  ② 学中和普通活动是互斥的。老版本「上厕所没按停止就点作业」会把两样都留在云端，
 *     读回来就成了「又在学又在上厕所」。认后开始的那份，另一份丢掉。
 *
 * @returns {boolean} 本机状态有没有被改过
 */
function applyStatus(pieces) {
  if (!pieces || typeof pieces !== 'object') return false;

  const remoteAt = statusAt(pieces);
  const mineAt = statusAt(state);
  if (remoteAt && mineAt && remoteAt < mineAt) return false;

  let focus = normalizeFocus(pieces.focus);
  let running = normalizeRunning(pieces.running);
  if (focus && running) {
    if ((running.start || 0) >= (focus.start || 0)) focus = null;
    else running = null;
  }

  state.running = running;
  state.focus = focus;
  state.paused = normalizePaused(pieces.paused);
  return true;
}

/* ---------- 学习日历设置（入学年份、学期、放假、补课）----------
 * 这是全家共用的一套：这台设了哪天放假，另一台必须跟着算成不上学，
 * 否则两边的「今天该做哪些」会对不上。跟 status 一样走 app_state，各算各的指纹。 */
const CLOUD_CAL_KEY = 'wengu_cloud_cal_v1';
let cloudCalFp = '';

function calPieces(s) {
  return (s.calendar && typeof s.calendar === 'object') ? s.calendar : {};
}

function calLoad() {
  try { cloudCalFp = localStorage.getItem(CLOUD_CAL_KEY) || ''; } catch (e) { cloudCalFp = ''; }
}

function calSave() {
  try { localStorage.setItem(CLOUD_CAL_KEY, cloudCalFp || ''); } catch (e) {}
}

/* ---------- 家长密码（4 位数字）----------
 * 同步的目的只有一个：这台设过，换台设备点「家长」也得输，不用每台重设一遍。
 * 上来的是 hash + 盐，跟这台存在 localStorage 里的那份一模一样，没有明文。
 *
 * 别把它当安全边界：4 位数字只有一万种，hash 又是 1500 轮 FNV（不是密码学哈希），
 * 拿到这一行的人几秒钟就能穷举出来。它挡的是「孩子随手点进家长视图」，
 * 不是攻击者 —— 真要把家长区锁住，得换后端会话 + 更强的口令。 */
const CLOUD_PIN_KEY = 'wengu_cloud_pin_v1';
let cloudPinFp = '';

function pinPieces() {
  const rec = getPinRecord();
  return (rec && rec.hash && rec.salt) ? { v: rec.v || 1, salt: rec.salt, hash: rec.hash } : {};
}

function pinLoad() {
  try { cloudPinFp = localStorage.getItem(CLOUD_PIN_KEY) || ''; } catch (e) { cloudPinFp = ''; }
}

function pinSave() {
  try { localStorage.setItem(CLOUD_PIN_KEY, cloudPinFp || ''); } catch (e) {}
}

/* ---------- 陪读开关 ----------
 * 陪读是「此刻谁在陪」的开关，跟当前状态一样全家共用一份：这台打开，
 * 另一台看到的也是开着，否则另一端记下的那几段就没带上陪读标记。
 * 两台各拨过时按「谁后拨的」算，所以要连时间戳一起存。 */
const CLOUD_COACH_KEY = 'wengu_cloud_coach_v1';
let cloudCoachFp = '';

function coachPieces(s) {
  return {
    on: !!(s && s.coach),
    at: Number(s && s.coachAt) || 0
  };
}

function coachLoad() {
  try { cloudCoachFp = localStorage.getItem(CLOUD_COACH_KEY) || ''; } catch (e) { cloudCoachFp = ''; }
}

function coachSave() {
  try { localStorage.setItem(CLOUD_COACH_KEY, cloudCoachFp || ''); } catch (e) {}
}

/** 把云端那份陪读开关装回本机。来的是更早拨的那份就不动，免得把刚打开的又关回去 */
function applyCoach(p) {
  if (!p || typeof p !== 'object') return false;

  const remoteAt = Number(p.at) || 0;
  const mineAt = Number(state.coachAt) || 0;
  if (remoteAt < mineAt) return false;

  const on = !!p.on;
  if (on === !!state.coach && remoteAt === mineAt) return false;

  state.coach = on;
  state.coachAt = remoteAt || mineAt;
  return true;
}

/** 把增量发出去。一批成功就推进快照，失败就原样留着下次重来。 */
/** 云端请求排队跑：两处同时发起时（自动同步 + 手动点同步）不会互相踩 */
function cloudSerial(fn) {
  const run = cloudLock.then(fn, fn);
  cloudLock = run.then(function () {}, function () {});
  return run;
}

function cloudFlush(opts) {
  return cloudSerial(function () { return cloudFlushOnce(opts); });
}

async function cloudFlushOnce(opts) {
  if (!cloudReady()) return false;
  cloudBusy = true;
  let failed = '';
  try {
    const ops = cloudOps();

    const upByTable = {};
    ops.upserts.forEach(function (u) { (upByTable[u.table] = upByTable[u.table] || []).push(u); });
    for (const table of Object.keys(upByTable)) {
      const list = upByTable[table];
      // 一张表被拒不该连累别的表：记下是哪张，接着推剩下的
      try {
        await cloud.upsert(table, list.map(function (u) { return u.row; }), opts);
      } catch (e) {
        failed = table + '：' + String((e && e.message) || e);
        continue;
      }
      // 首次推送时快照是空的，这张表的格子还没有，得先建出来
      const snap = cloudSnap[table] || (cloudSnap[table] = {});
      list.forEach(function (u) { snap[u.key] = u.fp; });
      snapSave();
    }

    const delByTable = {};
    ops.deletes.forEach(function (d) { (delByTable[d.table] = delByTable[d.table] || []).push(d.key); });
    for (const table of Object.keys(delByTable)) {
      try {
        await cloud.softDelete(table, delByTable[table], opts);
      } catch (e) {
        if (!failed) failed = table + '：' + String((e && e.message) || e);
        continue;
      }
      const snap = cloudSnap[table];
      if (snap) delByTable[table].forEach(function (k) { delete snap[k]; });
      snapSave();
    }

    // 当前状态跟着走：开始学习、进休息、暂停，两端看到的是同一件事。
    // 本机什么状态都没有、也从没推过时不要推 —— 否则一台刚打开的空白设备
    // 会把自己这份「没在做什么」盖到另一端正在学的记录上。
    // 单独 try：app_state 出问题不该连累下面的数据同步。
    try {
      const pieces = statusPieces(state);
      const fp = WGCloud.fingerprint(pieces);
      const hasAny = !!(pieces.running || pieces.focus || pieces.paused);
      if (fp !== cloudStatusFp && (hasAny || cloudStatusFp)) {
        await cloud.putAppState({ status: pieces });
        cloudStatusFp = fp;
        statusSave();
      }

      // 日历设置跟着走：改一处放假、补课，另一台刷新后按同一份算上学日
      const cal = calPieces(state);
      const calFp = WGCloud.fingerprint(cal);
      const calHas = Object.keys(cal).length > 0;
      if (calFp !== cloudCalFp && (calHas || cloudCalFp)) {
        await cloud.putAppState({ calendar: cal });
        cloudCalFp = calFp;
        calSave();
      }

      // 家长密码跟着走：这台设过，另一端点「家长」也要输
      const pin = pinPieces();
      const pinFp = WGCloud.fingerprint(pin);
      const pinHas = !!(pin.hash && pin.salt);
      if (pinFp !== cloudPinFp && (pinHas || cloudPinFp)) {
        await cloud.putAppState({ pin: pin });
        cloudPinFp = pinFp;
        pinSave();
      }

      // 陪读开关跟着走：这台打开陪读，另一台也显示开着，记下的那几段才带上标记。
      // 从没拨过的设备不推，免得把另一端开着的陪读关掉
      const coach = coachPieces(state);
      const coachFp = WGCloud.fingerprint(coach);
      if (coachFp !== cloudCoachFp && (coach.at > 0 || cloudCoachFp)) {
        await cloud.putAppState({ coach: coach });
        cloudCoachFp = coachFp;
        coachSave();
      }
    } catch (e) {
      cloudErr = String((e && e.message) || e);
    }

    cloudLastAt = Date.now();
    cloudErr = failed;
    return !failed;
  } catch (e) {
    cloudErr = String((e && e.message) || e);
    return false;          // 断网、令牌过期都走这里，本地数据一个不丢
  } finally {
    cloudBusy = false;
  }
}

/** 镜像完本地就是云端那份，快照按当前状态整份重建，比逐行打标简单也不会漏 */
function snapRebuild() {
  const rows = WGCloud.rowsFromState(state);
  const next = {};
  WGCloud.TABLES.forEach(function (table) {
    const col = WGCloud.keyColumn(table);
    const m = {};
    (rows[table] || []).forEach(function (row) { m[String(row[col])] = WGCloud.fingerprint(row); });
    next[table] = m;
  });
  cloudSnap = next;
  snapSave();
}

/**
 * 有网时以云端为准：把本机整份对齐到云端那份。
 *
 * 四步，顺序不能换：
 *   ① 先拉一次  —— 只为拿到「云端删掉了哪些」。看不到删除集合就贸然推送，
 *                  会把别的设备删掉的行又推回来（upsert 会把 deleted_at 抹成 null）
 *   ② 照单删本机 —— 云端删的，本机也删，快照里那几行一起清掉，免得待会儿又发一遍删除
 *   ③ 推一次    —— 本机离线攒的改动（新增/修改）现在才上去，此时不会复活已删的行
 *   ④ 再拉一次做镜像 —— 这一份才包含刚推上去的内容，用它在本地整份对齐
 *
 * 推失败就整轮放弃：宁可这次不同步，也不能拿云端旧数据盖掉还没上去的东西。
 */
function cloudSync() {
  return cloudSerial(cloudSyncOnce);
}

async function cloudSyncOnce() {
  if (!cloudReady()) return false;

  try {
    await cloud.ensureToken();
  } catch (e) {
    cloudErr = String((e && e.message) || e);
    return false;
  }

  let first;
  try {
    first = await cloud.pull();          // ① 不传水位 = 整表拉，含软删除行
  } catch (e) {
    cloudErr = String((e && e.message) || e);
    return false;
  }

  dropCloudDeleted(first);               // ②

  const pushed = await cloudFlushOnce();     // ③
  if (!pushed) return false;

  try {
    const rows = await cloud.pull();     // ④
    cloudErr = '';
    WGCloud.mirrorIntoState(state, rows);
    // 两台设备各自动加过一次「回顾/讲题」时，同一天会留下两条：本机留一条，多的同步删掉
    const dupIds = dropDupAutoHomework();
    snapRebuild();

    // 当前状态也以云端为准：另一端刚开始学，这台刷新后跟着显示。
    // 单独 try：这边读不到就当没读到，不能连累刚镜像好的数据。
    try {
      const remote = await cloud.getAppState();
      const d = remote && remote.data ? remote.data : null;
      if (d) {
        if (d.status) {
          if (applyStatus(d.status)) {
            cloudStatusFp = WGCloud.fingerprint(d.status);
            statusSave();
          } else {
            // 云端那份比本机这份旧：本机是后来才开始/才停的那台，把本机推上去，
            // 让另一台跟着这边走，而不是这台被它拽回去。
            const mine = statusPieces(state);
            await cloud.putAppState({ status: mine });
            cloudStatusFp = WGCloud.fingerprint(mine);
            statusSave();
          }
        }
        if (d.calendar && typeof d.calendar === 'object' && Object.keys(d.calendar).length) {
          state.calendar = d.calendar;
          cloudCalFp = WGCloud.fingerprint(d.calendar);
          calSave();
        }
        // 密码以云端为准：另一台设过的，这台登录后也要照着验
        if (d.pin && typeof d.pin === 'object' && d.pin.hash && d.pin.salt) {
          setPinRecord(d.pin);
          cloudPinFp = WGCloud.fingerprint(d.pin);
          pinSave();
        }
        // 陪读开关：按谁后拨的算，来的是更新的那份就跟着变
        if (d.coach && typeof d.coach === 'object') {
          if (applyCoach(d.coach)) {
            cloudCoachFp = WGCloud.fingerprint(d.coach);
            coachSave();
          }
        }
      }
    } catch (e) {
      cloudErr = String((e && e.message) || e);
    }

    persistLocal(state);
    renderAll();
    cloudLastAt = Date.now();
    // 用户可能正盯着管理页那张卡：同步完了要把「待同步」及时换成「在用」
    try { renderHubBox(); } catch (e) {}
    // 已经在云端、但不该留着的重复行：镜像之后补一次软删
    if (dupIds && dupIds.length) {
      softDeleteLocalDups(dupIds);
    }
  } catch (e) {
    cloudErr = String((e && e.message) || e);
  }

  return true;
}

/** 同一天、同一个 auto 的作业只留一条（留最早的），返回被去掉的那些 id */
function dropDupAutoHomework() {
  const seen = {};
  const keep = [];
  const gone = [];
  (state.homework || []).forEach(function (h) {
    if (!h || !h.auto) { keep.push(h); return; }
    const k = h.auto + '@' + dayKey(h.at || 0);
    if (seen[k]) { gone.push(h.id); return; }
    seen[k] = true;
    keep.push(h);
  });
  if (!gone.length) return gone;
  state.homework = keep;
  return gone;
}

/** 把上面挑出来的重复行在云端也标成删除，删失败就下次再说 */
function softDeleteLocalDups(ids) {
  if (!cloudReady()) return;
  cloud.softDelete('homework', ids).then(function () {
    const snap = cloudSnap.homework;
    if (snap) ids.forEach(function (id) { delete snap[String(id)]; });
    snapSave();
  }).catch(function () {});
}

/** 云端标了删除的行，本机跟着删掉（连快照里那条的记录一起清） */
function dropCloudDeleted(rows) {
  const pairs = [
    ['records', 'lesson_record', function (x) { return x.id; }],
    ['homework', 'homework', function (x) { return x.id; }],
    ['notes', 'note', function (x) { return x.id; }],
    ['school', 'school_day', function (x) { return x.id; }],
    ['mistakes', 'mistake', function (x) { return x.id; }],
    ['items', 'learning_item', function (x) { return x.name; }],
  ];

  pairs.forEach(function (p) {
    const sk = p[0];
    const table = p[1];
    const keyOf = p[2];
    const dead = {};
    (rows[table] || []).forEach(function (row) {
      if (row.deleted_at) dead[String(row[WGCloud.keyColumn(table)])] = true;
    });
    if (!Object.keys(dead).length) return;

    state[sk] = (state[sk] || []).filter(function (x) { return !dead[String(keyOf(x))]; });
    const snap = cloudSnap[table];
    if (snap) Object.keys(dead).forEach(function (k) { delete snap[k]; });
  });

  const deadK = (rows.knowledge || []).filter(function (row) { return row.deleted_at; });
  if (deadK.length && state.knowledge) {
    deadK.forEach(function (row) {
      delete state.knowledge[row.point_id];
      if (cloudSnap.knowledge) delete cloudSnap.knowledge[row.point_id];
    });
  }
}

/* ===================== 保证「改了就一定上去」 =====================
 * saveState 只把改动落在本机，上云还有一层，这里全是为了让它「迟早一定上去」：
 *   · 攒 400ms 再发：连点几下只发一次，不刷一串请求
 *   · 发失败按 2/5/10/20/40/60 秒退避重试，最多 6 次（约 2.5 分钟）
 *   · 切到后台 / 关页面：立刻发一次，并带 keepalive —— 浏览器会把请求发完再走
 *   · 回到前台：还有没上去的就马上补
 *   · 每 60 秒心跳一次：兜住重试次数用完、或被系统挂起定时器的情况
 * 关键一点：推不上去之前不做「云端覆盖本机」的镜像，本地改动不会因为没网而消失。
 */
const CLOUD_RETRY_STEPS = [2000, 5000, 10000, 20000, 40000, 60000];
let cloudRetryN = 0;
let cloudRetryTimer = null;
let cloudBeatTimer = null;

/** 还有多少行没上去（增改 + 删除，按行算） */
function cloudPendingN() {
  if (!cloudReady()) return 0;
  if (!Object.keys(cloudSnap).length) snapLoad();
  const ops = cloudOps();
  return ops.upserts.length + ops.deletes.length;
}

function cloudClearRetry() {
  if (cloudRetryTimer) { clearTimeout(cloudRetryTimer); cloudRetryTimer = null; }
}

/** 失败退避：2s、5s、10s、20s、40s、60s，用满就停（心跳还会再接上） */
function cloudScheduleRetry() {
  if (cloudRetryTimer || !cloudReady()) return;
  if (cloudRetryN >= CLOUD_RETRY_STEPS.length) return;
  const wait = CLOUD_RETRY_STEPS[cloudRetryN];
  cloudRetryN += 1;
  cloudRetryTimer = setTimeout(function () {
    cloudRetryTimer = null;
    cloudPush().then(function (ok) { if (ok) renderHubBox(); });
  }, wait);
}

/** 推一次：成功清零重试计数，失败排下一次 */
function cloudPush(opts) {
  if (!cloudReady()) return Promise.resolve(false);
  return cloudFlush(opts).then(function (ok) {
    if (ok) {
      cloudRetryN = 0;
      cloudClearRetry();
    } else {
      cloudScheduleRetry();
    }
    return ok;
  }, function () {
    cloudScheduleRetry();
    return false;
  });
}

/** saveState 的尾巴：攒一小会儿再推，避免连点几下就发一串请求 */
function cloudTouch() {
  if (!cloudReady() || cloudPushTimer) return;
  cloudPushTimer = setTimeout(function () {
    cloudPushTimer = null;
    cloudPush().then(function (ok) { if (ok) renderHubBox(); });
  }, 400);
}

/** 不等防抖，现在就推（页面要关掉了、或者刚回到前台时用） */
function cloudFlushNow(keepalive) {
  if (cloudPushTimer) { clearTimeout(cloudPushTimer); cloudPushTimer = null; }
  if (!cloudReady()) return Promise.resolve(false);
  return cloudPush({ keepalive: !!keepalive });
}

/** 挂上几个补漏时机：启动时调一次就够，重复调不会重复挂 */
function initCloudResilience() {
  if (typeof document === 'undefined' || !document.addEventListener) return;
  if (initCloudResilience.on) return;
  initCloudResilience.on = true;

  document.addEventListener('visibilitychange', function () {
    // 切后台 / 锁屏：这次推送不能再等 400ms，页随时可能被系统冻住
    if (document.visibilityState === 'hidden') {
      if (cloudPendingN()) cloudFlushNow(true);
      return;
    }
    // 回到前台：还有攒着的就先补上去
    if (cloudPendingN()) cloudFlushNow(false);
  });

  window.addEventListener('pagehide', function () {
    if (cloudPendingN()) cloudFlushNow(true);
  });

  // 心跳：定时器会被系统节流、重试也有用完的时候，每分钟兜一次
  if (cloudBeatTimer) clearInterval(cloudBeatTimer);
  cloudBeatTimer = setInterval(function () {
    if (!cloudReady() || cloudRetryTimer) return;
    if (!cloudPendingN()) return;
    cloudPush().then(function (ok) { if (ok) renderHubBox(); });
  }, 60000);
}


/* ===================== 登录闸门 =====================
 * 会话本身由 wengu.cloud.js 管（token 存在 wengu_cloud_session_v1）。
 * 这里只管一件事：没会话就把页面拦住，让人登录。
 */
let gateOpen = false;

function gateEl() { return document.getElementById('gate'); }

function gateErr(text) {
  const el = document.getElementById('gateErr');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}

function openGate(tip) {
  const g = gateEl();
  if (!g) return;
  gateOpen = true;
  const tipEl = document.getElementById('gateTip');
  if (tipEl && tip) tipEl.textContent = tip;
  gateErr('');
  g.hidden = false;
  const btn = document.getElementById('gateBtn');
  if (btn) btn.disabled = false;
  // 已有账号就接着填密码，别让人每次重打邮箱
  const email = document.getElementById('gateEmail');
  const pwd = document.getElementById('gatePwd');
  if (pwd) pwd.value = '';
  if (email) {
    const emailSaved = lastLoginEmail();
    if (!email.value && emailSaved) email.value = emailSaved;
    setTimeout(function () {
      try { (email.value ? pwd : email).focus(); } catch (e) {}
    }, 80);
  }
}

function closeGate() {
  const g = gateEl();
  if (g) g.hidden = true;
  gateOpen = false;
  gateErr('');
}

/** 记一下上次登录的邮箱，只是省事，不存密码 */
function lastLoginEmail() {
  try { return localStorage.getItem('wengu_login_email_v1') || ''; } catch (e) { return ''; }
}
function rememberLoginEmail(email) {
  try { localStorage.setItem('wengu_login_email_v1', email || ''); } catch (e) {}
}

/** 把 Supabase 的报错翻成一句人话 */
function cloudErrorText(e) {
  const msg = String((e && e.message) || e || '');
  if (/invalid|credentials|password/i.test(msg)) return T.gateWrong;
  if (/没绑到任何家庭/.test(msg)) return T.gateNoFamily;
  if (/没登录|先登录/.test(msg)) return T.gateExpired;
  if (/fetch|network|Failed|ENOTFOUND|timeout|HTTP 5/i.test(msg)) return T.gateNet;
  return msg || T.gateBad;
}

async function gateSubmit() {
  const emailEl = document.getElementById('gateEmail');
  const pwdEl = document.getElementById('gatePwd');
  const btn = document.getElementById('gateBtn');

  const email = (emailEl && emailEl.value ? emailEl.value : '').trim();
  const pwd = pwdEl && pwdEl.value ? pwdEl.value : '';
  if (!email || !pwd) { gateErr(T.gateErrLen); return; }
  if (!cloud.enabled) { gateErr(T.gateUnset); return; }

  if (btn) btn.disabled = true;
  gateErr('');
  try {
    await cloud.signIn(email, pwd);

    // 注册过但还没批的账号：能登录，但一个家都没有，进去也是一片空。
    // 先把状态说清楚，别让人以为是登录坏了。
    const sign = await cloud.mySignup();
    if (sign && sign.status === 'pending') {
      if (pwdEl) pwdEl.value = '';
      gateErr(tpl(T.suPending, { m: approverMail() }));
      return;
    }
    if (sign && sign.status === 'rejected') {
      if (pwdEl) pwdEl.value = '';
      gateErr(tpl(T.suRejected, { m: approverMail() }));
      return;
    }

    await cloud.ensureFamily();     // 账号没绑家庭的话，这里就报出来，别等同步全空
    rememberLoginEmail(email);
    closeGate();
    snapLoad();
    statusLoad();
    calLoad();
    pinLoad();    coachLoad();
    await cloudSync();
    renderAll();
    toast(T.cloudLoggedIn);
  } catch (e) {
    if (pwdEl) pwdEl.value = '';
    gateErr(cloudErrorText(e));
    if (pwdEl) { try { pwdEl.focus(); } catch (err) {} }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function initGate() {
  const form = document.getElementById('gateForm');
  if (!form) return;
  form.addEventListener('submit', function (e) { e.preventDefault(); gateSubmit(); });

  ['gateEmail', 'gatePwd'].forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', function () {
      // 密码框不再过滤字符：账号密码本来就该原样交给 Supabase
      if (!gateErrElHidden()) gateErr('');
    });
  });

  // 注册新家：登录卡和注册卡来回切
  const intro = document.getElementById('suIntro');
  if (intro) intro.textContent = tpl(T.suIntro, { m: approverMail() });

  const openBtn = document.getElementById('gateSignupOpen');
  if (openBtn) openBtn.addEventListener('click', function () { showSignupCard(true); });

  const backBtn = document.getElementById('suBack');
  if (backBtn) backBtn.addEventListener('click', function () { showSignupCard(false); });

  const suForm = document.getElementById('gateSignupForm');
  if (suForm) suForm.addEventListener('submit', function (e) { e.preventDefault(); gateSignupSubmit(); });

  ['suEmail', 'suPwd', 'suPwd2'].forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', function () {
      const err = document.getElementById('suErr');
      if (err && !err.hidden) suErr('');
    });
  });
}

/** 审批人的邮箱：注册页和提示语里都要报出来，改一处就够 */
function approverMail() {
  try { return (WG.cloud && WG.cloud.approverEmail) || '管理员'; } catch (e) { return '管理员'; }
}

function suErr(text) {
  const el = document.getElementById('suErr');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}

/** 登录卡 ↔ 注册卡：同一块遮罩，只换里面那张 */
function showSignupCard(on) {
  const login = document.getElementById('gateForm');
  const su = document.getElementById('gateSignupForm');
  if (login) login.hidden = !!on;
  if (su) su.hidden = !on;
  if (on) {
    suErr('');
    const el = document.getElementById('suEmail');
    const saved = lastLoginEmail();
    if (el && !el.value && saved) el.value = saved;
    setTimeout(function () { try { (el && el.value ? document.getElementById('suPwd') : el).focus(); } catch (e) {} }, 60);
  } else {
    const p1 = document.getElementById('suPwd');
    const p2 = document.getElementById('suPwd2');
    if (p1) p1.value = '';
    if (p2) p2.value = '';
    suErr('');
  }
}

/** 注册报错翻人话：库里的 errcode 优先，其次看文本 */
function signupErrorText(e) {
  const code = (e && e.code) || '';
  const msg = String((e && e.message) || e || '');
  if (code === 'P0005' || /已经有账号/.test(msg)) return tpl(T.suTaken, { m: approverMail() });
  if (code === 'P0008') return T.suBusy;
  if (code === 'P0006') return T.suBadMail;
  if (code === 'P0007') return T.suShort;
  if (/fetch|network|Failed|ENOTFOUND|timeout|HTTP 5/i.test(msg)) return T.gateNet;
  if (/PGRST202|schema cache|function/i.test(msg)) return T.suFail;   // 迁移还没应用
  return msg || T.suFail;
}

async function gateSignupSubmit() {
  const mailEl = document.getElementById('suEmail');
  const pwdEl = document.getElementById('suPwd');
  const pwd2El = document.getElementById('suPwd2');
  const btn = document.getElementById('suBtn');

  const mail = (mailEl && mailEl.value ? mailEl.value : '').trim();
  const pwd = pwdEl && pwdEl.value ? pwdEl.value : '';
  const pwd2 = pwd2El && pwd2El.value ? pwd2El.value : '';

  if (!mail || !pwd) { suErr(T.suNeedMail); return; }
  if (pwd.length < 6) { suErr(T.suShort); return; }
  if (pwd !== pwd2) { suErr(T.suDiff); return; }
  if (!cloud.enabled) { suErr(T.gateUnset); return; }

  if (btn) btn.disabled = true;
  suErr('');
  try {
    await cloud.requestSignup(mail, pwd);
    showSignupCard(false);
    const emailEl = document.getElementById('gateEmail');
    if (emailEl) emailEl.value = mail;
    gateErr(tpl(T.suPending, { m: approverMail() }));
    toast(tpl(T.suDone, { m: approverMail() }));
  } catch (e) {
    suErr(signupErrorText(e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

function gateErrElHidden() {
  const el = document.getElementById('gateErr');
  return !el || el.hidden;
}

/* 上传/下载按钮跟着连通状态置灰：没配库、没登录时点不动 */
function syncCloudButtons() {
  const can = cloud.enabled && cloud.hasSession();
  ['admUpload', 'admDownload'].forEach(function (id) {
    const b = document.getElementById(id);
    if (b) b.disabled = !can;
  });
}

/**
 * 启动：有会话就直接进，没会话先登录。
 *
 * 孩子模式没有独立账号，它复用的就是这台设备上家长登录留下的会话 ——
 * 所以「打开就要登录」实际只发生在这台设备第一次用、或者会话彻底失效的时候。
 * 断网时只要有可用会话就放行进页面，攒下的改动等联网再推。
 */
function startGate() {
  // 还没填项目地址和 key：当纯本机用，别把人挡在门外
  if (!cloud.enabled) {
    closeGate();
    return Promise.resolve();
  }

  snapLoad();
  statusLoad();
  calLoad();
  pinLoad();  coachLoad();

  if (!cloud.hasSession()) { openGate(''); return Promise.resolve(); }

  if (navigator.onLine === false) { closeGate(); return Promise.resolve(); }

  return cloud.ensureToken()
    .then(async function () {
      // 会话还在、但注册申请没批完：拦住，别让他进到空页面
      const sign = await cloud.mySignup();
      if (sign && sign.status === 'pending') { openGate(tpl(T.suPending, { m: approverMail() })); return; }
      if (sign && sign.status === 'rejected') { openGate(tpl(T.suRejected, { m: approverMail() })); return; }

      closeGate();
      return cloudSync();
    })
    .catch(function () {
      openGate(T.gateExpired);      // 会话彻底失效：重新登录一次
    });
}

/* ===================== 离线外壳 =====================
 * 页面本身是从 GitHub Pages 取的：没网的时候连 index.html 都拿不到，本机数据再多也进不了 App。
 * sw.js 把外壳存一份，装过之后断网也能打开、能记录，联网后由 cloudSync 把增量补上去。
 * 只在安全上下文（https / localhost / 127.0.0.1）里注册：http 下浏览器不允许，这里静默跳过。
 */
function offlineVersion() {
  const link = document.querySelector('link[rel="stylesheet"][href*="?v="]');
  const m = link && /[?&]v=([\w]+)/.exec(link.getAttribute('href') || '');
  return (m && m[1]) || 'dev';
}

function initOffline() {
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;
  // 版本号跟着 ?v= 走：改一次代码两边一起换，缓存名跟着变，旧副本自己清掉
  navigator.serviceWorker
    .register('./sw.js?v=' + offlineVersion(), { scope: './' })
    .catch(function () {});
}


/* 把内存里这份直接落到本机缓存，不走 saveState()，免得再触发一次推送 */
function persistLocal(json) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(json));
    localStorage.setItem(LOCAL_AT_KEY, String(Date.now()));
  } catch (e) {}
}

/* 管理页「上传」：把本机攒下的改动推上去（推增量，点了不会重复写） */
function onUploadBtn() {
  const btn = document.getElementById('admUpload');
  if (!btn || btn.disabled) return;

  const ops = cloudOps();
  if (!ops.upserts.length && !ops.deletes.length) {
    renderHubBox();
    toast(T.admUploadNone);
    return;
  }

  btn.disabled = true;
  btn.textContent = T.admUploadDoing;
  cloudRetryN = 0;
  cloudPush().then(function (ok) {
    btn.disabled = false;
    btn.textContent = T.admUploadBtn;
    renderHubBox();
    toast(ok ? T.cloudPushed : T.admUploadFail);
  });
}

/* 管理页「下载」：拉云端完整那份，把这台设备对齐成云端的 */
function onDownloadBtn() {
  const btn = document.getElementById('admDownload');
  if (!btn || btn.disabled) return;

  btn.disabled = true;
  btn.textContent = T.admDownloadDoing;
  cloudSync().then(function (ok) {
    btn.disabled = false;
    btn.textContent = T.admDownloadBtn;
    renderHubBox();
    toast(ok ? T.cloudPulled : T.admDownloadFail);
  });
}

/* 管理页「退出登录」：清掉这台设备的会话，重开页面就要重新输邮箱密码。
 * 换账号测试（管理员 / 普通成员各看一遍）靠的就是它。 */
function onSignOutBtn() {
  if (!cloud.enabled || !cloud.hasSession()) return;
  if (!window.confirm(T.admSignOutAsk)) return;

  cloud.signOut().then(function () {
    try { location.reload(); } catch (e) {}
  });
}

/** 云端的表名，给「未上传」那一行报人话用 */
const CLOUD_TABLE_LABEL = {
  lesson_record: 'admTableRecord',
  homework: 'admTableHomework',
  note: 'admTableNote',
  school_day: 'admTableSchool',
  mistake: 'admTableMistake',
  knowledge: 'admTableKp',
  learning_item: 'admTableItem'
};

/** 管理页「数据存在哪」那一格：云端有什么、这台设备还有多少没上去 */
function renderHubBox() {
  // 页面已经关掉（或被换掉）时，攒着的推送回调还会打进来；没文档就直接算了
  if (typeof document === 'undefined' || !document || !document.getElementById) return;
  const rows = document.getElementById('admHubRows');
  const badge = document.getElementById('admHubBadge');
  const tip = document.getElementById('admCloudSummary');
  const pend = document.getElementById('admPending');
  if (!rows || !badge || !tip) return;

  if (!cloud.enabled) {
    badge.textContent = T.admCloudOffBadge;
    badge.className = 'adm-badge no';
    rows.innerHTML = admRow(T.admRowPage, esc(location.origin + location.pathname));
    if (pend) pend.innerHTML = '';
    tip.textContent = T.admCloudUnsetTip;
    return;
  }

  const s = cloud.session() || {};
  // 快照没读进来时，云端已有条数会误显示 0，先补读一次
  if (!Object.keys(cloudSnap).length) snapLoad();
  const ops = cloudReady() ? cloudOps() : { upserts: [], deletes: [] };
  const waiting = ops.upserts.length + ops.deletes.length;

  // 快照里有的就是「已经跟云端对上过」的行，拿它报云端条数，不用另外发请求
  let known = 0;
  WGCloud.TABLES.forEach(function (t) {
    known += Object.keys(cloudSnap[t] || {}).length;
  });

  badge.textContent = cloudReady() ? (waiting ? T.admCloudWaitBadge : T.admCloudOn) : T.admCloudOffBadge;
  badge.className = 'adm-badge ' + (cloudReady() ? (waiting ? 'need' : 'on') : 'no');

  rows.innerHTML =
    admRow(T.admCloudRowProject, '<code>' + esc(cloudHost()) + '</code>') +
    admRow(T.admCloudRowUser, esc(s.email || '—')) +
    admRow(T.admCloudRowAt, esc(cloudLastAt ? fmtStamp(cloudLastAt) : '—')) +
    admRow(T.admCloudRowKnown, esc(tpl(T.admCount, { n: known }))) +
    (cloudErr ? '<span class="adm-warn">' + esc(tpl(T.admCloudErr, { msg: cloudErr })) + '</span>' : '');

  if (pend) pend.innerHTML = cloudReady() ? pendLine(ops) : '';

  tip.textContent = cloudReady() ? T.admCloudOnTip : T.admCloudOffTip;
}

/** 未上传明细：按表数出来源，一条都没有就说都已上传 */
function pendLine(ops) {
  const add = {};
  ops.upserts.forEach(function (u) { add[u.table] = (add[u.table] || 0) + 1; });
  const del = {};
  ops.deletes.forEach(function (d) { del[d.table] = (del[d.table] || 0) + 1; });

  const parts = [];
  Object.keys(add).forEach(function (t) {
    const n = add[t] + (del[t] || 0);
    parts.push(T[CLOUD_TABLE_LABEL[t] || 'admTableOther'] + ' ' + n);
  });
  Object.keys(del).forEach(function (t) {
    if (add[t]) return;                     // 增改里已经算过这一表
    parts.push(T[CLOUD_TABLE_LABEL[t] || 'admTableOther'] + ' ' + del[t]);
  });

  if (!parts.length) {
    return '<div class="adm-pend-line ok">' + esc(T.admPendingNone) + '</div>';
  }
  return '<div class="adm-pend-line">' +
    '<span class="adm-pend-k">' + esc(T.admPendingTitle) + '</span>' +
    '<span class="adm-pend-v">' + esc(parts.join(' · ') + ' ' + T.admCloudRowWaitUnit) + '</span>' +
    '</div>';
}

function cloudHost() {
  const url = (CFG.cloud && CFG.cloud.url) || '';
  return url ? url.replace(/^https?:\/\//, '') : '—';
}

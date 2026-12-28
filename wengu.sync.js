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

/* ===================== 本机模式 =====================
 * 一个开关解决「这份数据一条都不想上去」：开发、试功能、给第二个孩子试用，
 * 不想污染家里那份云端数据的时候用。
 * 打开之后：不登录、不拉不推、上传下载按钮失效，记录只落这个浏览器的 localStorage。
 * 关掉之后要刷新页面才会重新走登录和同步（会话还在，一般不用重新输密码）。
 */
const CLOUD_OFF_KEY = 'wengu_cloud_off_v1';

/* 本地起服务（127.0.0.1 / localhost / file://）默认当测试环境：不连库、不登录。
 * 原因是本地这份数据是拿着真库在调试，一传上去就和家里的真实记录混在一起，
 * 事后要一条条挑出来删。真要从本地测同步，URL 后面加 ?cloud=1 显式打开。 */
const CLOUD_LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

function cloudLocalOrigin() {
  try {
    if (location.protocol === 'file:') return true;
    return CLOUD_LOCAL_HOSTS.indexOf(location.hostname) >= 0;
  } catch (e) {
    return false;
  }
}

function cloudForcedLocal() {
  if (!cloudLocalOrigin()) return false;
  try {
    if (/[?&]cloud=1(&|$)/.test(location.search)) return false;
  } catch (e) {}
  return true;
}

function cloudOff() {
  try {
    return localStorage.getItem(CLOUD_OFF_KEY) === '1';
  } catch (e) {
    return false;
  }
}

function setCloudOff(v) {
  try {
    if (v) localStorage.setItem(CLOUD_OFF_KEY, '1');
    else localStorage.removeItem(CLOUD_OFF_KEY);
  } catch (e) { /* 存不下就按关着的算，宁可同步也不要悄悄丢开关 */ }
}

function cloudReady() {
  return !cloudForcedLocal() && !cloudOff() && cloud.enabled && cloud.hasSession();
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

/** 把云端那份状态装回本机，字段照老数据的规矩兜一遍 */
function applyStatus(pieces) {
  if (!pieces || typeof pieces !== 'object') return false;
  state.running = normalizeRunning(pieces.running);
  state.focus = normalizeFocus(pieces.focus);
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

/** 把增量发出去。一批成功就推进快照，失败就原样留着下次重来。 */
/** 云端请求排队跑：两处同时发起时（自动同步 + 手动点同步）不会互相踩 */
function cloudSerial(fn) {
  const run = cloudLock.then(fn, fn);
  cloudLock = run.then(function () {}, function () {});
  return run;
}

function cloudFlush() {
  return cloudSerial(cloudFlushOnce);
}

async function cloudFlushOnce() {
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
        await cloud.upsert(table, list.map(function (u) { return u.row; }));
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
        await cloud.softDelete(table, delByTable[table]);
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
          applyStatus(d.status);
          cloudStatusFp = WGCloud.fingerprint(d.status);
          statusSave();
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
      }
    } catch (e) {
      cloudErr = String((e && e.message) || e);
    }

    persistLocal(state);
    renderAll();
    cloudLastAt = Date.now();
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

/** saveState 的尾巴：攒一小会儿再推，避免连点几下就发一串请求 */
function cloudTouch() {
  if (!cloudReady() || cloudPushTimer) return;
  cloudPushTimer = setTimeout(function () {
    cloudPushTimer = null;
    cloudFlush().then(function (ok) { if (ok) renderHubBox(); });
  }, 600);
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
    await cloud.ensureFamily();     // 账号没绑家庭的话，这里就报出来，别等同步全空
    rememberLoginEmail(email);
    closeGate();
    snapLoad();
    statusLoad();
    calLoad();
    pinLoad();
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
}

function gateErrElHidden() {
  const el = document.getElementById('gateErr');
  return !el || el.hidden;
}

/* 管理页那个开关：勾上就纯本机 */
function initCloudOff() {
  const box = document.getElementById('admCloudOff');
  if (!box) return;
  box.checked = cloudOff();
  box.addEventListener('change', function () {
    setCloudOff(box.checked);
    if (box.checked && cloudPushTimer) {
      clearTimeout(cloudPushTimer);
      cloudPushTimer = null;
    }
    syncCloudOffUI();
    if (typeof renderAdmin === 'function') renderAdmin();
  });
  syncCloudOffUI();
}

function syncCloudOffUI() {
  const on = cloudOff() || cloudForcedLocal();
  ['admUpload', 'admDownload'].forEach(function (id) {
    const b = document.getElementById(id);
    if (b) b.disabled = on;
  });
  const box = document.getElementById('admCloudOff');
  if (box) {
    box.disabled = cloudForcedLocal();     // 本地测试环境里这个开关没意义
    if (cloudForcedLocal()) box.checked = true;
  }
  const note = document.getElementById('admCloudOffNote');
  if (note) note.hidden = !on;
}

/**
 * 启动：有会话就直接进，没会话先登录。
 *
 * 孩子模式没有独立账号，它复用的就是这台设备上家长登录留下的会话 ——
 * 所以「打开就要登录」实际只发生在这台设备第一次用、或者会话彻底失效的时候。
 * 断网时只要有可用会话就放行进页面，攒下的改动等联网再推。
 */
function startGate() {
  if (!cloud.enabled) {
    // 还没填项目地址和 key：当纯本机用，别把人挡在门外
    closeGate();
    return Promise.resolve();
  }

  // 本地起的服务、或者勾了「只在这台电脑上用」：不登录、不同步，直接进页面
  if (cloudForcedLocal() || cloudOff()) {
    closeGate();
    return Promise.resolve();
  }

  snapLoad();
  statusLoad();
  calLoad();
  pinLoad();

  if (!cloud.hasSession()) { openGate(''); return Promise.resolve(); }

  if (navigator.onLine === false) { closeGate(); return Promise.resolve(); }

  return cloud.ensureToken()
    .then(function () {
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
  if (cloudOff()) { toast(T.admLocalOnlyTip); return; }

  const ops = cloudOps();
  if (!ops.upserts.length && !ops.deletes.length) {
    renderHubBox();
    toast(T.admUploadNone);
    return;
  }

  btn.disabled = true;
  btn.textContent = T.admUploadDoing;
  cloudFlush().then(function (ok) {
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
  if (cloudOff()) { toast(T.admLocalOnlyTip); return; }

  btn.disabled = true;
  btn.textContent = T.admDownloadDoing;
  cloudSync().then(function (ok) {
    btn.disabled = false;
    btn.textContent = T.admDownloadBtn;
    renderHubBox();
    toast(ok ? T.cloudPulled : T.admDownloadFail);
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

  // 本地起的服务：一进来就是测试环境，别拿云端条数糊弄人
  if (cloudForcedLocal()) {
    badge.textContent = T.admLocalTestBadge;
    badge.className = 'adm-badge no';
    rows.innerHTML = admRow(T.admRowPage, esc(location.origin + location.pathname));
    if (pend) pend.innerHTML = '<div class="adm-pend-line ok">' + esc(T.admLocalOnlyNone) + '</div>';
    tip.textContent = T.admLocalTestTip;
    return;
  }

  // 勾了「只在这台电脑上用」：只剩一句实话，别拿云端条数糊弄人
  if (cloudOff()) {
    badge.textContent = T.admLocalOnlyBadge;
    badge.className = 'adm-badge no';
    rows.innerHTML = admRow(T.admRowPage, esc(location.origin + location.pathname));
    if (pend) pend.innerHTML = '<div class="adm-pend-line ok">' + esc(T.admLocalOnlyNone) + '</div>';
    tip.textContent = T.admLocalOnlySummary;
    return;
  }

  if (!cloud.enabled) {
    badge.textContent = T.admCloudOffBadge;
    badge.className = 'adm-badge no';
    rows.innerHTML = admRow(T.admRowPage, esc(location.origin + location.pathname));
    if (pend) pend.innerHTML = '';
    tip.textContent = T.admCloudUnsetTip;
    return;
  }

  const s = cloud.session() || {};
  // 快照没读进来时（比如上次是本地模式），云端已有条数会误显示 0，先补读一次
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

/* 温故 WenGu · 页面切换
 * tab 切换与数据管理页。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== tab 切换 ===================== */
const PAGES = { home: 'pageHome', records: 'pageRecords', cal: 'pageCal', kp: 'pageKp', wx: 'pageWx', admin: 'pageAdmin' };

function setTab(name) {
  if (!PAGES[name]) name = 'home';

  Object.keys(PAGES).forEach(function (k) {
    document.getElementById(PAGES[k]).hidden = k !== name;
  });

  document.querySelectorAll('.tab').forEach(function (b) {
    const on = b.dataset.tab === name;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  localStorage.setItem(TAB_KEY, name);

  // 切到记录页时重刷：上半是那天的时间轴，下半是今天在校记的东西，两块一起刷
  if (name === 'records') { renderDayView(); renderToday(); }
  if (name === 'kp') renderKp();
  if (name === 'wx') { renderWxPlaces(); loadWeather(false); }
  if (name === 'admin') renderAdmin();
}

function initTabs() {
  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.dataset.tab); });
  });
  const saved = localStorage.getItem(TAB_KEY);
  setTab(PAGES[saved] ? saved : 'home');
}

/* ===================== 管理页：数据到底存在哪 =====================
 * 两处，页面里如实列出来：
 *   1) 这个浏览器自己的存储（localStorage 的 wengu_activity_v1）——关了页面也在，清缓存就没
 *   2) Supabase 云端那一份——所有设备共用，没网时先存本地，联网后补上去
 * 「上传」把本机攒的改动推上去，「下载」把本机对齐成云端的。
 */
function admLen(v) {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === 'object') return Object.keys(v).length;
  return 0;
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

function fmtStamp(ms) {
  ms = Number(ms) || 0;
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (d.toDateString() === now.toDateString()) return hm;
  return (d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hm;
}

function admRow(k, v) {
  return '<div class="adm-row"><span class="adm-row-k">' + esc(k) + '</span>' +
    '<span class="adm-row-v">' + v + '</span></div>';
}

function isAdminOpen() {
  const p = document.getElementById('pageAdmin');
  return !!p && !p.hidden;
}

function renderAdmin() {
  const rows = document.getElementById('admLocalRows');
  if (!rows) return;

  renderHubBox();

  /* ---- 1. 浏览器那份 ---- */
  let raw = '';
  let localAt = 0;
  try {
    raw = localStorage.getItem(STORE_KEY) || '';
    localAt = Number(localStorage.getItem(LOCAL_AT_KEY)) || 0;
  } catch (e) {}
  const bytes = raw ? new Blob([raw]).size : 0;

  const lc = document.getElementById('admLocalBadge');
  if (lc) { lc.textContent = T.admBadgeOn; lc.className = 'adm-badge on'; }

  rows.innerHTML =
    admRow(T.admRowKey, '<code>' + esc(STORE_KEY) + '</code>') +
    admRow(T.admRowRecords, esc(tpl(T.admCount, { n: admLen(state.records) }))) +
    admRow(T.admRowHomework, esc(tpl(T.admCount, { n: admLen(state.homework) }))) +
    admRow(T.admRowSchool, esc(tpl(T.admCount, { n: admLen(state.school) }))) +
    admRow(T.admRowKp, esc(tpl(T.admCount, { n: admLen(state.knowledge) }))) +
    admRow(T.admRowSize, esc(fmtBytes(bytes))) +
    admRow(T.admRowSaved, esc(fmtStamp(localAt))) +
    admRow(T.admRowPage, esc(location.origin + location.pathname));

  const up = document.getElementById('admUpdated');
  if (up) up.textContent = fmtStamp(localAt);
}

function initAdmin() {
  const rf = document.getElementById('admRefresh');
  if (rf) rf.addEventListener('click', renderAdmin);

  // 没配库 / 没登录时，上传下载按钮置灰
  syncCloudButtons();

  // 把本机攒下的增量推到云端（点一下就开始，推的是 diff 不是整份）
  const up = document.getElementById('admUpload');
  if (up) {
    up.textContent = T.admUploadBtn;
    up.addEventListener('click', onUploadBtn);
  }

  // 反过来：拉云端那份回来，把这台设备对齐成云端的
  const down = document.getElementById('admDownload');
  if (down) {
    down.textContent = T.admDownloadBtn;
    down.addEventListener('click', onDownloadBtn);
  }

  // 换账号：退掉这台设备的登录，重开就回到登录门
  const so = document.getElementById('admSignOut');
  if (so) {
    so.hidden = !cloud.enabled || !cloud.hasSession();
    so.addEventListener('click', onSignOutBtn);
  }

  if (isAdminOpen()) renderAdmin();
}

/* 温故 WenGu · 主程序（由 tools/split-assets.js 从 index.html 拆出，请勿在两处同时改） */
/* ===================== 配置：全部静态值来自 wengu.config.js（加密） ===================== */
const CFG = window.WG;

if (!CFG) throw new Error('配置未加载：请确认 wengu.config.js 已随页面一起部署');

/* 知识点库（同样加密）：解不开就当没有，不影响其他功能 */
const KB = window.WGK || null;

const T = CFG.text;
const ACTS = CFG.activities;
const FUN = CFG.fun || [];
const BTNS = ACTS.concat(FUN);
const STORE_KEY = CFG.storage.activity;
const LOCAL_AT_KEY = 'wengu_local_at';   // 浏览器那份最后一次保存的时刻，管理页要显示
const SPLASH_KEY = CFG.storage.splash;
const FUN_KEY = CFG.storage.funOpen;
const TAB_KEY = CFG.storage.tab;
const WX_KEY = CFG.storage.weather;
const GEO_KEY = CFG.storage.geo;
const PARTS_KEY = CFG.storage.parts;

/* 学习卡里的明细表格默认收起，点「明细」才展开；选择记在本机 */
let partsOpen = false;
try { partsOpen = localStorage.getItem(PARTS_KEY) === '1'; } catch (e) {}

/* 按钮上出现 + 只写进记录的活动，合并成一张表 */
const ALL = {};
BTNS.forEach(function (a) { ALL[a.key] = a; });
Object.keys(CFG.extra).forEach(function (k) { ALL[k] = CFG.extra[k]; });

/* ---------- 文案工具 ---------- */
// "第 {cycle} 轮" 这种占位符在这里替换，避免到处拼字符串
function tpl(pattern, params) {
  return String(pattern).replace(/\{(\w+)\}/g, function (m, k) {
    return params && params[k] !== undefined ? params[k] : m;
  });
}

// 按 "text.splashTip" 这样的路径取配置值
function cfgValue(path) {
  return String(path).split('.').reduce(function (obj, key) {
    return obj === undefined || obj === null ? obj : obj[key];
  }, CFG);
}

// 把 HTML 里带 data-s 的静态文案填上，HTML 只留结构
function applyStatics(root) {
  const scope = root || document;
  scope.querySelectorAll('[data-s]').forEach(function (el) {
    const value = cfgValue(el.dataset.s);
    if (value === undefined) return;
    const attr = el.dataset.sAttr;
    if (attr) el.setAttribute(attr, value);
    else el.textContent = value;
  });
}

/* ---------- 主题：色值全在 CFG.theme / CFG.palette，这里只负责写进 CSS 变量 ---------- */
function applyTheme() {
  const th = CFG.theme;
  const pal = CFG.palette;
  const s = document.documentElement.style;
  const grad = function (colors) {
    return 'linear-gradient(' + th.pageAngle + 'deg, ' + colors.join(', ') + ')';
  };

  s.setProperty('--bg-img', grad(th.pageBg));
  s.setProperty('--splash-img', 'linear-gradient(135deg, ' + th.splash.join(', ') + ')');
  s.setProperty('--logo-img', 'linear-gradient(135deg, ' + th.logo.join(', ') + ')');

  s.setProperty('--card', th.card);
  s.setProperty('--ink', th.ink);
  s.setProperty('--sub', th.sub);
  s.setProperty('--line', th.line);
  s.setProperty('--accent', th.accent);
  s.setProperty('--accent-ink', th.accentInk);
  s.setProperty('--accent-tint', th.accentTint);
  s.setProperty('--accent2', th.accent2);
  s.setProperty('--card-shadow', th.cardShadow);

  // 记录里用到、但页面骨架不用的两个色
  s.setProperty('--track', pal.track);
  s.setProperty('--empty', pal.empty);
  s.setProperty('--fallback', pal.fallback);

  // 多巴胺色阶：六组亮色 + 浅底，汇总格和日历格都从这里取
  const dop = CFG.dopamine || { colors: [], tints: [] };
  for (let i = 0; i < 6; i += 1) {
    s.setProperty('--dopa' + (i + 1), dop.colors[i] || th.accent);
    s.setProperty('--dopaT' + (i + 1), dop.tints[i] || th.accentTint);
  }
}

/* ===================== 状态 ===================== */
/* {
     records: [{ id, key, start, end, seconds }],
     running: { key, start } | null,                      // 普通活动，正向计时
     focus:   { phase:'work'|'break', start, name } | null   // 学习 / 休息，正向计时
   } */
/* 作业状态只认这三档，循环往前推；要在 loadState 之前声明好 */
const HW_STATUS = ['todo', 'doing', 'done'];
/* 作业科目分类的四个键，顺序就是点击循环的顺序 */
const CAT_KEYS = ['chn', 'math', 'eng', 'other'];
/* 学习项目库最多留这么多条，超了先扔最久没用的 */
const ITEM_MAX = 60;
/* 在校的四个时段，同样要在 loadState 之前声明好 */
const SCHOOL_SLOTS = ['morning', 'class', 'self', 'nap', 'tutor'];
/* 古诗四项练法的键，normalizeKnowledge 要用 —— 同样必须在 loadState 之前声明。
   放晚了 const 还在 TDZ 里，读存档会抛 ReferenceError，整份本地数据会被当成坏数据丢掉。 */
const DRILLS_FOR_KEEP = ['recite', 'write', 'note', 'trans'];
/* 这一轮连着学满多久算该歇眼睛了：卡片右边到点就把「本轮已学」变红字。
   想改阈值只改这里（分钟 × 60） */
const EYE_RED_SEC = 25 * 60;

let state = loadState();
let ticker = null;

/* ---------- 旧数据兜底：老版本没有的字段一律给默认值，脏数据过滤掉，页面不报错 ---------- */
function safeGet(obj, key, def) {
  if (obj === null || obj === undefined) return def;
  if (!Object.prototype.hasOwnProperty.call(obj, key)) return def;
  return obj[key] === undefined ? def : obj[key];
}

function safeStr(v, def) {
  return typeof v === 'string' ? v : (v === null || v === undefined ? def : String(v));
}

function safeNum(v, def) {
  return typeof v === 'number' && isFinite(v) ? v : def;
}

/* 记录：key / start / end 缺一个就丢掉，seconds 缺了用 start~end 补算 */
function normalizeRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const key = safeStr(r.key, '');
  const start = safeNum(r.start, 0);
  const end = safeNum(r.end, start);
  if (!key || start <= 0) return null;
  const seconds = safeNum(r.seconds, Math.max(0, Math.round((end - start) / 1000)));
  const rec = {
    id: safeNum(r.id, end),
    key: key,
    start: start,
    end: end,
    seconds: seconds,
    name: safeStr(r.name, '')
  };
  // 老版本没有、以后还会加的小标记（交卷、检查、打断……）：有就原样留着，不丢
  Object.keys(r).forEach(function (k) {
    if (k in rec || k === 'name') return;
    const v = r[k];
    if (v === null || typeof v === 'object' || typeof v === 'function') return;
    rec[k] = v;
  });
  // 坏习惯计数是对象，单独兜一层
  if (r.habits && typeof r.habits === 'object') rec.habits = normalizeHabits(r.habits);
  return rec;
}

function normalizeRecords(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (r) {
    const rec = normalizeRecord(r);
    if (rec) out.push(rec);
  });
  return out;
}

function normalizeRunning(r) {
  if (!r || typeof r !== 'object' || !r.key) return null;
  return { key: safeStr(r.key, ''), start: safeNum(r.start, Date.now()) };
}

/* 坏习惯计数：只留非负整数，缺省就是 0 */
function normalizeHabits(h) {
  const out = {};
  if (!h || typeof h !== 'object') return out;
  Object.keys(h).forEach(function (k) {
    const n = Math.max(0, Math.floor(safeNum(h[k], 0)));
    if (n > 0) out[k] = n;
  });
  return out;
}

function normalizeFocus(f) {
  if (!f || typeof f !== 'object') return null;
  const start = safeNum(f.start, 0);
  if (start <= 0) return null;
  return {
    phase: f.phase === 'break' ? 'break' : 'work',
    start: start,
    name: safeStr(f.name, ''),
    sess: safeNum(f.sess, 0),         // 第几次学习；老数据没有，跑起来再补
    habits: normalizeHabits(f.habits),
    est: safeNum(f.est, 0),           // 预估多少分钟，0 = 不提醒
    estHit: !!f.estHit                // 这次已经提醒过，避免每秒弹
  };
}

/* 今日记录：name / extra / memo 都是后加的字段，旧数据没有就是空串 */
function normalizeNote(n) {
  if (!n || typeof n !== 'object') return null;
  const at = safeNum(n.at, 0);
  const name = safeStr(n.name, '').trim();
  if (!name || at <= 0) return null;
  return {
    id: safeNum(n.id, at),
    type: safeStr(n.type, 'study'),
    name: name,
    extra: safeStr(n.extra, ''),
    memo: safeStr(n.memo, ''),
    at: at,
    deducts: normalizeDeducts(n.deducts),
    done: n.done === true,                // 试卷：做完了没
    checked: n.checked === true,          // 试卷：检查了没
    fixed: n.fixed === true              // 试卷：改完订正了没
  };
}

/* 扣分表：只留「原因 + 分数」两条有效信息 */
function normalizeDeducts(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (d) {
    if (!d || typeof d !== 'object') return;
    const pts = safeNum(d.pts, 0);
    if (pts <= 0) return;
    out.push({ why: safeStr(d.why, ''), pts: pts });
  });
  return out;
}

function normalizeNotes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (n) {
    const note = normalizeNote(n);
    if (note) out.push(note);
  });
  return out;
}

/* 上厕所打断学习时，把学习这一段先存这里，回来接着学 */
function normalizePaused(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {
    name: safeStr(p.name, ''),
    sess: safeNum(p.sess, 0),
    est: safeNum(p.est, 0),
    endAt: safeNum(p.endAt, 0),        // 上一次学完的时刻，用来判断这回歇了多久
    later: !!p.later                   // 是「一会再写」停下的：这段等待算休息
  };
  // left 只在真算过的时候才带上：没有就沿用 est
  if (isFinite(Number(p.left))) out.left = safeNum(p.left, 0);
  return out;
}

/* 作业：老数据没有这条，缺省就是空列表；状态只认三个值 */
function normalizeHomework(h) {
  if (!h || typeof h !== 'object') return null;
  const title = safeStr(h.title, '').trim();
  const at = safeNum(h.at, 0);
  if (!title || at <= 0) return null;
  const status = HW_STATUS.indexOf(safeStr(h.status, 'todo')) >= 0 ? h.status : 'todo';
  const cat = safeStr(h.cat, '');
  // 从历史里补上来的作业记着原来那天（2026-12-18），渲染时靠它出括号；白名单不能漏
  const fromDay = /^\d{4}-\d{2}-\d{2}$/.test(safeStr(h.fromDay, '')) ? h.fromDay : '';
  // 每天自动塞的那条「回顾」带 auto 标记，靠它判断今天到底加过没有
  const auto = safeStr(h.auto, '') === 'review' ? 'review' : '';
  return {
    id: safeNum(h.id, at),
    title: title,
    subject: safeStr(h.subject, ''),
    status: status,
    missing: !!h.missing,
    cat: CAT_KEYS.indexOf(cat) >= 0 ? cat : '',   // 家长手动改过的科目分类，空 = 按关键词猜
    at: at,
    updated: safeNum(h.updated, at),
    fromDay: fromDay,
    auto: auto
  };
}

function normalizeHomeworks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (h) {
    const one = normalizeHomework(h);
    if (one) out.push(one);
  });
  return out;
}

/* 在校一天：时段 + 科目 + 内容，用作评估这一天的依据 */
function normalizeSchool(s) {
  if (!s || typeof s !== 'object') return null;
  const at = safeNum(s.at, 0);
  const what = safeStr(s.what, '').trim();
  const subject = safeStr(s.subject, '').trim();
  if (at <= 0 || (!what && !subject)) return null;
  return {
    id: safeNum(s.id, at),
    at: at,
    slot: SCHOOL_SLOTS.indexOf(safeStr(s.slot, '')) >= 0 ? s.slot : 'class',
    subject: subject,
    what: what
  };
}

function normalizeSchools(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (s) {
    const one = normalizeSchool(s);
    if (one) out.push(one);
  });
  return out;
}

/* 把任意一份 JSON（本地存档或导入的备份）整理成当前版本认识的形状 */
function normalizeState(data) {
  return {
    records: normalizeRecords(safeGet(data, 'records', [])),
    running: normalizeRunning(safeGet(data, 'running', null)),
    focus: normalizeFocus(safeGet(data, 'focus', null)),
    paused: normalizePaused(safeGet(data, 'paused', null)),
    notes: normalizeNotes(safeGet(data, 'notes', [])),
    homework: normalizeHomeworks(safeGet(data, 'homework', [])),
    mistakes: normalizeMistakes(safeGet(data, 'mistakes', [])),
    school: normalizeSchools(safeGet(data, 'school', [])),
    calendar: (safeGet(data, 'calendar', null) && typeof safeGet(data, 'calendar', null) === 'object') ? safeGet(data, 'calendar', null) : {},
    knowledge: normalizeKnowledge(safeGet(data, 'knowledge', null)),
    items: normalizeItems(safeGet(data, 'items', null)),
    sound: normalizeSound(safeGet(data, 'sound', null)),
    view: safeStr(data.view, 'kid') === 'parent' ? 'parent' : 'kid'
  };
}

/* 提示音：默认开，音量默认六成；关掉就彻底不出声（震动和提示条还在） */
function normalizeSound(data) {
  const s = (data && typeof data === 'object') ? data : {};
  const vol = Number(s.vol);
  return {
    on: s.on !== false,
    vol: isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.6
  };
}

/* 学习项目库：家长起过的任务名留在这里，明天、下周还能直接点，
   按 name 去重、按最后一次使用排序，最多 ITEM_MAX 条 */
function normalizeItems(data) {
  if (!Array.isArray(data)) return [];
  const seen = {};
  const out = [];
  data.forEach(function (raw) {
    const name = String(safeGet(raw, 'name', '') || '').trim().slice(0, 40);
    if (!name || seen[name]) return;
    seen[name] = true;
    const cat = String(safeGet(raw, 'cat', '') || '');
    out.push({
      name: name,
      cat: CAT_KEYS.indexOf(cat) >= 0 ? cat : '',
      at: Number(safeGet(raw, 'at', 0)) || 0,
      n: Math.max(1, Number(safeGet(raw, 'n', 1)) || 1)
    });
  });
  out.sort(function (a, b) { return a.at - b.at; });
  // 条数没超就保持原顺序（别为了排序把存盘的形状改掉，导出比对时才干净）
  return out.length > ITEM_MAX ? out.slice(out.length - ITEM_MAX) : out;
}

/* 知识点掌握度：{ kpId: { level, streak, lastAt, pass, fail, log[] } }，坏了就丢掉这一条
   （DRILLS_FOR_KEEP 在文件开头声明，见 loadState 之前） */

function normalizeKnowledge(data) {
  const out = {};
  if (!data || typeof data !== 'object') return out;
  Object.keys(data).forEach(function (id) {
    const raw = data[id];
    if (!raw || typeof raw !== 'object') return;
    const level = Number(raw.level);
    const one = {
      level: isFinite(level) ? Math.max(0, Math.min(3, Math.round(level))) : 0,
      streak: Math.max(0, Number(raw.streak) || 0),
      lastAt: Number(raw.lastAt) || 0,
      pass: Math.max(0, Number(raw.pass) || 0),
      fail: Math.max(0, Number(raw.fail) || 0),
      log: Array.isArray(raw.log) ? raw.log.slice(-50) : []
    };
    // 这几项以前没被保留，一刷新就丢：下次复习时间、常错字句、古诗四项练法
    if (raw.nextAt) one.nextAt = Number(raw.nextAt) || 0;
    if (raw.chars && typeof raw.chars === 'object') one.chars = raw.chars;
    if (raw.segs && typeof raw.segs === 'object') one.segs = raw.segs;
    if (raw.drill && typeof raw.drill === 'object') {
      const d = {};
      DRILLS_FOR_KEEP.forEach(function (k) {
        const n = Number(raw.drill[k]) || 0;
        if (n > 0) d[k] = Math.max(0, Math.min(3, Math.round(n)));
      });
      one.drill = d;
      if (raw.drillAt) one.drillAt = Number(raw.drillAt) || 0;
    }
    out[id] = one;
  });
  return out;
}

function loadState() {
  const empty = { records: [], running: null, focus: null, paused: null, notes: [], homework: [], mistakes: [], school: [], calendar: {}, knowledge: {}, items: [], sound: { on: true, vol: 0.6 }, view: 'kid' };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return empty;
    return normalizeState(data);
  } catch (e) {
    console.warn(T.logLoadFailed, e);
    return empty;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    localStorage.setItem(LOCAL_AT_KEY, String(Date.now()));
  } catch (e) {
    console.warn(T.logSaveFailed, e);
  }
  cloudTouch();       // 本机先落盘，再慢慢往云端推；推不上去也不耽误用
}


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

/** 把增量发出去。一批成功就推进快照，失败就原样留着下次重来。 */
async function cloudFlush() {
  if (!cloudReady() || cloudBusy) return false;
  cloudBusy = true;
  try {
    const ops = cloudOps();

    const upByTable = {};
    ops.upserts.forEach(function (u) { (upByTable[u.table] = upByTable[u.table] || []).push(u); });
    for (const table of Object.keys(upByTable)) {
      const list = upByTable[table];
      await cloud.upsert(table, list.map(function (u) { return u.row; }));
      list.forEach(function (u) { cloudSnap[table][u.key] = u.fp; });
      snapSave();
    }

    const delByTable = {};
    ops.deletes.forEach(function (d) { (delByTable[d.table] = delByTable[d.table] || []).push(d.key); });
    for (const table of Object.keys(delByTable)) {
      await cloud.softDelete(table, delByTable[table]);
      delByTable[table].forEach(function (k) { delete cloudSnap[table][k]; });
      snapSave();
    }

    cloudLastAt = Date.now();
    cloudErr = '';
    return true;
  } catch (e) {
    cloudErr = String((e && e.message) || e);
    return false;          // 断网、令牌过期都走这里，本地数据一个不丢
  } finally {
    cloudBusy = false;
  }
}

/** 拉回来的行刚进本地，标成「已同步」，否则下一轮会原样再推一遍 */
function cloudMarkClean(incoming) {
  const rows = WGCloud.rowsFromState(state);      // 合并后的状态，指纹才和推送时算的一致
  WGCloud.TABLES.forEach(function (table) {
    const col = WGCloud.keyColumn(table);
    const hit = {};
    (incoming[table] || []).forEach(function (row) { hit[String(row[col])] = true; });

    const snap = cloudSnap[table] || (cloudSnap[table] = {});
    (rows[table] || []).forEach(function (row) {
      const key = String(row[col]);
      if (hit[key]) snap[key] = cloudFingerprint(row);
    });

    // 被别的设备删掉的行，本地也删了，快照里一起清掉
    (incoming[table] || []).forEach(function (row) {
      if (row.deleted_at) delete snap[String(row[col])];
    });
  });
  snapSave();
}

/**
 * 一次完整对账，顺序很关键：先推后拉。
 * 反过来的话，本机离线期间记的东西还没上去，就会被服务器上那份旧的盖掉。
 */
async function cloudSync() {
  if (!cloudReady()) return false;

  try {
    await cloud.ensureToken();
  } catch (e) {
    cloudErr = String((e && e.message) || e);
    return false;
  }

  await cloudFlush();          // 本机独有的、离线攒的，先上去

  try {
    const rows = await cloud.pull(cloud.watermark());
    let maxAt = 0;
    Object.keys(rows).forEach(function (table) {
      (rows[table] || []).forEach(function (row) {
        const t = Date.parse(row.updated_at);
        if (isFinite(t) && t > maxAt) maxAt = t;
      });
    });

    WGCloud.mergeIntoState(state, rows);
    cloudMarkClean(rows);
    if (maxAt) cloud.setWatermark(new Date(maxAt).toISOString());

    persistLocal(state);
    renderAll();
  } catch (e) {
    cloudErr = String((e && e.message) || e);
  }

  await cloudFlush();          // 拉完发现本机还多出来的，再补一次
  return true;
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
 * 数据仓会验证：没登录就调 /api/info、/api/state 一律 401。
 * 所以页面先问一句，要令牌就要令牌 —— 输了密码、后台认了，才放页面去同步。
 * 从 GitHub Pages 打开（后面没有数据仓）时问不到 401，就照旧纯本机用，不打扰。
 */
const TOKEN_KEY = 'wengu_token_v1';
let hubToken = '';
try { hubToken = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
let gateOpen = false;

function tokenSave(t) {
  hubToken = t || '';
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch (e) {}
}

/** 所有要进后台的请求都走这里：自动带上令牌，401 就清令牌并弹登录框 */
async function hubFetch(path, opts) {
  const o = Object.assign({ cache: 'no-store' }, opts || {});
  o.headers = Object.assign({}, o.headers || {});
  if (hubToken) o.headers.Authorization = 'Bearer ' + hubToken;
  const r = await fetch(path, o);
  if (r.status === 401) {
    tokenSave('');
    hubOn = false;
    if (!gateOpen) openGate(T.gateExpired);
  }
  return r;
}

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

  snapLoad();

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
 * 页面本身也是主机发出来的：Win10 一关机，连 index.html 都拿不到，本机数据再多也进不了 App。
 * sw.js 把外壳存一份，装过之后主机没开也能打开、能记录，主机回来再由 hubSync 合并上去。
 * 只在安全上下文（https / localhost / 127.0.0.1）里注册：局域网 http 下浏览器不允许，
 * 注册必然失败，这里静默跳过，不影响原来怎么用。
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

/* ===================== 局域网数据仓（Win10 当主机） =====================
 * 浏览器碰不到 \\主机\共享 这种网络路径，所以由 Win10 上的独立后端（G:\workspace\WebGu-API）读写文件，
 * 页面只管跟它要数据、往里存。手机、iPad、另一台电脑打开 http://<主机IP>:8766 就是同一份。
 * 从 GitHub Pages 打开时没有 /api/info，检测失败，这个模块整体不启用。
 */
const HUB_PUSH_DELAY = 800;   // 连着操作时合并成一次写入
const HUB_RETRY_MS = 45000;   // 主机睡着了之后，每隔这么久问一次它回来没有

let hubOn = false;       // 这个页面接上了数据仓没有
let hubSeen = false;     // 这个地址后面确实有数据仓（连通过一次，才值得反复重试）
let hubDirty = false;    // 有改动还没写进数据仓（主机不在时先攒着）
let hubRetryTimer = 0;
let hubRev = 0;          // 服务器上的版本号，写回时带上，避免两台设备互相写旧版本
let hubAt = 0;           // 服务器上那份的最后保存时间
let hubInfo = null;      // /api/info 的结果，管理页要显示文件在哪
let hubTimer = 0;
let hubErr = '';

/* 「连上过」和「服务器那份存到什么时候」都记在本机：
   不然主机没开的时候一刷新，就不知道哪些已经传上去了，会把老记录也当成没传的 */
const HUB_AT_KEY = 'wengu_hub_at_v1';
const HUB_SEEN_KEY = 'wengu_hub_seen_v1';

function hubRememberSeen() {
  hubSeen = true;
  try { localStorage.setItem(HUB_SEEN_KEY, '1'); } catch (e) {}
}

function hubRememberAt(t) {
  hubAt = Number(t) || 0;
  try { localStorage.setItem(HUB_AT_KEY, String(hubAt)); } catch (e) {}
}

try {
  hubAt = Number(localStorage.getItem(HUB_AT_KEY)) || 0;
  hubSeen = localStorage.getItem(HUB_SEEN_KEY) === '1';
} catch (e) {}

function localSavedAt() {
  let t = 0;
  try { t = Number(localStorage.getItem(LOCAL_AT_KEY)) || 0; } catch (e) {}
  return t;
}

function hasLocalData() {
  return admLen(state.records) > 0 || admLen(state.homework) > 0 || admLen(state.school) > 0;
}

/** 认一下这个地址后面是不是温故的数据仓 */
function hubDetect() {
  return hubFetch('/api/info')
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (info) {
      if (!info || info.app !== 'WenGu') return false;
      hubInfo = info;
      hubRev = Number(info.rev) || 0;
      hubOn = true;
      hubRememberSeen();
      // 空库的 savedAt 是 0：这时候本机记录都应该算「还没传」
      hubAt = Number(info.savedAt) || 0;
      try { localStorage.setItem(HUB_AT_KEY, String(hubAt)); } catch (e) {}
      hubErr = '';
      applyEnvTag(info);
      envAdoptDefault(info);
      return true;
    })
    .catch(function () { return false; });
}

/** 连的是测试环境（data\test 那个库）就在页顶挂条黄带：这里写的东西不进真实记录 */
function applyEnvTag(info) {
  const tag = document.getElementById('envTag');
  const isTest = !!(info && info.env === 'test');
  document.body.classList.toggle('env-test', isTest);
  if (!tag) return;
  tag.hidden = !isTest;
  if (isTest) tag.textContent = T.envTest + (info.dataDir ? ' · ' + info.dataDir : '');
}

/* ===== UAT / PROD 两个库 =====
 * 后台一个进程管两份数据（data\test\ 是 UAT，data\ 是 PROD），切的时候只换它指向的文件，不用重启。
 * 默认 UAT：这台设备还没选过的时候，一接上就把它切到测试库，别拿真数据练手。
 */
const ENV_KEY = 'wengu_env_v1';
let hubEnv = 'test';
let envDefaultDone = false;
try { hubEnv = localStorage.getItem(ENV_KEY) === 'prod' ? 'prod' : 'test'; } catch (e) {}

function envRemember(env) {
  hubEnv = env === 'prod' ? 'prod' : 'test';
  try { localStorage.setItem(ENV_KEY, hubEnv); } catch (e) {}
}

async function envSwitch(env) {
  if (!hubOn) {
    const ok = await hubDetect();
    if (!ok) { toast(T.envSwitchNoHub); return false; }
  }
  try {
    const r = await hubFetch('/api/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ env: env })
    });
    if (!r.ok) { toast(T.envSwitchFail); return false; }
    const j = await r.json();
    if (j.token) tokenSave(j.token);        // 换库以后旧令牌不作数，后台当场又发了一个
    envRemember(j.env || env);
    hubInfo = j.info || null;
    hubRev = 0;
    // 换了库，「服务器存到哪一刻」这一条也得重记，不然待同步的标会算错
    try { localStorage.removeItem(HUB_AT_KEY); localStorage.removeItem(HUB_SEEN_KEY); } catch (e) {}
    hubAt = 0;
    hubSeen = true;
    applyEnvTag(hubInfo || { env: hubEnv });
    toast(tpl(T.envSwitched, { name: (j.info && j.info.envLabel) || env }));
    renderHubBox();
    renderAdmin();
    await hubSync();
    return true;
  } catch (e) {
    toast(T.envSwitchFail);
    return false;
  }
}

/* 第一次连上：本机没记过选哪个，就按默认 UAT 切过去（只做一次） */
async function envAdoptDefault(info) {
  if (envDefaultDone || !info) return;
  envDefaultDone = true;
  let stored = '';
  try { stored = localStorage.getItem(ENV_KEY) || ''; } catch (e) {}
  if (stored) { envRemember(stored); return; }
  envRemember('test');
  if (info.env !== 'test') await envSwitch('test');
}

/* 把内存里这份直接落到本机缓存，不走 saveState()，免得又触发一次往数据仓推送 */
function persistLocal(json) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(json));
    localStorage.setItem(LOCAL_AT_KEY, String(hubAt || Date.now()));
  } catch (e) {}
}

/** 启动时对一次账：服务器上更新就拉下来，本地更新（或者第一次）就推上去 */
async function hubSync() {
  if (!hubOn) return;

  // 主机不在的时候记过东西：这份是本地最新的，先推上去，别被服务器上的旧数据盖掉
  if (hubDirty) {
    const ok = await hubPush(true);
    if (ok) toast(T.hubBack);
    return;
  }

  let remote = null;
  try {
    const r = await hubFetch('/api/state');
    if (r.ok) remote = await r.json();
  } catch (e) {
    return;
  }
  const rAt = Number(remote && remote.savedAt) || 0;
  const rData = remote && remote.data;

  if (rData && (!hasLocalData() || rAt > localSavedAt())) {
    // 关键：拉下来的时候不能整包替换。这台设备离线期间记的东西，服务器上没有，
    // 直接覆盖就等于把本地那几条抹了。改成「并」，本机独有的留着，再补推回服务器。
    const incoming = normalizeState(rData);
    const merged = hasLocalData() ? mergeLocalIntoServer(incoming, state) : incoming;
    const changed = stableStr(merged) !== stableStr(incoming);

    state = merged;
    hubRev = Number(remote.rev) || hubRev;
    hubRememberAt(rAt || Date.now());
    persistLocal(state);
    renderAll();
    toast(changed ? T.hubPulledMerged : T.hubPulled);
    if (changed) await hubPush(true);   // 把本机独有的那几条补回数据仓
    maybeAskSync();
    return;
  }

  await hubPush(true);
  maybeAskSync();                       // 对完账还剩下没上去的，问一句要不要现在同步
}

/* ===== 把本机缓存同步进数据仓 =====
 * 有的设备（iPad、手机）可能先离线记了几天才连上 Win10，如果按「谁新留谁」整包覆盖，
 * 两边的记录就互相盖掉。同步时先读服务器那份，把两边的记录并起来再整包写回：
 * 同一条只留一份，各自独有的都保留。手动按钮和自动对账都走这一套。 */

/* 学习项目库按名字去重，次数取大的、时间取新的 */
function mergeItemsByName(a, b) {
  const out = (a || []).slice();
  (b || []).forEach(function (it) {
    if (!it || !it.name) return;
    const i = out.findIndex(function (o) { return o && o.name === it.name; });
    if (i < 0) { out.push(it); return; }
    const o = out[i];
    out[i] = {
      name: o.name,
      cat: o.cat || it.cat || '',
      at: Math.max(safeNum(o.at, 0), safeNum(it.at, 0)),
      n: Math.max(safeNum(o.n, 1), safeNum(it.n, 1))
    };
  });
  return out;
}

/* 知识点掌握度：同一项取等级高的，同等级取复习得更晚的 */
function mergeKnowledgeMaps(a, b) {
  const out = Object.assign({}, a || {});
  Object.keys(b || {}).forEach(function (k) {
    const mine = b[k];
    if (!mine) return;
    const theirs = out[k];
    if (!theirs) { out[k] = mine; return; }
    const lvA = safeNum(theirs.level, 0), lvB = safeNum(mine.level, 0);
    const atA = safeNum(theirs.lastAt, 0), atB = safeNum(mine.lastAt, 0);
    if (lvB > lvA || (lvB === lvA && atB > atA)) out[k] = mine;
  });
  return out;
}

/* 正在跑的那件事取开始得晚的那份，别因为合并把当前的计时抹掉 */
function laterOne(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return safeNum(b.start, 0) >= safeNum(a.start, 0) ? b : a;
}

function mergeLocalIntoServer(remoteData, localData) {
  const remote = normalizeState(remoteData || {});
  const mine = normalizeState(localData || {});

  remote.records = mergeById(remote.records, mine.records, 'end');
  remote.notes = mergeById(remote.notes, mine.notes, 'at');
  remote.homework = mergeById(remote.homework, mine.homework, 'at');
  remote.school = mergeById(remote.school, mine.school, 'at');
  remote.mistakes = mergeById(remote.mistakes, mine.mistakes, 'at');
  remote.items = mergeItemsByName(remote.items, mine.items);
  remote.knowledge = mergeKnowledgeMaps(remote.knowledge, mine.knowledge);
  remote.calendar = Object.assign({}, remote.calendar || {}, mine.calendar || {});
  remote.running = laterOne(remote.running, mine.running);
  remote.focus = laterOne(remote.focus, mine.focus);
  remote.paused = laterOne(remote.paused, mine.paused);
  if (mine.sound) remote.sound = mine.sound;    // 声音开关跟着点按钮的这台设备
  return normalizeState(remote);
}

async function uploadLocalToServer() {
  if (!hubOn || !hubToken) { toast(T.admUploadNoHub); return false; }

  let remote = null;
  try {
    const r = await hubFetch('/api/state');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    remote = await r.json();
  } catch (e) {
    toast(T.admUploadFail);
    return false;
  }

  const localN = (state.records || []).length;
  const remoteN = ((remote && remote.data && remote.data.records) || []).length;
  const merged = mergeLocalIntoServer(remote && remote.data, state);

  try {
    const r2 = await hubFetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rev: Number(remote && remote.rev) || hubRev,
        savedAt: Date.now(),
        data: merged
      })
    });
    if (!r2.ok) throw new Error('HTTP ' + r2.status);
    const j = await r2.json();
    hubRev = Number(j.rev) || hubRev;
    hubRememberAt(Number(j.savedAt) || Date.now());
    hubDirty = false;
    hubErr = '';

    state = normalizeState(merged);
    persistLocal(state);
    hideSyncBar();

    renderAll();
    renderAdmin();
    toast(tpl(T.admUploadOk, { a: localN, b: remoteN, c: (state.records || []).length, rev: hubRev }));
    return true;
  } catch (e) {
    toast(T.admUploadFail);
    return false;
  }
}

/* 平时也能点：现在就是把攒下的改动立刻推上去（推的是增量，点了不会重复写） */
function onUploadBtn() {
  const btn = document.getElementById('admUpload');
  if (!btn || btn.disabled) return;

  btn.disabled = true;
  btn.textContent = T.admUploadDoing;
  cloudSync().then(function (ok) {
    btn.disabled = false;
    btn.textContent = T.admUploadBtn;
    renderHubBox();
    toast(ok ? T.cloudSynced : T.admUploadFail);
  });
}

/* ===================== 存完顺手问一句：本机这些还没进数据仓，同步吗 =====================
 * 离线记的、上次推送失败攒下的，只要攒着东西，存完就在底部摆一条问一句。
 * 「先等等」之后 10 分钟内不再烦她；同步成功或推上去了就自己收掉。
 */
const SYNC_MUTE_MS = 10 * 60 * 1000;
let syncMuteUntil = 0;

/* 数据仓那份之后又记了几条（没有基准时间就当全部没传）；正在学的这一段也算 */
function unsyncedCount() {
  const at = safeNum(hubAt, 0);
  const list = state.records || [];
  if (!at) return list.length;
  let n = list.filter(function (r) {
    return safeNum(r.end, 0) > at || safeNum(r.start, 0) > at;
  }).length;
  const f = state.focus;
  if (f && f.phase === 'work' && safeNum(f.start, 0) > at) n += 1;
  return n;
}

/* 这条还没进数据仓：在服务器那份之后记的，记录里挂一个「待同步」标；推上去自己就没了 */
function isPendingRec(r) {
  if (!hubSeen || !hubAt) return false;
  return safeNum(r.end, 0) > hubAt || safeNum(r.start, 0) > hubAt;
}

/* 本机确实有东西没进数据仓：推送失败攒下的，或者数据仓那份之后又记了东西 */
function hasUnsyncedLocal() {
  if (!hubSeen) return false;                 // 这个地址后面没有数据仓，问了也没用
  if (hubDirty) return true;                  // 有一次没推上去，手上这批就还没进数据仓
  return unsyncedCount() > 0;
}

function hideSyncBar() {
  const bar = document.getElementById('syncBar');
  if (bar) bar.hidden = true;
}

/* saveState() 之后叫一下：有攒着的东西就问，已经摆着的不重复问 */
function maybeAskSync() {
  const bar = document.getElementById('syncBar');
  if (!bar) return;
  if (!hubSeen || !hubToken || !hasUnsyncedLocal()) { bar.hidden = true; return; }
  if (!bar.hidden) return;
  if (Date.now() < syncMuteUntil) return;

  const n = unsyncedCount();
  const txt = document.getElementById('syncBarTxt');
  if (txt) txt.textContent = n > 0 ? tpl(T.syncAskCount, { n: n }) : T.syncAskNoCount;
  bar.hidden = false;
}

/* 主机这会儿可能没开：先认一下地址，认到了再合并上传 */
async function syncFromBar() {
  if (!hubOn) {
    const ok = await hubDetect();
    if (!ok) return false;
  }
  return uploadLocalToServer();
}

function initSyncBar() {
  const go = document.getElementById('syncBarGo');
  const later = document.getElementById('syncBarLater');
  if (!go || !later) return;

  go.addEventListener('click', function () {
    if (go.disabled) return;
    go.disabled = true;
    go.textContent = T.admUploadDoing;
    Promise.resolve(syncFromBar()).then(function (ok) {
      go.disabled = false;
      go.textContent = T.syncAskBtn;
      hideSyncBar();
      if (!ok) syncMuteUntil = Date.now() + SYNC_MUTE_MS;   // 这一次没成，先别追着问
    });
  });

  later.addEventListener('click', function () {
    syncMuteUntil = Date.now() + SYNC_MUTE_MS;
    hideSyncBar();
  });
}

/** 往数据仓写一份；immediate=false 时按 0.8 秒合并 */
async function hubPush(immediate) {
  if (!hubOn) return false;
  clearTimeout(hubTimer);
  if (!immediate) {
    hubTimer = setTimeout(function () { hubPush(true); }, HUB_PUSH_DELAY);
    return true;
  }
  const hadPending = unsyncedCount() > 0;   // 推之前有没有挂着「待同步」的记录
  try {
    const r = await hubFetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rev: hubRev, savedAt: Date.now(), data: state }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    hubRev = Number(j.rev) || hubRev;
    hubRememberAt(Number(j.savedAt) || Date.now());
    hubErr = '';
    hubDirty = false;
    hideSyncBar();
    if (hadPending) renderAll();     // 记录里那些「待同步」标该撤掉了
    if (isAdminOpen()) renderAdmin();
    return true;
  } catch (e) {
    // 主机睡了、服务关了：安静降级成本机存储，等它回来自动补推
    hubErr = (e && e.message) ? e.message : String(e);
    hubOn = false;
    hubDirty = true;
    scheduleHubRetry();
    maybeAskSync();               // 刚存的这批没上去，问一句要不要手动同步
    if (isAdminOpen()) renderAdmin();
    return false;
  }
}

/** 主机可能回来了：过一会儿再问一次（只在确实连通过的数据仓地址上试） */
function scheduleHubRetry() {
  if (hubRetryTimer) return;
  hubRetryTimer = setTimeout(function () {
    hubRetryTimer = 0;
    hubRetry();
  }, HUB_RETRY_MS);
}

async function hubRetry() {
  if (hubOn) {
    if (hubDirty) hubPush(true);
    return;
  }
  if (!hubSeen) return;          // GitHub Pages 那种地址后面根本没有数据仓，别白折腾
  const ok = await hubDetect();
  if (!ok) { scheduleHubRetry(); return; }
  await hubSync();               // 回来了：本地有攒着的就推，否则对一次账
  if (isAdminOpen()) renderAdmin();
}

// 屏幕重新点亮、网络恢复时马上试一次，不必等满 45 秒
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') hubRetry();
});
window.addEventListener('online', function () { hubRetry(); });
window.addEventListener('focus', function () { hubRetry(); });

/* 环境那一格：两个圆点单选，点哪个后台就切到哪个库 */
function envPickHtml(info) {
  const env = (info && info.env) || hubEnv || 'test';
  function one(id, label) {
    return '<button type="button" class="env-opt' + (env === id ? ' on' : '') + '" data-env="' + id + '">' +
      '<span class="env-dot" aria-hidden="true"></span>' + esc(label) + '</button>';
  }
  return '<span class="env-pick">' + one('test', 'UAT') + one('prod', 'PROD') + '</span>';
}

/** 把「数据存在哪」那块画出来 */
function renderHubBox() {
  const rows = document.getElementById('admHubRows');
  const badge = document.getElementById('admHubBadge');
  const tip = document.getElementById('admHubTip');
  if (!rows || !badge || !tip) return;

  if (!cloud.enabled) {
    badge.textContent = T.admHubOffBadge;
    badge.className = 'adm-badge no';
    rows.innerHTML = admRow(T.admRowPage, esc(location.origin + location.pathname));
    tip.textContent = T.admCloudUnset;
    return;
  }

  const s = cloud.session() || {};
  const pending = cloudReady() ? cloudOps() : { upserts: [], deletes: [] };
  const waiting = pending.upserts.length + pending.deletes.length;

  badge.textContent = cloudReady() ? (waiting ? T.admHubWaitBadge : T.admHubOn) : T.admHubOffBadge;
  badge.className = 'adm-badge ' + (cloudReady() ? 'on' : 'no');

  rows.innerHTML =
    admRow(T.admCloudRowProject, '<code>' + esc(cloudHost()) + '</code>') +
    admRow(T.admCloudRowUser, esc(s.email || '—')) +
    admRow(T.admCloudRowAt, esc(cloudLastAt ? fmtStamp(cloudLastAt) : '—')) +
    admRow(T.admCloudRowWait, esc(String(waiting) + ' ' + T.admCloudRowWaitUnit)) +
    (cloudErr ? '<span class="adm-warn">' + esc(tpl(T.admWriteFail, { msg: cloudErr })) + '</span>' : '');

  tip.textContent = cloudReady() ? T.admCloudTip : T.admCloudOff;
}

function cloudHost() {
  const url = (CFG.cloud && CFG.cloud.url) || '';
  return url ? url.replace(/^https?:\/\//, '') : '—';
}

/** 重新问一次服务器：备份数、体积这些会变，管理页每打开一次就刷新一遍 */
function refreshHubInfo() {
  if (!hubOn) return;
  hubFetch('/api/info')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (info) {
      if (!info || info.app !== 'WenGu') return;
      hubInfo = info;
      hubRev = Number(info.rev) || hubRev;
      hubAt = Number(info.savedAt) || hubAt;
      applyEnvTag(info);
      renderHubBox();
    })
    .catch(function () {});
}

/* ===================== 工具 ===================== */
const pad = function (n) { return n < 10 ? '0' + n : '' + n; };

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fmtClock(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
}

function fmtDur(sec) {
  const U = CFG.unit;
  if (sec < 60) return sec + U.second;
  const m = Math.round(sec / 60);
  if (m < 60) return m + U.minute;
  return Math.floor(m / 60) + U.hour + (m % 60) + U.minute;
}

function fmtHM(ts) {
  const d = new Date(ts);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function todayKey() { return dayKey(Date.now()); }

function todayRecords() {
  const k = todayKey();
  return state.records.filter(function (r) { return dayKey(r.start) === k; });
}

function sumBy(records, key) {
  let sec = 0;
  records.forEach(function (r) { if (r.key === key) sec += r.seconds; });
  return sec;
}

/* ===================== 记录写入 ===================== */
function pushRecord(key, start, end, name, extra) {
  const seconds = Math.round((end - start) / 1000);
  if (seconds < CFG.timing.minRecordSec) return;   // 太碎的片段不记，避免刷屏
  const rec = { id: end, key: key, start: start, end: end, seconds: seconds };
  if (name) rec.name = name;
  if (extra) {
    Object.keys(extra).forEach(function (k) {
      if (extra[k] !== undefined) rec[k] = extra[k];
    });
  }
  state.records.push(rec);
}

/* ===================== 渲染 ===================== */
/* 造一个活动按钮：wide 是学习那种大卡，其余是迷你按钮 */
function makeActBtn(a) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'act' + (a.wide ? ' wide' : ' mini');
  btn.dataset.key = a.key;
  btn.style.setProperty('--main', a.main);
  btn.style.setProperty('--tint', a.tint);
  if (a.grad) {
    btn.style.setProperty('--ga', a.grad[0]);
    btn.style.setProperty('--gb', a.grad[1]);
  }

  let html = '<span class="ico">' + a.ico + '</span>' +
    '<span class="texts">' +
      '<span class="name">' + a.label + '</span>' +
      '<span class="sub" data-sub="' + a.key + '"></span>' +
    '</span>';

  if (a.pomodoro) html += '<span class="clock" data-clock></span>';

  btn.innerHTML = html;
  btn.addEventListener('click', function () { onActClick(a.key); });
  return btn;
}

function buildGrid() {
  const grid = document.getElementById('grid');

  // 学习独占第一行（学习区），其余活动收成一排迷你按钮
  const ordered = ACTS.slice().sort(function (a, b) {
    return (b.wide ? 1 : 0) - (a.wide ? 1 : 0);
  });

  ordered.forEach(function (a) {
    const el = a.wide ? buildStudyArea(a) : makeActBtn(a);
    grid.appendChild(el);
  });
  syncWindows(Date.now());
}

/* 学习区：上半是主按钮，下半是原来浮层里的命名表单，点一下就展开 */
function buildStudyArea(a) {
  const sec = document.createElement('section');
  sec.className = 'act wide study-area';
  sec.id = 'studyArea';
  sec.dataset.key = a.key;
  sec.style.setProperty('--main', a.main);
  sec.style.setProperty('--tint', a.tint);
  if (a.grad) {
    sec.style.setProperty('--ga', a.grad[0]);
    sec.style.setProperty('--gb', a.grad[1]);
  }

  sec.innerHTML =
    '<div class="study-head">' +
      '<button class="study-toggle" id="studyToggle" type="button">' +
        '<span class="ico">' + a.ico + '</span>' +
        '<span class="texts">' +
          '<span class="name">' + a.label + '</span>' +
        '</span>' +
      '</button>' +
      '<button class="study-hist" id="studyHist" type="button" aria-pressed="false"></button>' +
    '</div>' +
    '<button class="study-review" id="studyReview" type="button" hidden></button>' +
    '<div class="study-form" id="studyForm">' +
      '<div class="chip-groups" id="chips"></div>' +
      '<div class="hist-hw" id="histHw" hidden></div>' +
      '<div class="chips chips-line" id="ocrChips"></div>' +
      '<div class="est-row">' +
        '<span class="est-label" data-s="text.estLabel"></span>' +
        '<div class="est-opts" id="estOpts"></div>' +
      '</div>' +
      '<div class="parts-box" id="partsBox" hidden>' +
        '<button class="parts-toggle" id="partsToggle" type="button" aria-expanded="false" aria-controls="partList">' +
          '<span data-s="text.partsTitle"></span>' +
          '<span class="parts-arrow" aria-hidden="true">▾</span>' +
        '</button>' +
        '<div class="parts" id="partList" hidden></div>' +
      '</div>' +
      '<div class="parent" id="parent">' +
        '<button class="parent-head" id="parentToggle" type="button" aria-expanded="false" aria-controls="parentBody">' +
          '<span class="parent-title" data-s="text.parentPanel"></span>' +
          '<span class="parent-lock" id="parentLock"></span>' +
          '<span class="parent-arrow" aria-hidden="true">⌄</span>' +
        '</button>' +
        '<div class="parent-body" id="parentBody" hidden>' +
          '<div class="study-row">' +
            '<textarea class="form-input study-input" id="nameInput" rows="1" data-s-attr="placeholder" data-s="text.placeholder"></textarea>' +
            '<button class="study-ico" id="photoBtn" type="button" data-s-attr="aria-label" data-s="text.photoBtn">📷</button>' +
            '<button class="study-ico" id="micBtn" type="button" hidden data-s-attr="aria-label" data-s="text.micBtn">🎤</button>' +
            '<input type="file" id="photoInput" accept="image/*" capture="environment" hidden>' +
          '</div>' +
          '<span class="study-hint" id="nameHint"></span>' +
          '<div class="habit-grid" id="habitGrid"></div>' +
          '<div class="cut-row">' +
            '<input class="cut-input" id="cutMin" type="number" min="1" max="600" step="1" inputmode="numeric" data-s-attr="placeholder" data-s="text.cutMinPh">' +
            '<span class="cut-unit" data-s="text.cutUnit"></span>' +
            '<input class="cut-input cut-memo" id="cutMemo" type="text" maxlength="20" data-s-attr="placeholder" data-s="text.cutMemo">' +
            '<button class="cut-btn" id="cutBtn" type="button" data-s="text.cutBtn"></button>' +
          '</div>' +
          '<div class="sound-row">' +
            '<button class="sound-btn" id="soundBtn" type="button" data-on="1"></button>' +
            '<span class="sound-tip" data-s="text.eyeEveryTip"></span>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

  applyStatics(sec);
  sec.querySelector('#studyToggle').addEventListener('click', function () { onActClick(a.key); });
  sec.querySelector('#partsToggle').addEventListener('click', function (e) {
    e.stopPropagation();
    setPartsOpen(!partsOpen);
  });
  return sec;
}

/* 吃饭拆成早饭/午饭/晚饭：每个按钮在配置里带 when: [起, 止) 小时窗口，
   时间越界就藏起来，另外两个同理，所以屏幕上永远只出现一顿饭 */
function inWindow(a, now) {
  if (!a.when) return true;
  const d = new Date(now);
  const h = d.getHours() + d.getMinutes() / 60;
  const from = a.when[0];
  const to = a.when[1];
  return from <= to ? (h >= from && h < to) : (h >= from || h < to);
}

// 可见集合变了才动 DOM，避免每秒重排
let winSig = '';
function syncWindows(now) {
  const on = BTNS.filter(function (a) {
    // 正在计时的那个按钮即使出了时段也要留着，不然停不掉
    return inWindow(a, now) || (!!state.running && state.running.key === a.key);
  }).map(function (a) { return a.key; });
  const sig = on.join(',');
  if (sig === winSig) return;
  winSig = sig;

  BTNS.forEach(function (a) {
    const btn = document.querySelector('.act[data-key="' + a.key + '"]');
    if (!btn) return;
    btn.hidden = on.indexOf(a.key) < 0;
  });

  // 迷你按钮排成一行：列数跟着"当前可见几个"走。
  // 写死列数迟早会和 ACTS 对不上——现在有 7 个可见，多一个就掉到第二行。
  const grid = document.getElementById('grid');
  if (grid) {
    const visible = grid.querySelectorAll('.act.mini:not([hidden])').length;
    if (visible > 0) grid.style.setProperty('--act-cols', String(visible));
  }
}

/* 娱乐区：默认由家长藏着；展开状态记在 localStorage */
function setFunOpen(open) {
  const body = document.getElementById('funBody');
  const btn = document.getElementById('funToggle');
  document.getElementById('fun').classList.toggle('open', open);
  body.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  localStorage.setItem(FUN_KEY, open ? '1' : '0');
}

function toggleFun() {
  setFunOpen(document.getElementById('funBody').hidden);
}

/* 家长允许显示娱乐区没有：默认不给，只有家长视图能切 */
const FUN_SHOW_KEY = 'wengu_fun_show';

function funShown() {
  return localStorage.getItem(FUN_SHOW_KEY) === '1';
}

function applyFunShow() {
  const box = document.getElementById('fun');
  const swap = document.getElementById('funSwap');
  const head = document.getElementById('funToggle');
  const body = document.getElementById('funBody');
  const btn = document.getElementById('funSwapBtn');
  const tip = document.getElementById('funSwapTip');
  if (!box || !swap || !head || !body) return;

  const shown = funShown();
  const kid = isKid();
  const open = shown && localStorage.getItem(FUN_KEY) === '1';

  // 孩子视图 + 没开放 → 整块消失，孩子看不到入口
  box.hidden = !shown && kid;
  if (box.hidden) return;

  swap.hidden = kid;              // 开关只给家长
  head.hidden = !shown;           // 没开放时只剩开关那一行
  body.hidden = !open;
  box.classList.toggle('open', open);

  if (tip) { tip.textContent = shown ? '' : T.funHiddenTip; tip.hidden = shown; }
  if (btn) btn.textContent = shown ? T.funHide : T.funShow;
}

function toggleFunShow() {
  if (isKid()) { toast(T.modeLocked); return; }
  const next = !funShown();
  localStorage.setItem(FUN_SHOW_KEY, next ? '1' : '0');
  if (next) setFunOpen(true);     // 放出来就顺手展开，直接能点
  applyFunShow();
  toast(next ? T.funShownToast : T.funHiddenToast);
}

function buildFun() {
  const box = document.getElementById('funGrid');
  FUN.forEach(function (a) { box.appendChild(makeActBtn(a)); });
  document.getElementById('funCount').textContent = tpl(T.funCount, { n: FUN.length });
  document.getElementById('funToggle').addEventListener('click', toggleFun);

  const remembered = localStorage.getItem(FUN_KEY) === '1';
  const runningFun = !!state.running && FUN.some(function (a) {
    return a.key === state.running.key;
  });
  setFunOpen(remembered || runningFun);

  const swapBtn = document.getElementById('funSwapBtn');
  if (swapBtn) swapBtn.addEventListener('click', toggleFunShow);
  applyFunShow();
}

/* ===================== 天气 ===================== */
// 天气码 → 图标 + 中文，码表在配置里
function wxInfo(code) {
  const hit = CFG.weatherCodes[String(code)];
  return hit ? { ico: hit[0], label: hit[1] }
             : { ico: CFG.weather.fallbackIco, label: CFG.weather.fallbackLabel };
}

function applyWeather(w) {
  renderWx(w);
}

/* km/h 换成中国的几级风；方向按 45° 一档 */
function windLevel(kmh) {
  if (typeof kmh !== 'number') return null;
  const lim = (CFG.weather.wind && CFG.weather.wind.limits) || [];
  let lv = 0;
  for (let i = 0; i < lim.length; i++) {
    if (kmh >= lim[i]) lv = i + 1;
    else break;
  }
  return lv;
}

function windDir(deg) {
  const dirs = (CFG.weather.wind && CFG.weather.wind.dirs) || [];
  if (typeof deg !== 'number' || !dirs.length) return '';
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % dirs.length];
}

/* 有风向说「东北风 3 级」，没有就退化成「3 级风」；0 级说无风 */
function windText(kmh, deg) {
  const lv = windLevel(kmh);
  if (lv === null) return '';
  if (lv === 0) return T.wxWindCalm;
  const dir = windDir(deg);
  return dir
    ? tpl(T.wxWind, { dir: dir, level: lv })
    : tpl(T.wxWindShort, { level: lv });
}

/* 天气 tab：今日一行、出门提醒、明天穿什么；没数据就说明没数据 */
function renderWx(w) {
  const line = document.getElementById('wxLine');
  const empty = document.getElementById('wxEmpty');
  const hints = document.getElementById('wxHints');
  if (!line || !empty) return;

  const ok = !!w && typeof w.temp === 'number';
  const info = ok ? wxInfo(w.code) : null;

  line.hidden = !ok;
  empty.hidden = ok;
  if (hints) hints.textContent = '';

  document.getElementById('wxUpdated').textContent = ok && w.at
    ? (w.place
      ? tpl(T.wxUpdatedPlace, { place: w.place, time: wxClock(w.at) })
      : tpl(T.wxUpdated, { time: wxClock(w.at) }))
    : '';

  if (!ok) {
    const nextBox = document.getElementById('wxNext');
    if (nextBox) nextBox.hidden = true;
    renderWxSchool(null);
    return;
  }

  {
    const U = CFG.weather.unit;
    const sep = '<span class="wx-line-sep">' + esc(CFG.weather.barSep) + '</span>';
    const parts = [
      '<span class="wx-line-ico" aria-hidden="true">' + esc(info.ico) + '</span>',
      '<span class="wx-line-desc">' + esc(info.label) + '</span>',
      '<span class="wx-line-temp">' + esc(Math.round(w.temp) + U) + '</span>'
    ];
    if (typeof w.tmax === 'number' && typeof w.tmin === 'number') {
      parts.push(sep, '<span class="wx-line-range">' + esc(tpl(T.wxRangeShort, {
        hi: Math.round(w.tmax) + U,
        lo: Math.round(w.tmin) + U
      })) + '</span>');
    }
    if (typeof w.pop === 'number') {
      parts.push(sep, '<span class="wx-line-pop">' + esc(tpl(T.wxPopShort, { p: Math.round(w.pop) })) + '</span>');
    }
    const wind = windText(w.wind, w.wdir);
    if (wind) {
      parts.push(sep, '<span class="wx-line-wind">' + esc(wind) + '</span>');
    }
    line.innerHTML = parts.join('');
  }

  if (hints) {
    weatherHints(w).forEach(function (text) {
      const li = document.createElement('li');
      li.textContent = text;
      hints.appendChild(li);
    });
  }

  renderWxNext(w);
  renderWxSchool(w);
}

/* 上学 / 放学两头：差得多就把话说明白 —— 早上出门穿多少，放学接人要不要带外套 */
function renderWxSchool(w) {
  const box = document.getElementById('wxSchool');
  if (!box) return;

  const sc = w && w.sc;
  if (!sc || typeof sc.tin !== 'number' || typeof sc.tout !== 'number') {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  const S = (CFG.weather && CFG.weather.school) || {};
  const U = CFG.weather.unit;
  const warn = typeof S.warnDiff === 'number' ? S.warnDiff : 3;
  const big = typeof S.bigDiff === 'number' ? S.bigDiff : 7;
  const outH = typeof S.outHour === 'number' ? S.outHour : 17;

  document.getElementById('wxSchoolDay').textContent = sc.day === 1 ? T.wxSchoolTomorrow : T.wxSchoolToday;
  document.getElementById('wxScInK').textContent = tpl(T.wxSchoolIn, { h: (typeof S.inHour === 'number' ? S.inHour : 8) });
  document.getElementById('wxScOutK').textContent = tpl(T.wxSchoolOut, { h: outH + ':' + (S.outHalf ? '30' : '00') });

  const inEl = document.getElementById('wxScInV');
  const outEl = document.getElementById('wxScOutV');
  inEl.textContent = Math.round(sc.tin) + U;
  outEl.textContent = Math.round(sc.tout) + U;
  outEl.className = 'wx-school-v' + (sc.diff <= -warn ? ' cold' : (sc.diff >= warn ? ' warm' : ''));

  const d = Math.abs(sc.diff);
  const tip = document.getElementById('wxScTip');
  let text = '';
  let cls = 'calm';

  if (sc.diff <= -warn && d >= big) {
    text = tpl(T.wxSchoolBig, { d: d }) + '（' + tpl(T.wxSchoolCold, { d: d }) + '）';
    cls = 'cold';
  } else if (sc.diff <= -warn) {
    text = tpl(T.wxSchoolCold, { d: d });
    cls = 'cold';
  } else if (sc.diff >= warn) {
    text = tpl(T.wxSchoolWarm, { d: d });
  } else {
    text = T.wxSchoolSame;
  }

  tip.textContent = text;
  tip.className = 'wx-school-tip ' + cls;
}

/* 明天穿什么：按最低温选一档，把上装/下装/鞋/配件摊开说清 */
function wxOutfitLevel(tmin) {
  const list = CFG.outfit.levels || [];
  const t = typeof tmin === 'number' ? tmin : 20;
  for (let i = 0; i < list.length; i++) {
    if (t <= list[i].max) return Object.assign({ idx: i }, list[i]);
  }
  const last = list.length ? list[list.length - 1] : {};
  return Object.assign({ idx: list.length - 1, name: '', top: '', bottom: '', shoes: '', extra: '' }, last);
}

function renderWxNext(w) {
  const box = document.getElementById('wxNext');
  if (!box) return;

  const ok = w && typeof w.t2max === 'number' && typeof w.t2min === 'number';
  box.hidden = !ok;
  if (!ok) return;

  const info = typeof w.code2 === 'number' ? wxInfo(w.code2) : null;
  document.getElementById('wxNextDesc').textContent = info ? info.ico + ' ' + info.label : '';

  const hi = Math.round(w.t2max) + CFG.weather.unit;
  const lo = Math.round(w.t2min) + CFG.weather.unit;
  const wind2 = windText(w.wind2);
  document.getElementById('wxNextTemp').textContent =
    tpl(T.wxNextTemp, { hi: hi, lo: lo }) + (wind2 ? CFG.weather.barSep + wind2 : '');

  const lv = wxOutfitLevel(w.t2min);
  const d = lv.draw || {};
  document.getElementById('wxOutfitName').textContent = lv.name;

  // 四行都配单件小图标：图标、文字、小人共用同一份 draw 参数，三处不会打架
  const icTop = { down: 'down', coat: 'coat', long: 'long', tee: 'tee' };
  const icPants = { thick: 'thick', normal: 'pants', short: 'shortpants' };
  const icShoes = { boot: 'boot', sneaker: 'sneaker', sandal: 'sandal' };
  const icExtra = d.hat === 'warm' ? 'cap'
    : (d.hat === 'sun' ? 'sunhat'
      : (d.scarf ? 'scarf' : (d.gloves ? 'gloves' : 'none')));

  const rows = [
    [icTop[d.top] || 'long', T.wxOutfitTop, lv.top],
    [icPants[d.pants] || 'pants', T.wxOutfitBottom, lv.bottom],
    [icShoes[d.shoes] || 'sneaker', T.wxOutfitShoes, lv.shoes],
    [icExtra, T.wxOutfitExtra, lv.extra]
  ];
  document.getElementById('wxOutfitRows').innerHTML = rows.map(function (r) {
    return '<div class="wx-row">' +
      '<span class="wx-row-ico">' + wxIcon(r[0]) + '</span>' +
      '<span class="wx-row-k">' + esc(r[1]) + '</span>' +
      '<span class="wx-row-v">' + esc(r[2]) + '</span>' +
    '</div>';
  }).join('');

  const O = CFG.outfit;
  const tips = [];
  if (typeof w.pop2 === 'number' && w.pop2 >= O.rainPop) {
    tips.push(tpl(T.wxOutfitTipRain, { p: Math.round(w.pop2) }));
  }
  if (w.t2max - w.t2min >= O.diffC) {
    tips.push(tpl(T.wxOutfitTipDiff, { hi: hi, lo: lo }));
  }
  if (typeof w.uv2 === 'number' && w.uv2 >= O.uvHigh) {
    tips.push(tpl(T.wxOutfitTipUv, { uv: Math.round(w.uv2) }));
  }
  document.getElementById('wxOutfitTips').innerHTML = tips.slice(0, 3).map(function (t) {
    return '<li>' + esc(t) + '</li>';
  }).join('');

  document.getElementById('wxChar').innerHTML = wxCharSvg(lv, w);
}

/* 单件衣物小图标：挂在四行文字前面，风格照儿童穿衣指南的清单插画
   宽度固定 26，线细、色块干净，缩小到 24px 还看得清 */
function wxIcon(kind) {
  const C = CFG.outfit.char;
  const k = kind || 'none';
  if (k === 'none') return '';

  const g = ['<svg viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'];
  const sw = ' stroke-width="1.5" stroke-linejoin="round"';

  if (k === 'tee' || k === 'long') {
    const wear = k === 'long'
      ? 'M9 5 Q13 8.2 17 5 L20.8 6.8 L19.4 17.4 L16.4 17 L16.4 21.4 L9.6 21.4 L9.6 17 L6.6 17.4 L5.2 6.8 Z'
      : 'M9 5 Q13 8.2 17 5 L22 8 L19.4 11.6 L17.4 10.8 L17.4 21.4 L8.6 21.4 L8.6 10.8 L6.6 11.6 L4 8 Z';
    g.push('<path d="' + wear + '" fill="' + C.iconBody + '" stroke="' + C.iconLine + '"' + sw + '/>');
    g.push('<path d="M10 5.4 Q13 8.6 16 5.4" fill="none" stroke="' + C.iconLine + '" stroke-width="1.2"/>');
  } else if (k === 'coat') {
    g.push('<path d="M9 5 L5 6.8 L4.2 17.2 L7.2 17.8 L7.2 21.6 L18.8 21.6 L18.8 17.8 L21.8 17.2 L21 6.8 L17 5 Z" fill="' + C.coatLite + '" stroke="' + C.coat + '"' + sw + '/>');
    g.push('<path d="M9.4 5.4 L13 9.8 L16.6 5.4" fill="none" stroke="' + C.coat + '" stroke-width="1.5" stroke-linejoin="round"/>');
    g.push('<line x1="13" y1="10.6" x2="13" y2="21" stroke="' + C.coat + '" stroke-width="1.3"/>');
    g.push('<circle cx="14.6" cy="14" r="0.9" fill="' + C.coat + '"/><circle cx="14.6" cy="17.6" r="0.9" fill="' + C.coat + '"/>');
  } else if (k === 'down') {
    g.push('<path d="M8.8 5.2 L4.6 7 L3.8 17.4 L7 18 L7 21.8 L19 21.8 L19 18 L22.2 17.4 L21.4 7 L17.2 5.2 Z" fill="' + C.coat + '" stroke="' + C.coatDeep + '"' + sw + '/>');
    [10.4, 14, 17.6].forEach(function (y) {
      g.push('<line x1="5.6" y1="' + y + '" x2="20.4" y2="' + y + '" stroke="' + C.umbrella2 + '" stroke-width="1.3" opacity="0.9"/>');
    });
    g.push('<path d="M9.4 5.6 Q13 8.4 16.6 5.6" fill="none" stroke="' + C.umbrella2 + '" stroke-width="1.2"/>');
  } else if (k === 'pants' || k === 'thick' || k === 'shortpants') {
    if (k === 'shortpants') {
      g.push('<path d="M7.6 4.6 H18.4 L19 10.4 L16.6 14.6 H13.8 L13 10.8 L12.2 14.6 H9.4 L7 10.4 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
    } else if (k === 'thick') {
      g.push('<path d="M7 4.4 H19 L19.6 11 L16.6 21.6 H13.6 L13 13.2 L12.4 21.6 H9.4 L6.4 11 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
      g.push('<rect x="9.2" y="19.4" width="3.6" height="2.4" rx="1.2" fill="' + C.umbrella2 + '"/>');
      g.push('<rect x="13.2" y="19.4" width="3.6" height="2.4" rx="1.2" fill="' + C.umbrella2 + '"/>');
    } else {
      g.push('<path d="M7.6 4.6 H18.4 L19 11.4 L16.2 21.4 H13.8 L13 13.4 L12.2 21.4 H9.8 L7 11.4 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
    }
    g.push('<line x1="7.6" y1="7.4" x2="18.4" y2="7.4" stroke="' + C.pants + '" stroke-width="1.2" opacity="0.6"/>');
  } else if (k === 'sneaker') {
    g.push('<path d="M4.4 20 H19.8 Q22 20 22 18 Q22 15.8 19.6 15.4 L15.4 14.6 L12.6 11.6 L9.4 14.4 L5.2 15.2 Q3.8 15.6 3.8 17.4 Q3.8 20 4.4 20 Z" fill="' + C.shoesLite + '" stroke="' + C.shoes + '"' + sw + '/>');
    g.push('<path d="M3.8 18.6 H22" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<path d="M10.6 15.4 L13 17.8" stroke="' + C.shoes + '" stroke-width="1.3" stroke-linecap="round"/>');
    g.push('<path d="M13.4 15.8 L15.4 17.8" stroke="' + C.shoes + '" stroke-width="1.3" stroke-linecap="round"/>');
  } else if (k === 'boot') {
    g.push('<path d="M8.8 5.8 H17.2 L17.8 17 Q17.8 18.6 16.2 18.8 H9.8 Q8.2 18.6 8.2 17 Z" fill="' + C.shoesLite + '" stroke="' + C.shoes + '"' + sw + '/>');
    g.push('<rect x="7.8" y="4.2" width="10.4" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<rect x="7.4" y="18.2" width="11.2" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<line x1="13" y1="8" x2="13" y2="16.6" stroke="' + C.shoes + '" stroke-width="1.2" stroke-dasharray="1.6 1.6"/>');
  } else if (k === 'sandal') {
    g.push('<rect x="4.6" y="17.6" width="16.8" height="3.4" rx="1.7" fill="' + C.shoesLite + '" stroke="' + C.shoes + '" stroke-width="1.3"/>');
    g.push('<path d="M6.8 17.6 Q10.8 12.4 14.4 17.6" fill="none" stroke="' + C.shoes + '" stroke-width="2.2" stroke-linecap="round"/>');
    g.push('<path d="M11.6 17.6 Q15.6 12.4 19.2 17.6" fill="none" stroke="' + C.shoes + '" stroke-width="2.2" stroke-linecap="round"/>');
  } else if (k === 'cap') {
    g.push('<path d="M6.4 14.2 Q6.8 4.8 13 4.8 Q19.2 4.8 19.6 14.2 Z" fill="' + C.hatLite + '" stroke="' + C.hat + '"' + sw + '/>');
    g.push('<rect x="4.6" y="12.8" width="16.8" height="3.8" rx="1.9" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.4"/>');
    g.push('<circle cx="13" cy="4.6" r="2.3" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.3"/>');
    g.push('<path d="M6.8 9.6 H19.2" stroke="' + C.hat + '" stroke-width="1.2" opacity="0.7"/>');
  } else if (k === 'sunhat') {
    g.push('<path d="M8.4 14.6 Q9.4 4.8 13 4.8 Q16.6 4.8 17.6 14.6 Z" fill="' + C.hatLite + '" stroke="' + C.hat + '"' + sw + '/>');
    g.push('<ellipse cx="13" cy="14.8" rx="10" ry="3.2" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.4"/>');
    g.push('<rect x="9.2" y="10.8" width="7.6" height="2.6" rx="1.3" fill="' + C.scarf + '" stroke="' + C.hat + '" stroke-width="1"/>');
  } else if (k === 'scarf') {
    g.push('<path d="M4.8 8 Q13 15.4 21.2 8" fill="none" stroke="' + C.scarf + '" stroke-width="5.4" stroke-linecap="round"/>');
    g.push('<path d="M4.8 8 Q13 15.4 21.2 8" fill="none" stroke="' + C.blushLite + '" stroke-width="2" stroke-linecap="round" stroke-dasharray="1.6 2.2"/>');
    g.push('<rect x="13.2" y="10.4" width="4.4" height="10.4" rx="2.2" fill="' + C.scarf + '" stroke="' + C.blushLite + '" stroke-width="1.1"/>');
  } else if (k === 'gloves') {
    g.push('<path d="M8.8 17.4 L8.8 10.4 Q8.8 8.6 10.4 8.6 Q12 8.6 12 10.4 L12 7.6 Q12 5.8 13.6 5.8 Q15.2 5.8 15.2 7.6 L15.2 10.6 Q15.4 8.8 16.8 9 Q18.2 9.2 17.8 10.8 L16.8 17.4 Q16 20.4 13 20.4 Q9.6 20.4 8.8 17.4 Z" fill="' + C.scarf + '" stroke="' + C.blushLite + '" stroke-width="1.2" stroke-linejoin="round"/>');
    g.push('<rect x="8.6" y="16.6" width="9.2" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.blushLite + '" stroke-width="1"/>');
  } else {
    return '';
  }

  g.push('</svg>');
  return g.join('');
}

function wxCharSvg(lv, w) {
  const C = CFG.outfit.char;
  const d = lv.draw || {};
  const wea = w || {};
  const top = d.top || 'long';
  const pants = d.pants || 'normal';
  const shoes = d.shoes || 'sneaker';

  const tee = top === 'tee';
  const puff = top === 'down';
  const coat = top === 'coat';
  const rain = typeof wea.pop2 === 'number' && wea.pop2 >= CFG.outfit.rainPop;

  const body = puff ? C.coatDeep : (coat ? C.coat : C.top);
  const edge = C.edge;
  const p = [];

  p.push('<svg viewBox="0 0 100 130" xmlns="http://www.w3.org/2000/svg">');

  // 天空：下雨飘几滴，穿短袖出太阳
  if (rain) {
    p.push('<g stroke="' + C.umbrella + '" stroke-width="2.2" stroke-linecap="round">' +
      '<line x1="15" y1="6" x2="10" y2="16"/>' +
      '<line x1="23" y1="4" x2="18" y2="14"/>' +
      '<line x1="7" y1="16" x2="3" y2="25"/></g>');
  }
  if (tee) {
    p.push('<circle cx="85" cy="14" r="6.4" fill="#ffc94d"/>' +
      '<g stroke="#ffc94d" stroke-width="1.8" stroke-linecap="round">' +
      '<line x1="85" y1="2.4" x2="85" y2="5.4"/>' +
      '<line x1="85" y1="22.6" x2="85" y2="25.6"/>' +
      '<line x1="73.4" y1="14" x2="76.4" y2="14"/>' +
      '<line x1="93.6" y1="14" x2="96.6" y2="14"/></g>');
  }

  // 长发：脑后发底 + 两侧垂到肩下的发卷
  p.push('<circle cx="50" cy="30" r="22" fill="' + C.hair + '"/>');
  p.push('<path d="M28 33 C23 50 22 68 26 82 Q33 85 37 76 C32 60 35 45 36 33 Z" fill="' + C.hair + '"/>');
  p.push('<path d="M72 33 C77 50 78 68 74 82 Q67 85 63 76 C68 60 65 45 64 33 Z" fill="' + C.hair + '"/>');

  // 腿：短裤露小腿 + 条纹袜；加绒裤更粗更深
  if (pants === 'short') {
    p.push('<rect x="44.2" y="94" width="5.4" height="19" rx="2.7" fill="' + C.skin + '"/>');
    p.push('<rect x="50.4" y="94" width="5.4" height="19" rx="2.7" fill="' + C.skin + '"/>');
    p.push('<rect x="43.6" y="109" width="6.6" height="10" rx="3.2" fill="' + C.sock + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.8" y="109" width="6.6" height="10" rx="3.2" fill="' + C.sock + '" stroke="' + edge + '" stroke-width="0.8"/>');
    [111.6, 114.8].forEach(function (y) {
      p.push('<rect x="43.6" y="' + y + '" width="6.6" height="1.7" fill="' + C.sockStripe + '"/>');
      p.push('<rect x="49.8" y="' + y + '" width="6.6" height="1.7" fill="' + C.sockStripe + '"/>');
    });
  } else {
    const lw = pants === 'thick' ? 8.6 : 7.4;
    const lc = pants === 'thick' ? C.pants : C.pantsLite;
    p.push('<rect x="42" y="92" width="' + lw + '" height="23" rx="' + (lw / 2) + '" fill="' + lc + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="' + (58 - lw) + '" y="92" width="' + lw + '" height="23" rx="' + (lw / 2) + '" fill="' + lc + '" stroke="' + edge + '" stroke-width="0.9"/>');
  }

  // 鞋：雪地靴带毛口和白底、凉鞋露脚背、球鞋圆头白边
  if (shoes === 'boot') {
    p.push('<rect x="40.2" y="106" width="9.6" height="20" rx="4.6" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="50.2" y="106" width="9.6" height="20" rx="4.6" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="39.6" y="104.4" width="10.8" height="4.6" rx="2.3" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.6" y="104.4" width="10.8" height="4.6" rx="2.3" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="39.6" y="121.4" width="10.8" height="4.4" rx="2.2" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.6" y="121.4" width="10.8" height="4.4" rx="2.2" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<path d="M44.4 110 L44.4 118" stroke="' + C.umbrella2 + '" stroke-width="1.6" stroke-linecap="round" opacity="0.9"/>');
    p.push('<path d="M54.4 110 L54.4 118" stroke="' + C.umbrella2 + '" stroke-width="1.6" stroke-linecap="round" opacity="0.9"/>');
  } else if (shoes === 'sandal') {
    p.push('<rect x="38.4" y="120.4" width="15.2" height="3.2" rx="1.6" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="46.4" y="120.4" width="15.2" height="3.2" rx="1.6" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<ellipse cx="46" cy="120.4" rx="6.8" ry="3.4" fill="' + C.skin + '"/>');
    p.push('<ellipse cx="54" cy="120.4" rx="6.8" ry="3.4" fill="' + C.skin + '"/>');
    p.push('<path d="M39.8 120.2 Q46 115.8 52.2 120.2" stroke="' + C.shoes + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>');
    p.push('<path d="M47.8 120.2 Q54 115.8 60.2 120.2" stroke="' + C.shoes + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>');
  } else {
    p.push('<ellipse cx="46" cy="119.6" rx="8.4" ry="5" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<ellipse cx="54" cy="119.6" rx="8.4" ry="5" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="38.2" y="120.2" width="15.6" height="3.4" rx="1.7" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="46.2" y="120.2" width="15.6" height="3.4" rx="1.7" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<path d="M41.6 116.8 L44 119.2" stroke="' + C.umbrella2 + '" stroke-width="1.3" stroke-linecap="round"/>');
    p.push('<path d="M49.6 116.8 L52 119.2" stroke="' + C.umbrella2 + '" stroke-width="1.3" stroke-linecap="round"/>');
  }

  // 裤腰 + 短裤的裤腿
  p.push('<rect x="39.5" y="83" width="21" height="13" rx="5.6" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
  if (pants === 'short') {
    p.push('<rect x="43.4" y="92" width="7" height="8" rx="3.2" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="49.6" y="92" width="7" height="8" rx="3.2" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
  }

  // 手臂：一只手举起来打招呼，一只手垂着；短袖露小臂
  const sleeve = tee ? C.skin : body;
  p.push('<path d="M32 66 Q22 61 18 49" stroke="' + sleeve + '" stroke-width="9.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M68 66 Q72 74 72 82" stroke="' + sleeve + '" stroke-width="9.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');
  if (tee) {
    p.push('<path d="M32 65 Q26 66 23.4 70.4" stroke="' + body + '" stroke-width="10.4" fill="none" stroke-linecap="round"/>');
    p.push('<path d="M68 65 Q71.6 68 72.4 72" stroke="' + body + '" stroke-width="10.4" fill="none" stroke-linecap="round"/>');
  }

  // 手：戴手套就换手套色，加一个小拇指和腕口
  const hands = [[17, 45.5], [72, 86]];
  hands.forEach(function (h) {
    if (d.gloves) {
      p.push('<circle cx="' + h[0] + '" cy="' + h[1] + '" r="5.8" fill="' + C.scarf + '" stroke="' + edge + '" stroke-width="0.8"/>');
      p.push('<circle cx="' + (h[0] + 3.6) + '" cy="' + (h[1] + 3.4) + '" r="1.9" fill="' + C.scarf + '" stroke="' + edge + '" stroke-width="0.7"/>');
    } else {
      p.push('<circle cx="' + h[0] + '" cy="' + h[1] + '" r="5.2" fill="' + C.skin + '"/>');
    }
  });

  // 上衣：羽绒最蓬、外套次之、长袖短袖最贴身
  p.push(puff
    ? '<path d="M25 62 Q50 50 75 62 L78 95 Q50 103 22 95 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'
    : (coat
      ? '<path d="M27 62 Q50 52 73 62 L76 95 Q50 101 24 95 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'
      : '<path d="M30 62 Q50 55 70 62 L71 93 Q50 98 29 93 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'));

  // 细节：羽绒压绗缝 + 中缝，外套翻领 + 扣子，其余圆领
  if (puff) {
    ['M27 73 Q50 77 73 73', 'M25.2 83 Q50 87 74.8 83', 'M23.4 92 Q50 96 76.6 92'].forEach(function (d2) {
      p.push('<path d="' + d2 + '" stroke="' + C.coatLite + '" stroke-width="1.5" fill="none" opacity="0.8"/>');
    });
    p.push('<line x1="50" y1="59" x2="50" y2="98" stroke="' + C.coatLite + '" stroke-width="1.6" opacity="0.85"/>');
  } else if (coat) {
    p.push('<path d="M42.5 60 L50 75 L57.5 60" stroke="' + C.coatLite + '" stroke-width="2.6" fill="none" stroke-linejoin="round"/>');
    [80, 87, 93].forEach(function (y) {
      p.push('<circle cx="50" cy="' + y + '" r="1.5" fill="' + C.coatLite + '"/>');
    });
  } else {
    p.push('<path d="M43.6 61 Q50 66.6 56.4 61" stroke="' + edge + '" stroke-width="1.6" fill="none"/>');
  }

  // 围巾：压在脖子下面，不挡下巴
  if (d.scarf) {
    p.push('<rect x="33" y="52" width="34" height="10" rx="5" fill="' + C.scarf + '"/>');
    p.push('<rect x="33" y="55.6" width="34" height="1.8" fill="' + C.umbrella2 + '" opacity="0.65"/>');
    p.push('<rect x="36.6" y="58.6" width="8.4" height="15.4" rx="4.2" fill="' + C.scarf + '"/>');
    p.push('<rect x="36.6" y="64.2" width="8.4" height="1.8" fill="' + C.umbrella2 + '" opacity="0.65"/>');
  }

  // 头：圆脸、刘海、两侧垂发
  p.push('<ellipse cx="50" cy="35" rx="18.5" ry="16.5" fill="' + C.skin + '"/>');
  p.push('<path d="M31.5 30 Q34 11 50 11 Q66 11 68.5 30 Q60 22 50 25 Q40 22 31.5 30 Z" fill="' + C.hair + '"/>');
  p.push('<rect x="29.5" y="26" width="7.4" height="24" rx="3.6" fill="' + C.hair + '"/>');
  p.push('<rect x="63.1" y="26" width="7.4" height="24" rx="3.6" fill="' + C.hair + '"/>');

  // 眉毛、大眼睛（两个高光）、腮红、张嘴笑
  p.push('<path d="M37.8 31.8 Q41.4 29.6 45 31.8" stroke="' + C.brow + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>');
  p.push('<path d="M55 31.8 Q58.6 29.6 62.2 31.8" stroke="' + C.brow + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>');
  p.push('<ellipse cx="42.5" cy="39" rx="3.6" ry="4.6" fill="' + C.eye + '"/>');
  p.push('<ellipse cx="57.5" cy="39" rx="3.6" ry="4.6" fill="' + C.eye + '"/>');
  p.push('<circle cx="43.8" cy="37.2" r="1.6" fill="#fff"/>');
  p.push('<circle cx="58.8" cy="37.2" r="1.6" fill="#fff"/>');
  p.push('<circle cx="41.6" cy="41.2" r="0.9" fill="#fff" opacity="0.75"/>');
  p.push('<circle cx="56.6" cy="41.2" r="0.9" fill="#fff" opacity="0.75"/>');
  p.push('<ellipse cx="35.5" cy="45" rx="4.2" ry="2.8" fill="' + C.cheek + '" opacity="0.9"/>');
  p.push('<ellipse cx="64.5" cy="45" rx="4.2" ry="2.8" fill="' + C.cheek + '" opacity="0.9"/>');
  p.push('<path d="M45.4 45.8 Q50 48.2 54.6 45.8 Q50 52.8 45.4 45.8 Z" fill="' + C.lip + '"/>');

  // 帽子：毛线帽带绒球 / 宽檐遮阳帽
  if (d.hat === 'warm') {
    p.push('<path d="M28 27 Q29 4.5 50 4.5 Q71 4.5 72 27 Z" fill="' + C.hat + '"/>');
    p.push('<rect x="26" y="22" width="48" height="8" rx="4" fill="' + C.hat + '"/>');
    p.push('<rect x="26" y="25.4" width="48" height="1.8" fill="' + C.umbrella2 + '" opacity="0.55"/>');
    p.push('<circle cx="50" cy="6" r="5" fill="' + C.hat + '"/>');
  } else if (d.hat === 'sun') {
    p.push('<ellipse cx="50" cy="27" rx="23" ry="5.6" fill="' + C.hat + '"/>');
    p.push('<path d="M37.5 27 Q39.5 8.5 50 8.5 Q60.5 8.5 62.5 27 Z" fill="' + C.hat + '"/>');
    p.push('<rect x="38.4" y="22.2" width="23.2" height="4.6" rx="2.3" fill="' + C.scarf + '"/>');
  }

  // 下雨天手里来把小伞
  if (rain) {
    p.push('<g transform="translate(74 88) rotate(-10)">' +
      '<path d="M-13 -10 Q0 -28 13 -10 Z" fill="' + C.umbrella + '" stroke="' + edge + '" stroke-width="0.9"/>' +
      '<path d="M-13 -10 Q-6.5 -5 0 -10 Q6.5 -5 13 -10 Z" fill="' + C.umbrella + '" stroke="' + edge + '" stroke-width="0.9"/>' +
      '<line x1="0" y1="-28" x2="0" y2="-20" stroke="' + C.brow + '" stroke-width="1.8" stroke-linecap="round"/>' +
      '<line x1="0" y1="-10" x2="0" y2="10" stroke="' + C.brow + '" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M0 10 q0 4.6 -4.6 4.6" stroke="' + C.brow + '" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>');
  }

  p.push('</svg>');
  return p.join('');
}

function wxClock(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* 提示规则写在配置里：命中哪条说哪句，同组只留第一条（别把「冷」说两遍） */
function weatherHints(w) {
  const rules = CFG.weather.hints || [];
  const seen = {};
  const out = [];

  rules.forEach(function (r) {
    const v = w[r.key];
    if (typeof v !== 'number') return;
    if (typeof r.gte === 'number' && v < r.gte) return;
    if (typeof r.lte === 'number' && v > r.lte) return;

    const group = r.group || r.key;
    if (seen[group]) return;
    seen[group] = true;

    out.push(tpl(r.text, {
      p: Math.round(typeof w.pop === 'number' ? w.pop : 0),
      t: Math.round(v) + CFG.weather.unit
    }));
  });

  return out.slice(0, CFG.weather.maxHints || 2);
}

function readWeatherCache() {
  try {
    const c = JSON.parse(localStorage.getItem(WX_KEY) || 'null');
    if (!c || c.v !== CFG.weather.cacheVer || !c.at || Date.now() - c.at > CFG.weather.freshMs) return null;
    if ((c.placeKey || 'auto') !== wxPlaceId()) return null;   // 换了地点，旧缓存作废
    return c;
  } catch (e) { return null; }
}

function saveWeather(w) {
  try { localStorage.setItem(WX_KEY, JSON.stringify(Object.assign({ v: CFG.weather.cacheVer }, w))); } catch (e) {}
}

/* 上学 8 点 / 放学 17:30 两头温度：整点取自 hourly，17:30 用 17 点和 18 点的平均值。
   今天已经放过学，就看明天早上 —— 那才是现在该准备的那一趟出门。 */
function schoolOf(j) {
  const S = (CFG.weather && CFG.weather.school) || {};
  const hourly = (j && j.hourly) || {};
  const times = hourly.time || [];
  const temps = hourly.temperature_2m || [];
  const days = (j && j.daily && j.daily.time) || [];
  const inH = typeof S.inHour === 'number' ? S.inHour : 8;
  const outH = typeof S.outHour === 'number' ? S.outHour : 17;

  function at(idx, hh) {
    const day = days[idx];
    if (!day) return null;
    const k = times.indexOf(day + 'T' + (hh < 10 ? '0' + hh : hh) + ':00');
    return k >= 0 && typeof temps[k] === 'number' ? temps[k] : null;
  }

  function pair(idx) {
    const tin = at(idx, inH);
    let tout = at(idx, outH);
    if (S.outHalf) {
      const a = at(idx, outH);
      const b = at(idx, outH + 1);
      if (typeof a === 'number' && typeof b === 'number') tout = (a + b) / 2;
    }
    if (typeof tin !== 'number' || typeof tout !== 'number') return null;
    return { tin: tin, tout: tout, diff: Math.round(tout - tin) };
  }

  const idx = new Date().getHours() >= outH ? 1 : 0;
  let sc = pair(idx);
  let day = idx;
  if (!sc && idx === 1) { sc = pair(0); day = 0; }
  if (!sc) return null;
  sc.day = day;
  return sc;
}

/* 地点：默认跟着定位走，也可以自己指定一个区。大连南北狭长，金州比沙河口冷，
   所以坐标必须跟着选择走，缓存也要按地点分开存，别拿沙河口的数给金州用。 */
const WX_PLACE_KEY = 'wengu_place_v1';

function wxPlaces() {
  return (CFG.weather && CFG.weather.places) || [];
}

function wxPlaceId() {
  let id = '';
  try { id = localStorage.getItem(WX_PLACE_KEY) || ''; } catch (e) {}
  if (!id || id === 'auto') return 'auto';
  const list = wxPlaces();
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return id;
  return 'auto';
}

function wxPlaceOf(id) {
  const list = wxPlaces();
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

/* 指定了区就用区的坐标；auto 返回 null，交给定位 */
function wxFixedCoords() {
  const id = wxPlaceId();
  if (id === 'auto') return null;
  const p = wxPlaceOf(id);
  return p ? { lat: p.lat, lon: p.lon, place: p.name } : null;
}

function renderWxPlaces() {
  const box = document.getElementById('wxPlaces');
  if (!box) return;
  const cur = wxPlaceId();
  const items = [{ id: 'auto', name: T.wxPlaceAuto }].concat(wxPlaces());
  box.innerHTML = items.map(function (p) {
    return '<button type="button" class="wx-place" role="tab" data-id="' + esc(p.id) + '"' +
      (p.id === cur ? ' data-on="1" aria-selected="true"' : ' aria-selected="false"') + '>' +
      esc(p.name) + '</button>';
  }).join('');

  // 选中的那颗滚进视野（只横着滚，不动页面）
  const on = box.querySelector('[data-on="1"]');
  if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function wxPickPlace(id) {
  try { localStorage.setItem(WX_PLACE_KEY, id); } catch (e) {}
  try { localStorage.removeItem(WX_KEY); } catch (e) {}
  renderWxPlaces();
  loadWeather(true);
  const p = wxPlaceOf(id);
  toast(tpl(T.wxPlaceSwitched, { place: id === 'auto' ? T.wxPlaceAuto : (p ? p.name : id) }));
}

/* 有定位就用定位，没有就用配置里的默认城市（一天内只问一次定位） */
function geoCoords() {
  return new Promise(function (resolve) {
    const G = CFG.weather;
    try {
      const g = JSON.parse(localStorage.getItem(GEO_KEY) || 'null');
      if (g && Date.now() - g.at < G.geoMaxAgeMs) return resolve(g);
    } catch (e) {}

    if (!G.useGeo || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(function (pos) {
      const g = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
      try { localStorage.setItem(GEO_KEY, JSON.stringify(g)); } catch (e) {}
      resolve(g);
    }, function () { resolve(null); },
       { timeout: G.timeoutMs, maximumAge: G.geoMaxAgeMs });
  });
}

/* force = 用户点了刷新：跳过缓存、失败要出声 */
function loadWeather(force) {
  const G = CFG.weather;
  if (!G.enabled) return;

  const cached = force ? null : readWeatherCache();
  if (cached) { applyWeather(cached); return; }
  if (typeof fetch !== 'function') return;

  const fixed = wxFixedCoords();
  (fixed ? Promise.resolve(null) : geoCoords()).then(function (g) {
    const lat = fixed ? fixed.lat : (g ? g.lat : G.lat);
    const lon = fixed ? fixed.lon : (g ? g.lon : G.lon);
    const url = G.api + '?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) +
      '&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,wind_speed_10m_max' +
      '&hourly=temperature_2m' +
      '&forecast_days=2&wind_speed_unit=kmh&timezone=' + encodeURIComponent(G.timezone);

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, G.timeoutMs) : 0;

    return fetch(url, ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { return r.json(); })
      .then(function (j) {
        const cur = j && j.current;
        if (!cur || typeof cur.temperature_2m !== 'number') return;

        const daily = (j && j.daily) || {};
        const pick = function (k, i) {
          const arr = daily[k];
          return Array.isArray(arr) && typeof arr[i] === 'number' ? arr[i] : null;
        };
        const first = function (k) { return pick(k, 0); };
        const second = function (k) { return pick(k, 1); };

        const w = {
          temp: cur.temperature_2m,
          code: cur.weather_code,
          wind: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : null,
          wdir: typeof cur.wind_direction_10m === 'number' ? cur.wind_direction_10m : null,
          tmax: first('temperature_2m_max'),
          tmin: first('temperature_2m_min'),
          pop: first('precipitation_probability_max'),
          uv: first('uv_index_max'),
          // 明天：穿衣只看最低温（早上出门），最高温用来判断要不要提醒穿脱
          code2: second('weather_code'),
          t2max: second('temperature_2m_max'),
          t2min: second('temperature_2m_min'),
          pop2: second('precipitation_probability_max'),
          uv2: second('uv_index_max'),
          wind2: second('wind_speed_10m_max'),
          sc: schoolOf(j),
          place: fixed ? fixed.place : (g ? '' : G.place),
          placeKey: wxPlaceId(),
          at: Date.now()
        };
        applyWeather(w);
        saveWeather(w);
      })
      // 断网、被墙、参数错，都安静地不显示，不打扰计时；手动刷新时才提示一句
      .catch(function () { if (force) toast(T.wxFail); })
      .then(function () { if (timer) clearTimeout(timer); });
  });
}

/* 刷新按钮：清掉缓存重新拉一次 */
function initWeatherPage() {
  const btn = document.getElementById('wxRefresh');
  if (btn) {
    btn.addEventListener('click', function () {
      try { localStorage.removeItem(WX_KEY); } catch (e) {}
      loadWeather(true);
      btn.disabled = true;
      setTimeout(function () { btn.disabled = false; }, 1500);
    });
  }

  const box = document.getElementById('wxPlaces');
  if (box) {
    box.addEventListener('click', function (e) {
      const b = e.target.closest('.wx-place');
      if (!b) return;
      if (b.dataset.id === wxPlaceId()) return;
      wxPickPlace(b.dataset.id);
    });
  }
  renderWxPlaces();
}

/* ===================== tab 切换 ===================== */
const PAGES = { home: 'pageHome', records: 'pageRecords', today: 'pageToday', cal: 'pageCal', kp: 'pageKp', wx: 'pageWx', admin: 'pageAdmin' };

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

  // 切到记录页时按当前日期重刷一遍（在校页记的内容也要出现在这里）
  if (name === 'records') renderDayView();
  if (name === 'today') renderToday();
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
 * 一共三处，页面里如实列出来：
 *   1) 这个浏览器自己的存储（localStorage 的 wengu_activity_v1）——关了页面也在，清缓存就没
 *   2) 本机文件夹里的 wengu-data.json——看得见、能拷走（File System Access，PC 上有）
 *   3) 导出的备份 json——手动带走、导入别的设备
 * 文件夹的完整路径浏览器出于安全不告诉网页，只能显示文件夹名，所以提示家长去搜文件名。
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
  refreshHubInfo();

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
  // UAT / PROD 圆点：点一下就让后台换库（管理页里那一格是整页重画的，所以用委托）
  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('.env-opt') : null;
    if (!btn) return;
    const env = btn.getAttribute('data-env');
    if (!env || env === ((hubInfo && hubInfo.env) || hubEnv)) return;
    envSwitch(env);
  });

  const exp = document.getElementById('admExport');
  if (exp) exp.addEventListener('click', function () {
    const b = document.getElementById('exportBtn');
    if (b) b.click();
  });

  const imp = document.getElementById('admImport');
  if (imp) imp.addEventListener('click', function () {
    const b = document.getElementById('importBtn');
    if (b) b.click();
  });

  const rf = document.getElementById('admRefresh');
  if (rf) rf.addEventListener('click', renderAdmin);

  // 一次性：把本机缓存合并进数据仓（点两下才写）
  const up = document.getElementById('admUpload');
  if (up) {
    up.textContent = T.admUploadBtn;
    up.addEventListener('click', onUploadBtn);
  }

  if (isAdminOpen()) renderAdmin();
}

/* ===================== 学习进度：知识点清单 =====================
 * 知识点库（window.WGK）随页面加密下发，用户手里的掌握度只存 state.knowledge。
 * 这里只负责「看得见」：科目切换、按类型分组、色点与最近时间；
 * 升降级的判定在 kpJudge() 里，见下面一节。
 */
const KP_SUBJECTS = [
  { key: '语文', labelKey: 'kpSubChn' },
  { key: '数学', labelKey: 'kpSubMath' },
  { key: '英语', labelKey: 'kpSubEng' }
];

/* 分组顺序：语文的固定在前，其余（数学的领域、英语的单词/句型）按出现顺序跟在后面 */
const KP_GROUPS = [
  { key: '古诗', labelKey: 'kpGroupPoem' },
  { key: '名言', labelKey: 'kpGroupQuote' }
];

const KP_GROUP_LABEL = {
  '古诗': 'kpGroupPoem',
  '名言': 'kpGroupQuote',
  '日积月累': 'kpGroupDaily',
  '其他': 'kpGroupOther'
};

let kpSubject = '语文';
let kpBook = '三上';        // 默认三年级上册；点年级/学期那两颗就能在三上、三下之间换
let kpBookLoaded = false;

/* 这个科目录了哪几册，按册号排好；用来决定能不能切换、切到哪一册 */
function kpBooksOf(subject) {
  const seen = {};
  kpAll().forEach(function (p) {
    if (p.subject === subject && p.book) seen[p.book] = 1;
  });
  return Object.keys(seen).sort();
}

function kpSetBook(book, quiet) {
  if (book === kpBook) return;
  kpBook = book;
  if (state && typeof state === 'object') state.kpBook = book;
  saveState();
  if (!quiet) renderKp();
}

/* 三年级上册 → { grade: '三年级', term: '上册' } */
const KP_GRADE_CN = { '一': '一年级', '二': '二年级', '三': '三年级', '四': '四年级', '五': '五年级', '六': '六年级' };

function kpBookParts(book) {
  const s = String(book || '');
  return { grade: KP_GRADE_CN[s.charAt(0)] || s, term: s.charAt(1) === '下' ? '下册' : '上册' };
}

/* 学段条 + 教材版本：切换科目时跟着换，出版社和版本只展示；
   册本身可以点：这个科目录了两册就在两册之间来回换，只录了一册就提示还没有 */
function renderKpBook() {
  const g = document.getElementById('kpBookGrade');
  const t = document.getElementById('kpBookTerm');
  const press = document.getElementById('kpBookPress');
  if (!g || !t || !press) return;

  if (!kpBookLoaded) {
    kpBookLoaded = true;
    if (state && typeof state.kpBook === 'string' && state.kpBook) kpBook = state.kpBook;
  }

  const books = kpBooksOf(kpSubject);
  if (books.length && books.indexOf(kpBook) < 0) kpBook = books[books.length - 1];

  const parts = kpBookParts(kpBook);
  g.textContent = parts.grade;
  t.textContent = parts.term;

  const B = (CFG.books && CFG.books[kpSubject]) || null;
  press.textContent = B ? (B.press + ' · ' + B.edition) : '';

  const canSwitch = books.length > 1;
  const cycle = function () {
    if (!canSwitch) { toast(T.kpBookLocked); return; }
    const i = books.indexOf(kpBook);
    kpSetBook(books[(i + 1) % books.length]);
  };

  if (!g.dataset.bound) {
    g.dataset.bound = '1';
    t.dataset.bound = '1';
    g.addEventListener('click', cycle);
    t.addEventListener('click', cycle);
  }

  g.classList.toggle('on', canSwitch);
  t.classList.toggle('on', canSwitch);
  const tip = canSwitch ? T.kpBookSwitch : T.kpBookLocked;
  g.title = tip;
  t.title = tip;
}

function kpAll() {
  if (!KB || !Array.isArray(KB.points)) return [];
  return KB.points;
}

function kpPoints() {
  return kpAll().filter(function (p) {
    return p.subject === kpSubject && (!kpBook || !p.book || p.book === kpBook);
  });
}

/* 组就是 type：语文是古诗 / 日积月累，数学是数与运算 / 测量 / 图形与几何，英语是单词 / 句型 */
function kpGroupOf(p) {
  return p.type || '其他';
}

function kpGroupName(key) {
  const lk = KP_GROUP_LABEL[key];
  return lk && T[lk] ? T[lk] : key;
}

function kpMastery(id) {
  return (state.knowledge && state.knowledge[id]) || null;
}

function kpLevel(id) {
  const m = kpMastery(id);
  return m ? m.level : 0;
}

function kpLevelName(lv) {
  return [T.kpLevel0, T.kpLevel1, T.kpLevel2, T.kpLevel3][lv] || T.kpLevel0;
}

/* 几天前：按自然日算，别用毫秒差（跨零点会多算一天） */
function kpDaysAgo(ts) {
  if (!ts) return -1;
  const today = new Date(dayKey(Date.now()));
  const then = new Date(dayKey(ts));
  return Math.round((today - then) / 86400000);
}

function kpAgoText(m) {
  if (!m || !m.lastAt) return T.kpNever;
  const d = kpDaysAgo(m.lastAt);
  if (d <= 0) return T.kpAgoToday;
  if (d < 30) return T.kpAgoDays.replace('{n}', d);
  return T.kpAgoLong;
}

/* ===== 复习节奏：按遗忘曲线排下一次 =====
 * 通过第 1 次 → 明天再看；连过 2 次 → 3 天后；连过 3 次及以上 → 7 天后。
 * 卡住一次 → 明天重来。nextAt 存的是「那天的零点」，所以按自然日判定，跨零点也算数。
 */
const KP_GAPS = (CFG.kp && CFG.kp.gaps) || [1, 3, 7];
const KP_GAP_FAIL = (CFG.kp && CFG.kp.gapFail) || 1;
const KP_TODAY_MAX = (CFG.kp && CFG.kp.todayMax) || 3;

function kpDayStart(ts) {
  const d = new Date(ts || Date.now());
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/* 下次复习间隔（天）：看当前连击，连过越多放越久 */
function kpGapDays(m) {
  if (!m) return KP_GAPS[0];
  const s = Number(m.streak) || 0;
  if (s <= 0) return KP_GAP_FAIL;
  return KP_GAPS[Math.min(s, KP_GAPS.length) - 1];
}

/* 到期了没：今天零点 >= 该复习那天；从没背过不算到期 */
function kpIsDue(m) {
  if (!m || !m.nextAt) return false;
  return kpDayStart() >= kpDayStart(m.nextAt);
}

/* 还差几天复习：<=0 就是今天该看 */
function kpDueInDays(m) {
  if (!m || !m.nextAt) return null;
  return Math.round((kpDayStart(m.nextAt) - kpDayStart()) / 86400000);
}

/* ===== 掌握度判定：全自动，家长只负责点两下 =====
 * 通过：同一天重复点只算一次；通过一次到「基本会」，
 *       隔天再通过（连续两次不同日期）才到「熟练」。
 * 失败：直接掉回「待巩固」，连击清零 —— 会了又忘才是真实情况。
 */
const KP_STREAK_NEED = 2;

function kpById(id) {
  return kpAll().filter(function (p) { return p.id === id; })[0] || null;
}

function kpLastPassDay(m) {
  if (!m || !Array.isArray(m.log)) return null;
  for (let i = m.log.length - 1; i >= 0; i -= 1) {
    const e = m.log[i];
    if (e && e.kind === 'pass' && e.at) return dayKey(e.at);
  }
  return null;
}

/* 连过 3 次才算真记住：自动记一条奖励，进日报的「奖励与惩罚」栏
 * 同一条知识点一天只记一次，靠 streak 恰好等于 3 来卡，不会刷屏
 */
function kpRewardNote(p, m) {
  if (!Array.isArray(state.notes)) state.notes = [];
  const k = todayKey();
  const hit = state.notes.some(function (n) {
    return n && n.type === 'reward' && n.srcKp === p.id && dayKey(n.at) === k;
  });
  if (hit) return false;

  const short = String(p.name || '').replace(/（[^）]*）|\([^)]*\)/g, '').replace(/^背诵/, '').trim();
  state.notes.push({
    id: Date.now(),
    type: 'reward',
    name: T.kpRewardName.replace('{x}', short.length > 18 ? short.slice(0, 18) + '…' : short),
    extra: T.kpRewardExtra.replace('{n}', Number(m.pass) || 3),
    memo: '',
    at: Date.now(),
    kind: 'good',
    srcKp: p.id
  });
  return true;
}

function kpMark(id, kind, src, extra) {
  const p = kpById(id);
  if (!p) return null;

  if (!state.knowledge || typeof state.knowledge !== 'object') state.knowledge = {};
  const m = state.knowledge[id] || { level: 0, streak: 0, lastAt: 0, pass: 0, fail: 0, log: [] };
  if (!Array.isArray(m.log)) m.log = [];

  const now = Date.now();
  const today = todayKey();
  const lastPass = kpLastPassDay(m);
  const segs = (extra && extra.segs) || [];
  const chars = (extra && extra.chars) || [];
  let rewarded = false;

  if (kind === 'pass') {
    if (lastPass === today) return { level: m.level, dup: true };   // 同日去重
    m.pass = (Number(m.pass) || 0) + 1;
    m.streak = Math.max(1, (Number(m.streak) || 0) + 1);
    m.level = m.streak >= KP_STREAK_NEED ? 3 : 2;
    if (m.streak === KP_STREAK_NEED + 1) rewarded = kpRewardNote(p, m);
  } else {
    m.fail = (Number(m.fail) || 0) + 1;
    m.streak = 0;
    m.level = 1;
    // 错在哪儿的累计账：同一句、同一个字错几次，复习时就先看这几处
    if (chars.length) {
      if (!m.chars || typeof m.chars !== 'object') m.chars = {};
      chars.forEach(function (c) { m.chars[c] = (Number(m.chars[c]) || 0) + 1; });
    }
    if (segs.length) {
      if (!m.segs || typeof m.segs !== 'object') m.segs = {};
      segs.forEach(function (s) { m.segs[s] = (Number(m.segs[s]) || 0) + 1; });
    }
  }

  m.lastAt = now;
  m.nextAt = kpDayStart(now) + kpGapDays(m) * 86400000;
  const entry = { at: now, kind: kind, src: src || '' };
  if (segs.length) entry.segs = segs;
  if (chars.length) entry.chars = chars;
  m.log.push(entry);
  if (m.log.length > 50) m.log = m.log.slice(m.log.length - 50);

  state.knowledge[id] = m;
  saveState();
  return { level: m.level, dup: false, rewarded: rewarded };
}

/* 下一次复习的说法：「今天要看」或「N 天后看」 */
function kpPlanText(m) {
  if (!m || !m.nextAt) return '';
  const d = kpDueInDays(m);
  if (d <= 0) return T.kpDueToday;
  return T.kpNextIn.replace('{n}', d);
}

/* 常错的地方：优先说具体的字，没记字就说错得最多的那半句 */
function kpWrongText(m) {
  if (!m) return '';
  if (m.chars && Object.keys(m.chars).length) {
    const chars = Object.keys(m.chars).sort(function (a, b) { return m.chars[b] - m.chars[a]; }).slice(0, 3);
    return T.kpWrongChars.replace('{x}', chars.join('、'));
  }
  if (m.segs && Object.keys(m.segs).length) {
    const segs = Object.keys(m.segs).sort(function (a, b) { return m.segs[b] - m.segs[a]; }).slice(0, 2);
    return T.kpWrongSegs.replace('{x}', segs.join('、'));
  }
  return '';
}

/* 拆成可点的句子：先把名字里的出处括号去掉，有标点的按半句断；
 * 名字只是「背诵《山行》」这种没有句子的，就从 keys 里挑长句 */
function kpSegs(p) {
  const segs = [];
  const bare = String(p.name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  const norm = function (s) { return String(s || '').replace(/[《》（）()\s]/g, ''); };
  const bareNorm = norm(bare);
  const push = function (s) {
    s = String(s || '').trim();
    // 标题本身、作者名（三字以内）都不算句子，别混进 chip
    if (s.length > 1 && norm(s) !== bareNorm && segs.indexOf(s) < 0) segs.push(s);
  };

  if (/[，；。？！]/.test(bare)) {
    bare.split(/[，；。？！]/).forEach(push);
  } else {
    (p.keys || []).forEach(function (k) {
      if (String(k).length >= 5) String(k).split(/[，；。？！]/).forEach(push);
    });
    if (segs.length < 2) (p.keys || []).forEach(function (k) {
      if (String(k).length >= 4) push(k);
    });
  }
  if (!segs.length) push(bare);
  return segs.slice(0, 8);
}

/* 两个小按钮：记通过 / 记卡住。孩子视图不给点 */
function kpActsHtml(id) {
  if (isKid()) return '';
  return '<span class="kp-acts">' +
    '<button class="kp-act pass" type="button" data-kp-pass="' + esc(id) + '" title="' + esc(T.kpPassTip) + '">' + esc(T.kpPass) + '</button>' +
    '<button class="kp-act fail" type="button" data-kp-fail="' + esc(id) + '" title="' + esc(T.kpFailTip) + '">' + esc(T.kpFail) + '</button>' +
  '</span>';
}

/* 古诗的四项练法：背诵 / 默写 / 注释 / 翻译，点一下换颜色
 * 0 没评过（灰）、1 通过（绿）、2 有错误（橙）、3 不会（红） */
const DRILLS = [
  { k: 'recite', key: 'drillRecite' },
  { k: 'write', key: 'drillWrite' },
  { k: 'note', key: 'drillNote' },
  { k: 'trans', key: 'drillTrans' }
];

function isPoem(p) {
  if (!p) return false;
  if (String(p.subject || '') !== '语文') return false;
  return /《[^》]+》/.test(String(p.name || ''));
}

function kpDrillHtml(p, m) {
  if (isKid()) return '';
  if (!isPoem(p)) return '';
  const d = (m && m.drill && typeof m.drill === 'object') ? m.drill : {};
  const items = DRILLS.map(function (it) {
    const s = Number(d[it.k]) || 0;
    return '<button class="dr s' + s + '" type="button" data-drill="' + esc(p.id) + ':' + it.k + '"' +
      ' aria-label="' + esc(T[it.key]) + '" title="' + esc(T[it.key]) + '">' + esc(T[it.key]) + '</button>';
  }).join('');
  return '<span class="kp-drill">' + items + '</span>';
}

function kpDrillNext(p, kind) {
  const m = state.knowledge[p.id] && typeof state.knowledge[p.id] === 'object' ? state.knowledge[p.id] : (state.knowledge[p.id] = {});
  if (!m.drill || typeof m.drill !== 'object') m.drill = {};
  m.drill[kind] = (Number(m.drill[kind]) || 0) >= 3 ? 0 : (Number(m.drill[kind]) || 0) + 1;
  m.drillAt = Date.now();
  saveState();
  renderKp();
  const map = ['', 'drillTipOk', 'drillTipWarn', 'drillTipMiss'];
  const one = DRILLS.filter(function (x) { return x.k === kind; })[0] || { key: '' };
  toast(T[map[m.drill[kind]]].replace('{k}', one.key ? T[one.key] : kind));
}


function kpRowHtml(p) {
  const m = kpMastery(p.id);
  const lv = m ? m.level : 0;
  const last = m && m.lastAt ? T.kpLast.replace('{x}', kpAgoText(m)) : T.kpNever;
  const meta = [p.book + '·' + (p.unitNo ? '第' + p.unitNo + '单元' : T.kpUnitPre), p.unit, last, kpPlanText(m), kpWrongText(m)].filter(Boolean).join(' · ');
  const due = kpIsDue(m);
  const tag = due ? '<span class="kp-tag">' + esc(T.kpDue) + '</span>' : '';

  return '<div class="kp-row' + (due ? ' due' : '') + '" data-kp="' + esc(p.id) + '">' +
    '<span class="kp-dot l' + lv + '" aria-hidden="true"></span>' +
    '<span class="kp-main">' +
      '<span class="kp-name">' + esc(p.name) + '</span>' +
      '<span class="kp-meta">' + esc(meta) + '</span>' +
      kpDrillHtml(p, m) +
    '</span>' +
    tag +
    kpActsHtml(p.id) +
  '</div>';
}

/* 全册易错字：把各条记下的错字汇总，按错得多少排，考前抄一遍 */
function kpWrongAll(list) {
  const acc = {};
  (list || []).forEach(function (p) {
    const m = kpMastery(p.id);
    if (!m || !m.chars || typeof m.chars !== 'object') return;
    Object.keys(m.chars).forEach(function (c) {
      const n = Number(m.chars[c]) || 0;
      if (!c || !n) return;
      acc[c] = (acc[c] || 0) + n;
    });
  });
  return Object.keys(acc).sort(function (a, b) {
    return acc[b] - acc[a];
  }).map(function (c) { return { ch: c, n: acc[c] }; });
}

function renderKpWrong(list) {
  const card = document.getElementById('kpWrong');
  const box = document.getElementById('kpWrongChars');
  if (!card || !box) return;

  const chars = kpWrongAll(list);
  if (!chars.length) {
    card.hidden = true;
    box.innerHTML = '';
    return;
  }
  card.hidden = false;
  box.innerHTML = chars.slice(0, 20).map(function (it) {
    return '<span class="kp-char">' + esc(it.ch) + '<i>' + it.n + '</i></span>';
  }).join('');
}

/* 今日抽背卡：今天到期的按单元顺序抽几条，家长照着念 / 孩子背 / 点一下 */
function renderKpToday(list) {
  const card = document.getElementById('kpToday');
  const box = document.getElementById('kpTodayList');
  const more = document.getElementById('kpTodayMore');
  if (!card || !box) return;

  const due = list.filter(function (p) { return kpIsDue(kpMastery(p.id)); })
    .sort(function (a, b) { return a.unitNo - b.unitNo; });

  if (!due.length) {
    card.hidden = true;
    box.innerHTML = '';
    if (more) more.textContent = '';
    return;
  }

  card.hidden = false;
  const show = due.slice(0, KP_TODAY_MAX);
  if (more) more.textContent = due.length > show.length ? T.kpTodayMore.replace('{n}', due.length - show.length) : '';
  box.innerHTML = show.map(function (p) {
    const wrong = kpWrongText(kpMastery(p.id));
    return '<div class="kp-today-row" data-kp="' + esc(p.id) + '">' +
      '<span class="kp-today-main">' +
        '<span class="kp-today-name">' + esc(p.name) + '</span>' +
        (wrong ? '<span class="kp-today-wrong">' + esc(wrong) + '</span>' : '') +
      '</span>' +
      kpActsHtml(p.id) +
    '</div>';
  }).join('');
}

function renderKp() {
  const box = document.getElementById('kpSubs');
  const groups = document.getElementById('kpGroups');
  const empty = document.getElementById('kpEmpty');
  const digest = document.getElementById('kpDigest');
  if (!box || !groups || !empty || !digest) return;
  renderKpBook();

  const subsHtml = KP_SUBJECTS.map(function (s) {
    const has = kpAll().some(function (p) { return p.subject === s.key; });
    return '<button class="kp-sub' + (s.key === kpSubject ? ' on' : '') + '" type="button"' +
      ' role="tab" aria-selected="' + (s.key === kpSubject ? 'true' : 'false') + '"' +
      ' data-sub="' + esc(s.key) + '"' + (has ? '' : ' disabled') +
      ' title="' + esc(has ? T[s.labelKey] : T.kpSubTodo.replace('{subject}', T[s.labelKey])) + '">' +
      esc(T[s.labelKey]) + '</button>';
  }).join('');
  if (box.innerHTML !== subsHtml) box.innerHTML = subsHtml;

  const list = kpPoints();
  if (!list.length) {
    groups.innerHTML = '';
    renderKpToday([]);
    renderKpWrong([]);
    empty.hidden = false;
    empty.textContent = kpAll().length ? T.kpNoSub : T.kpEmpty;
    digest.textContent = '';
    return;
  }
  empty.hidden = true;
  renderKpToday(list);
  renderKpWrong(list);

  const doneAll = list.filter(function (p) { return kpLevel(p.id) >= 3; }).length;
  const dueAll = list.filter(function (p) { return kpIsDue(kpMastery(p.id)); }).length;
  digest.textContent = T.kpDigest.replace('{ok}', doneAll).replace('{all}', list.length) +
    (dueAll ? ' · ' + T.kpDigestDue.replace('{n}', dueAll) : '');

  const bucket = {};
  list.forEach(function (p) {
    const g = kpGroupOf(p);
    (bucket[g] = bucket[g] || []).push(p);
  });

  // 组顺序：先把语文固定的两组排前面，其余按第一次出现的顺序跟上
  const order = KP_GROUPS.map(function (g) { return g.key; });
  order.push('其他');
  Object.keys(bucket).forEach(function (k) {
    if (order.indexOf(k) < 0) order.push(k);
  });

  groups.innerHTML = order.filter(function (k) { return bucket[k]; }).map(function (key) {
    // 组内排序：今天到期的顶到最前（复习优先），其余一律按书的单元顺序，同单元再按掌握度
    const rows = bucket[key].slice().sort(function (a, b) {
      const da = kpIsDue(kpMastery(a.id)) ? 0 : 1;
      const db = kpIsDue(kpMastery(b.id)) ? 0 : 1;
      return da - db || a.unitNo - b.unitNo || kpLevel(a.id) - kpLevel(b.id);
    });
    const done = rows.filter(function (p) { return kpLevel(p.id) >= 3; }).length;
    return '<div class="kp-group">' +
      '<div class="kp-group-head">' +
        '<span class="kp-group-name">' + esc(kpGroupName(key)) + '</span>' +
        '<span class="kp-group-count">' + done + ' / ' + rows.length + '</span>' +
      '</div>' +
      rows.map(kpRowHtml).join('') +
    '</div>';
  }).join('');
}

function initKp() {
  const box = document.getElementById('kpSubs');
  const groups = document.getElementById('kpGroups');
  const refresh = document.getElementById('kpRefresh');
  if (box) {
    box.addEventListener('click', function (e) {
      const btn = e.target.closest('.kp-sub');
      if (!btn || btn.disabled) return;
      const sub = btn.dataset.sub;
      if (!sub || sub === kpSubject) return;
      kpSubject = sub;
      renderKp();
    });
  }

  // 记一次通过 / 卡住：只改掌握度，不写学习记录
  const actsClick = function (e) {
    const dr = e.target.closest('[data-drill]');
    if (dr) {
      if (isKid()) { toast(T.modeLocked); return; }
      const parts = String(dr.dataset.drill || '').split(':');
      const p = kpById(parts[0]);
      if (p) kpDrillNext(p, parts[1]);
      return;
    }
    const pass = e.target.closest('[data-kp-pass]');
    const fail = e.target.closest('[data-kp-fail]');
    if (!pass && !fail) return;
    if (isKid()) { toast(T.modeLocked); return; }

    const id = (pass || fail).dataset[pass ? 'kpPass' : 'kpFail'];
    if (fail) { openKpMiss(id); return; }   // 卡住先问一句错在哪儿，再记
    const res = kpMark(id, 'pass', T.kpPassDone);
    if (!res) return;

    renderKp();
    if (res.dup) toast(T.kpDupToday);
    else if (res.rewarded) toast(T.kpRewardToast);
  };
  if (groups) groups.addEventListener('click', actsClick);
  const todayBox = document.getElementById('kpTodayList');
  if (todayBox) todayBox.addEventListener('click', actsClick);

  if (refresh) refresh.addEventListener('click', renderKp);
}

/* ===== 记错了哪儿：错半句 + 错字，两个都是可选 ===== */
let kpMissId = '';

function openKpMiss(id) {
  const p = kpById(id);
  const dl = document.getElementById('kpMissDialog');
  const segBox = document.getElementById('kpMissSegs');
  if (!p || !dl || !segBox) return;
  kpMissId = id;
  const nm = document.getElementById('kpMissName');
  const inp = document.getElementById('kpMissChars');
  if (nm) nm.textContent = p.name;
  if (inp) inp.value = '';
  segBox.innerHTML = kpSegs(p).map(function (s) {
    return '<button class="kp-chip" type="button" data-seg="' + esc(s) + '">' + esc(s) + '</button>';
  }).join('') || '<span class="kp-miss-none">' + esc(T.kpMissNone) + '</span>';
  dl.classList.add('open');
}

function closeKpMiss() {
  const dl = document.getElementById('kpMissDialog');
  if (dl) dl.classList.remove('open');
  kpMissId = '';
}

function initKpMiss() {
  const dl = document.getElementById('kpMissDialog');
  const segBox = document.getElementById('kpMissSegs');
  const no = document.getElementById('kpMissNo');
  const yes = document.getElementById('kpMissYes');
  if (!dl) return;

  if (segBox) {
    segBox.addEventListener('click', function (e) {
      const chip = e.target.closest('.kp-chip');
      if (!chip) return;
      chip.classList.toggle('on');
    });
  }
  if (no) no.addEventListener('click', closeKpMiss);
  if (dl) dl.addEventListener('click', function (e) { if (e.target === dl) closeKpMiss(); });

  if (yes) {
    yes.addEventListener('click', function () {
      const id = kpMissId;
      if (!id) { closeKpMiss(); return; }
      const segs = segBox ? [].map.call(segBox.querySelectorAll('.kp-chip.on'), function (b) { return b.dataset.seg; }) : [];
      const raw = (document.getElementById('kpMissChars') || {}).value || '';
      const chars = raw.split(/[\s,，、;；]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s; }).slice(0, 8);
      closeKpMiss();
      const res = kpMark(id, 'fail', T.kpFailDone, { segs: segs, chars: chars });
      if (!res) return;
      renderKp();
      toast(segs.length || chars.length ? T.kpMissSaved : T.kpFailDone);
    });
  }
}

/* ===== 语音抽背：程序念半句，孩子接着背，家长只管点「背下来了 / 卡住了」 =====
 * 孩子全程不看屏幕；念完一条自动念下一条，念完报个数。
 */
let kpSpeakList = [];
let kpSpeakAt = 0;
let kpSpeakOk = 0;
let kpSpeakT0 = 0;
let kpSpeakMode = 'pick';                 // 抽背 / 背整首 / 根据释义背 / 背释义

const KP_MODES = ['pick', 'whole', 'bymean', 'mean'];
const KP_MODE_LABEL = { pick: 'kpModePick', whole: 'kpModeWhole', bymean: 'kpModeByMean', mean: 'kpModeMean' };

function kpSpeakBare(p) {
  return String((p && p.name) || '').replace(/（[^）]*）|\([^)]*\)/g, '').replace(/^背诵/, '').trim();
}

/* 名字里没有逗号的（《山行》《舟夜书所见》这种）当整首背：先报题目，再念第一句 */
function kpSpeakIsPoem(p) {
  return p.type === '古诗' || !/[，；。？！]/.test(kpSpeakBare(p));
}

/* 抽谁：今天到期的最先；没有到期的就从还没熟练的里按单元顺序抽 */
function kpSpeakPool() {
  const list = kpPoints();
  const due = list.filter(function (p) { return kpIsDue(kpMastery(p.id)); });
  if (due.length) return due.slice().sort(function (a, b) { return a.unitNo - b.unitNo; });
  return list.filter(function (p) { return kpLevel(p.id) < 3; })
    .sort(function (a, b) { return kpLevel(a.id) - kpLevel(b.id) || a.unitNo - b.unitNo; });
}

/* 答案对照：古诗把 keys 里的诗句按顺序连起来；名言直接用名字（去掉出处） */
function kpSpeakAnswer(p) {
  const title = kpSpeakBare(p);
  const norm = function (s) { return String(s || '').replace(/[《》（）()\s，。、；：？！]/g, ''); };
  const lines = (p.keys || []).filter(function (k) {
    const t = String(k || '').trim();
    return t.length >= 5 && norm(t) !== norm(title) && norm(title).indexOf(norm(t)) < 0;
  });
  if (lines.length >= 2) return lines.join('，');
  return String(p.name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
}

/* 释义：知识点里带 meaning 才有；没有就退回抽背，别硬问 */
function kpMean(p) {
  return String((p && p.meaning) || '').trim();
}

function kpSpeakSay() {
  const p = kpSpeakList[kpSpeakAt];
  if (!p) return;

  const n = kpSpeakAt + 1;
  const name = kpSpeakBare(p);
  const seg = kpSegs(p)[0] || name;
  const mean = kpMean(p);

  let line = '';
  if (kpSpeakMode === 'whole') {
    line = tpl(T.kpSpeakWhole, { n: n, name: name });
  } else if (kpSpeakMode === 'bymean') {
    if (!mean) { kpSpeakMode = 'pick'; syncKpModes(); toast(T.kpMeanNone); return; }
    line = tpl(T.kpSpeakByMean, { n: n, mean: mean });
  } else if (kpSpeakMode === 'mean') {
    line = tpl(T.kpSpeakMean, { n: n, name: name, seg: seg });
  } else {
    // 名字本身就是全部内容（英语单词这种），别再把它念两遍
    if (seg === name) line = tpl(T.kpSpeakWhole, { n: n, name: name });
    else line = kpSpeakIsPoem(p)
      ? tpl(T.kpSpeakPoem, { n: n, name: name, seg: seg })
      : tpl(T.kpSpeakLine, { n: n, seg: seg });
  }

  speak(line);
}

function syncKpModes() {
  const box = document.getElementById('kpSpeakModes');
  if (!box) return;
  KP_MODES.forEach(function (m) {
    const b = box.querySelector('[data-kpmode=' + m + ']');
    if (b) b.classList.toggle('on', m === kpSpeakMode);
  });
}

function kpSpeakShow() {
  const dl = document.getElementById('kpSpeakDialog');
  const step = document.getElementById('kpSpeakStep');
  const q = document.getElementById('kpSpeakQ');
  if (!dl || !step || !q) return;

  if (kpSpeakAt >= kpSpeakList.length) { kpSpeakEnd(); return; }

  const p = kpSpeakList[kpSpeakAt];
  const seg = kpSegs(p)[0] || kpSpeakBare(p);
  const name = kpSpeakBare(p);

  // 这条没写释义：释义类背法退回抽背，别让家长对着空释义发愣
  if ((kpSpeakMode === 'bymean' || kpSpeakMode === 'mean') && !kpMean(p)) {
    kpSpeakMode = 'pick';
    toast(T.kpMeanNone);
  }

  step.textContent = (kpSpeakAt + 1) + ' / ' + kpSpeakList.length;

  if (kpSpeakMode === 'whole') {
    q.textContent = name + ' · 从头背一遍';
  } else if (kpSpeakMode === 'bymean') {
    q.textContent = '释义：' + (kpMean(p) || '（这条还没写释义）');
  } else if (kpSpeakMode === 'mean') {
    q.textContent = name + ' · ' + seg + ' → 说说意思';
  } else {
    q.textContent = seg === name ? name : (kpSpeakIsPoem(p) ? name + ' · ' + seg : seg);
  }

  // 答案对照：家长照着这段看孩子接得对不对
  const aBox = document.getElementById('kpSpeakA');
  const aVal = document.getElementById('kpSpeakAV');
  const aKey = aBox ? aBox.querySelector('.kp-speak-a-k') : null;
  if (aBox && aVal) {
    const ans = kpSpeakMode === 'mean' ? kpMean(p) : kpSpeakAnswer(p);
    aVal.textContent = ans;
    if (aKey) aKey.textContent = kpSpeakMode === 'mean' ? T.kpMeanTitle : T.kpSpeakAnswerTitle;
    aBox.hidden = !ans;
  }

  syncKpModes();
  syncVoiceBtn();

  dl.classList.add('open');
  kpSpeakSay();
}

function kpSpeakStart() {
  const pool = kpSpeakPool();
  if (!pool.length) { toast(T.kpSpeakNone); return; }

  // 抽背必须出声：声音关着就先打开
  if (!soundPref().on) {
    state.sound = soundPref();
    state.sound.on = true;
    saveState();
    syncSoundBtn();
  }
  unlockAudio();

  kpSpeakList = pool.slice(0, KP_TODAY_MAX);
  kpSpeakAt = 0;
  kpSpeakOk = 0;
  kpSpeakT0 = Date.now();     // 抽背也算一次学习，结束记进记录里
  kpSpeakShow();
}

function kpSpeakClose() {
  const dl = document.getElementById('kpSpeakDialog');
  if (dl) dl.classList.remove('open');
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  kpSpeakList = [];
  kpSpeakAt = 0;
}

function kpSpeakEnd() {
  const all = kpSpeakList.length;
  const ok = kpSpeakOk;
  const t0 = kpSpeakT0;
  kpSpeakT0 = 0;
  kpSpeakClose();

  // 记一条学习记录：type 还是 study，名字带上用的哪种背法，记录页一眼分得清
  if (t0 && all) {
    const modeName = T[KP_MODE_LABEL[kpSpeakMode]] || '';
    pushRecord('study', t0, Date.now(), tpl(T.kpReciteModeName, { mode: modeName, ok: ok, all: all }));
    saveState();
  }

  renderKp();
  const msg = T.kpSpeakDone.replace('{ok}', ok).replace('{all}', all);
  speak(msg);
  toast(msg);
}

function kpSpeakNext(kind) {
  const p = kpSpeakList[kpSpeakAt];
  if (!p) { kpSpeakClose(); return; }
  if (kind === 'pass') {
    kpSpeakOk += 1;
    const r = kpMark(p.id, 'pass', T.kpPassDone);
    if (r && r.rewarded) speak(T.kpRewardSpeak);   // 连过三次，当场报一句
  } else {
    kpMark(p.id, 'fail', T.kpFailDone);
  }
  kpSpeakAt += 1;
  kpSpeakShow();
}

/* 作业做完顺手抽背：只有背诵类作业、且今天确实有该复习的，才弹出来，别打扰 */
const KP_RECITE_RE = /背|默写|听写|古诗|日积月累|园地/;

function kpHwRecite(title) {
  if (!KP_RECITE_RE.test(String(title || ''))) return;
  if (!kpAll().length) return;
  const due = kpPoints().filter(function (p) { return kpIsDue(kpMastery(p.id)); });
  if (!due.length) return;
  kpSpeakStart();
}

function initKpSpeak() {
  const btn = document.getElementById('kpSpeakBtn');
  const pass = document.getElementById('kpSpeakPass');
  const fail = document.getElementById('kpSpeakFail');
  const again = document.getElementById('kpSpeakAgain');
  const dl = document.getElementById('kpSpeakDialog');
  if (btn) btn.addEventListener('click', kpSpeakStart);
  if (pass) pass.addEventListener('click', function () { kpSpeakNext('pass'); });
  if (fail) fail.addEventListener('click', function () { kpSpeakNext('fail'); });
  if (again) again.addEventListener('click', kpSpeakSay);
  if (dl) dl.addEventListener('click', function (e) { if (e.target === dl) kpSpeakClose(); });

  // 念书的声音：点开列表试听，选好存下来
  const voiceBtn = document.getElementById('kpSpeakVoice');
  if (voiceBtn) voiceBtn.addEventListener('click', openVoiceDialog);
  const voiceBox = document.getElementById('voiceList');
  if (voiceBox) {
    voiceBox.addEventListener('click', function (e) {
      const it = e.target.closest('[data-voice]');
      if (!it) return;
      const name = it.getAttribute('data-voice');
      state.sound = soundPref();
      state.sound.voice = name;
      saveState();
      tryVoice(name);
      renderVoiceList();
      syncVoiceBtn();
    });
  }
  const voiceClose = document.getElementById('voiceClose');
  if (voiceClose) voiceClose.addEventListener('click', closeVoiceDialog);

  if (window.speechSynthesis) {
    const reVoice = function () { syncVoiceList(); syncVoiceBtn(); };
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', reVoice);
    else speechSynthesis.onvoiceschanged = reVoice;
    syncVoiceBtn();
  }

  // 四种背法：点了就换，当前这条重新念一遍
  const modes = document.getElementById('kpSpeakModes');
  if (modes) {
    modes.addEventListener('click', function (e) {
      const m = e.target.closest('[data-kpmode]');
      if (!m) return;
      const next = m.getAttribute('data-kpmode');
      const p = kpSpeakList[kpSpeakAt];
      // 条目没写释义，两种释义背法念不出来，切过去也白切：挡住并保持原样
      if ((next === 'bymean' || next === 'mean') && p && !kpMean(p)) {
        toast(T.kpMeanNone);
        kpSpeakShow();          // 重刷一次，题干和当前模式保持一致
        return;
      }
      kpSpeakMode = next;
      kpSpeakShow();
    });
  }
}

/* 今天的学习按「轮」分：两段学习之间空了 5 分钟以上（歇够了、去上厕所久了）才算新的一轮；
   5 分钟以内的小歇、上个厕所、按「一会再写」很快回来，都还是同一轮 */
const ROUND_GAP_MS = 5 * 60 * 1000;

function studyRounds(k, now) {
  const at = now || Date.now();
  const all = recordsOfDay(k).slice().sort(function (a, b) { return a.start - b.start; });
  const rounds = [];
  let cur = null;
  let lastStudyEnd = 0;

  function pushRound() {
    cur = { items: [], sec: 0, byName: {} };
    rounds.push(cur);
  }

  function addPart(name, sec, running) {
    cur.sec += sec;
    const hit = cur.byName[name];
    if (hit) {
      hit.sec += sec;
      hit.running = hit.running || running;
      return;
    }
    const one = { name: name, sec: sec, running: running };
    cur.byName[name] = one;
    cur.items.push(one);
  }

  function newRound(startAt) {
    // 上一段学完之后空出来的时间：够 5 分钟就是新的一轮（歇得久，空出来的时间自然就长）
    const gap = lastStudyEnd ? startAt - lastStudyEnd : 0;
    return !cur || gap > ROUND_GAP_MS;
  }

  all.forEach(function (r) {
    // 休息、吃饭、上厕所都只有一件事：把时间空出来
    if (r.key !== 'study') return;
    // recordsOfDay 会把「正在学的那一段」接在末尾，下面单独并一次，这里跳过免得算两遍
    if (r.live) return;

    if (newRound(r.start)) pushRound();
    addPart(r.name || '', r.seconds, false);
    lastStudyEnd = r.end;
  });

  // 正在学的这一段并进去；休息中就不加，只留已经学完的
  const f = state.focus;
  if (f && f.phase === 'work') {
    if (newRound(f.start)) pushRound();
    addPart(f.name || '', Math.max(0, Math.floor((at - f.start) / 1000)), true);
  }

  return rounds;
}

/* 本轮都发生了什么：各段学习 + 中间那些短暂的休息，按时间从近到远排。
   两段学习之间空了 5 分钟以上就算上一轮，所以能进来的休息一定是短歇 */
function roundRows(now) {
  const at = now || Date.now();
  const all = recordsOfDay(todayKey());
  const study = all.filter(function (r) { return r.key === 'study'; });
  if (!study.length) return [];

  // 从最近一段往回走，碰上 5 分钟以上的空档就停：那就是本轮的起点
  let first = study.length - 1;
  for (let i = study.length - 1; i > 0; i--) {
    if (study[i].start - study[i - 1].end > ROUND_GAP_MS) break;
    first = i - 1;
  }
  const from = study[first].start;

  const rows = [];
  study.slice(first).forEach(function (r) {
    rows.push({
      kind: 'study',
      start: r.start,
      name: r.name || '',
      sec: r.seconds,
      est: r.live ? safeNum(state.focus && state.focus.est, 0) : safeNum(r.est, 0),
      live: !!r.live
    });
  });

  all.forEach(function (r) {
    if (r.key !== 'break' && r.key !== TOILET_KEY) return;
    if (r.start < from || r.start > at) return;
    const act = r.key === 'break' ? null : ALL[r.key];
    rows.push({
      kind: 'rest',
      start: r.start,
      sec: r.seconds,
      ico: r.key === 'break' ? '🛋️' : ((act && act.ico) || '🚻'),
      label: r.key === 'break' ? T.restLabel : ((act && act.label) || T.curToilet)
    });
  });

  rows.sort(function (a, b) { return b.start - a.start; });
  return rows;
}

/* 今天学了几轮（正在学的这轮也算） */
function roundCountToday(now) {
  return studyRounds(todayKey(), now).length;
}

/* 明细表格展开 / 收起 */
function setPartsOpen(v) {
  partsOpen = !!v;
  try { localStorage.setItem(PARTS_KEY, partsOpen ? '1' : '0'); } catch (e) {}
  renderParts();
}

/* 清单：第一轮的内容放一起、第二轮放一起，正在学的那项跟着秒走 */
function renderParts(rounds) {
  const box = document.getElementById('partList');
  const wrap = document.getElementById('partsBox');
  if (!box || !wrap) return;

  const list = rounds || studyRounds(todayKey());
  const btn = document.getElementById('partsToggle');

  // 明细是回看用的，跟此刻在学还是在吃晚饭没关系，一直摆在这儿
  if (!list.length) {
    wrap.hidden = true;
    box.hidden = true;
    if (box.innerHTML) box.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  box.hidden = !partsOpen;
  if (btn) btn.setAttribute('aria-expanded', partsOpen ? 'true' : 'false');

  if (!partsOpen) return;    // 收着的时候不用重画表格

  box.innerHTML =
    '<div class="parts-head">' +
      '<span>' + esc(T.partColTask) + '</span>' +
      '<span>' + esc(T.partColTime) + '</span>' +
    '</div>' +
    list.map(function (rd, ri) {
      const rows = rd.items.map(function (p, i) {
        const est = p.running && state.focus ? safeNum(state.focus.est, 0) : 0;
        const times = p.running && state.focus ? safeNum(state.focus.part, 1) : 0;
        return '<div class="part-row' + (p.running ? ' on' : '') + '">' +
          '<span class="part-name">' + esc(p.name || T.partNoName) +
            (p.running ? '<span class="part-live">' + esc(T.partLive) + '</span>' : '') +
            (times > 1 ? '<span class="part-times">' + esc(tpl(T.partTimes, { n: times })) + '</span>' : '') +
            (est ? '<span class="part-est">' + esc(tpl(T.partEst, { n: est })) + '</span>' : '') +
          '</span>' +
          '<span class="part-dur">' + esc(fmtClock(p.sec)) + '</span>' +
        '</div>';
      }).join('');

      return '<div class="round">' +
        '<div class="round-head">' +
          '<span class="round-title">' + esc(tpl(T.roundHead, { n: ri + 1 })) + '</span>' +
          '<span class="round-sum">' + esc(fmtDur(rd.sec)) + '</span>' +
        '</div>' + rows +
      '</div>';
    }).join('');
}

/* 当前状态区：一层是学习整体（第几次、这一轮多久、今日学习），二层是在学哪一项 */
/* 今天休息了多少：除了学习，其余时间都算休息——做事、休息、发呆、什么都没干都算
   算法：从今天第一件事发生到现在，减掉学习的那部分 */
function restSecToday(now) {
  const at = now || Date.now();
  const list = todayRecords();

  let first = 0;
  const spans = [];

  list.forEach(function (r) {
    if (!first || r.start < first) first = r.start;
    if (r.key !== 'study') return;
    const a = r.start;
    const b = Math.min(r.start + (r.seconds || 0) * 1000, at);
    if (b > a) spans.push([a, b]);
  });

  const f = state.focus;
  if (f) {
    if (!first || f.start < first) first = f.start;
    if (f.phase === 'work' && at > f.start) spans.push([f.start, at]);
  }
  if (state.running && (!first || state.running.start < first)) first = state.running.start;

  if (!first) return 0;

  /* 学习段可能重叠（比如两个标签页同时计时）：取并集，别重复扣 */
  spans.sort(function (x, y) { return x[0] - y[0]; });
  let studied = 0;
  let s = 0;
  let e = 0;
  spans.forEach(function (p) {
    if (!e) { s = p[0]; e = p[1]; return; }
    if (p[0] > e) { studied += e - s; s = p[0]; e = p[1]; }
    else if (p[1] > e) e = p[1];
  });
  if (e) studied += e - s;

  return Math.max(0, (at - first - studied) / 1000);
}

/* 今天最后一件事什么时候结束的：空闲的休息钟从这里开始走 */
function lastRecordEnd() {
  let end = 0;
  todayRecords().forEach(function (r) { if (r.end > end) end = r.end; });
  return end;
}

function renderCurStatus(rounds, todaySec) {
  const box = document.getElementById('curStatus');
  if (!box) return;

  // 跟学习卡同一套渐变：从学习卡的 grad 取色，只设一次
  if (!box.dataset.grad) {
    const st = BTNS.filter(function (a) { return a.pomodoro && a.grad; })[0];
    if (st) {
      box.style.setProperty('--ga', st.grad[0]);
      box.style.setProperty('--gb', st.grad[1]);
    }
    box.dataset.grad = '1';
  }

  const f = state.focus;
  const list = rounds || studyRounds(todayKey());
  const act = state.running
    ? BTNS.filter(function (a) { return a.key === state.running.key; })[0]
    : null;
  const studyAct = BTNS.filter(function (a) { return a.pomodoro; })[0];

  if (!list.length && !f && !act) {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  /* 第一层：现在在做的事 + 右边一句关键数字（离歇眼睛几分 / 已歇多久 / 已用多久） */
  const lv1 = document.getElementById('curLv1');
  const hasStudy = list.length > 0 || !!f;
  const runningAct = state.running ? (ALL[state.running.key] || null) : null;

  if (lv1) lv1.hidden = !hasStudy && !runningAct;

  const icoEl = document.getElementById('curIco');
  const nameEl = document.getElementById('curStudy');
  const restEl = document.getElementById('curRest');
  const segNowEl = document.getElementById('curSegNow');
  // 右边这块平时是白字，只有「本轮学习时间」会带颜色（正常绿、超 25 分红），先清掉
  restEl.classList.remove('ok', 'over');
  // 本段计时只在真在学的时候出现，其余状态先收起来
  if (segNowEl) { segNowEl.hidden = true; segNowEl.textContent = ''; }

  if (runningAct) {
    // 吃晚饭、上厕所这些：只写活动名 + 这一趟已经多久
    const elapsed = Math.max(0, Math.floor((Date.now() - state.running.start) / 1000));
    icoEl.textContent = runningAct.ico;
    nameEl.textContent = runningAct.label;
    restEl.textContent = tpl(T.curActUsed, { clock: fmtClock(elapsed) });
  } else if (f && f.phase === 'break') {
    // 停下学习在休息：右边写已经歇了多久
    const elapsed = Math.max(0, Math.floor((Date.now() - f.start) / 1000));
    const cap = safeNum(CFG.timing.restMaxMin, 30) * 60;
    icoEl.textContent = '🛋️';
    nameEl.textContent = T.restLabel;
    restEl.textContent = tpl(T.curRestGo, { clock: fmtClock(Math.min(elapsed, cap)) }) +
      (elapsed >= cap ? ' · ' + T.curRestOver : '');
  } else if (!f && !state.running && hasStudy) {
    // 手上没有任何在跑的事：也是在休息，从上一件事结束起算
    const from = lastRecordEnd() || Date.now();
    const elapsed = Math.max(0, Math.floor((Date.now() - from) / 1000));
    icoEl.textContent = '🛋️';
    nameEl.textContent = T.restLabel;
    restEl.textContent = tpl(T.curRestGo, { clock: fmtClock(elapsed) });
  } else if (studyAct) {
    // 学习中：左边「学习 · 作业名」，右边「本轮已学 N 分」——正常绿字，超过 25 分钟红字
    icoEl.textContent = studyAct.ico;
    nameEl.textContent = (f && f.name) ? tpl(T.curLearnHead, { name: f.name }) : studyAct.label;
    const roundSec = roundStudySec();
    restEl.textContent = tpl(T.curRoundTime, { dur: fmtClock(roundSec) });
    restEl.classList.add(roundSec > EYE_RED_SEC ? 'over' : 'ok');
  }

  /* 第二层：本轮做的各段 + 中间的短歇（每段自己用时 + 比预计快还是慢），正在进行的排最前 */
  const lv2 = document.getElementById('curLv2');
  const tasksBox = document.getElementById('curTasks');
  const studying = !!f && f.phase === 'work';

  if (lv2 && tasksBox && studying) {
    const at = Date.now();

    // 只列「本轮」发生过的事：正在学的排最前，其余按时间从近到远（昨天上午学的不混进来）
    const runs = roundRows(at);
    const rows = runs.slice(0, 6);         // 行数太多只留最近 6 行，不滚动
    const todayStat = todayStatByName(at); // 每项今天几次、一共多久，都塞在时长后面那颗胶囊里

    // 段号只给学习行：本轮最早的算第 1 段，休息行不编号
    const noOf = new Map();
    runs.filter(function (r) { return r.kind === 'study'; })
      .slice().reverse()
      .forEach(function (r, i) { noOf.set(r, i + 1); });

    lv2.hidden = false;
    const html = rows.map(function (r) {
      // 短歇那几行：一个图标 + 休息/上厕所 + 歇了多久，不带段号和今天胶囊
      if (r.kind === 'rest') {
        return '<div class="cur-task-row rest">' +
          '<span class="cur-seg-no">' + esc(r.ico) + '</span>' +
          '<span class="cur-seg-name">' + esc(r.label) + '</span>' +
          '<span class="cur-seg-dur">' + esc(fmtClock(r.sec)) + '</span>' +
        '</div>';
      }

      // 设过预计就算「还剩多少」，超了就报超时多久，一律 mm:ss
      const leftSec = r.est > 0 ? Math.round(r.est * 60) - r.sec : 0;
      let tag = '';
      if (r.est > 0 && leftSec > 0) {
        tag = '<span class="cur-seg-tag fast">' + esc(tpl(T.curSegLeft, { dur: fmtClock(leftSec) })) + '</span>';
      } else if (r.est > 0 && leftSec < 0) {
        tag = '<span class="cur-seg-tag slow">' + esc(tpl(T.curSegOver, { dur: fmtClock(-leftSec) })) + '</span>';
      }
      const nameKey = (r.name || '').trim();
      const stat = todayStat[nameKey] || { sec: r.sec, times: 1 };
      return '<div class="cur-task-row' + (r.live ? ' on' : '') + '">' +
        '<span class="cur-seg-no">' + esc(tpl(T.curSegNo, { n: noOf.get(r) || 1 })) + '</span>' +
        '<span class="cur-seg-name">' + esc(nameKey || T.partNoName) + '</span>' +
        '<span class="cur-seg-dur">' + esc(fmtClock(r.sec)) + '</span>' +
        '<span class="cur-seg-today">' + esc(tpl(T.curSegToday, { n: stat.times, dur: fmtClock(stat.sec) })) + '</span>' +
        tag +
      '</div>';
    }).join('');

    // 秒针每 0.5 秒跑一次，内容没变就别重排 DOM
    if (tasksBox.__html !== html) {
      tasksBox.innerHTML = html;
      tasksBox.__html = html;
    }

    // 右上角：这一段正在走的钟（「本轮已学」是整轮加起来，两个一起看才对得上）
    if (segNowEl) {
      const liveRow = runs.filter(function (r) { return r.live; })[0];
      const liveSec = liveRow ? liveRow.sec : 0;
      segNowEl.hidden = !(liveSec > 0);
      const txt = liveSec > 0 ? fmtClock(liveSec) : '';
      if (segNowEl.textContent !== txt) segNowEl.textContent = txt;
    }

  } else if (lv2) {
    lv2.hidden = true;
  }

  const stop = document.getElementById('curStop');
  // 学习用「完成」，休息用「结束休息」，这颗只留给别的活动
  if (stop) stop.hidden = !state.running;
}

/* 今天每一项花了多久、学了几次（各轮都算，正在学的这段也算一次） */
function todayStatByName(now) {
  const out = {};
  recordsOfDay(todayKey()).forEach(function (r) {
    if (r.key !== 'study') return;
    const k = (r.name || '').trim();
    if (!k) return;
    const one = out[k] || (out[k] = { sec: 0, times: 0 });
    // recordsOfDay 把正在学的那段接在末尾，秒数是现算的
    one.sec += Math.max(0, r.seconds || 0);
    one.times += 1;
  });
  return out;
}

/* 这一轮已经学了多久（秒，含正在学的这一段）；轮次和明细里的段号是同一套规则，歇够 5 分钟才归零 */
function roundStudySec(now) {
  const list = studyRounds(todayKey(), now);
  const last = list.length ? list[list.length - 1] : null;
  return last ? Math.max(0, last.sec) : 0;
}

/* 离该歇眼睛还有几分钟：按连续坐着的时间往下跌，中间真休息过才重算 */
function sitLeftMin(now) {
  const at = now || Date.now();
  const capMin = safeNum(CFG.timing.restMaxMin, 30);
  let start = (state.focus && state.focus.phase === 'work') ? state.focus.start : at;

  const today = recordsOfDay(todayKey()).slice().sort(function (a, b) { return a.start - b.start; });
  for (let i = today.length - 1; i >= 0; i--) {
    if (today[i].key !== 'study') break;   // 中间歇过（休息、吃饭），链子断在这儿
    start = today[i].start;
  }

  const used = Math.max(0, Math.floor((at - start) / 1000));
  return Math.max(0, Math.ceil((capMin * 60 - used) / 60));
}

/* 卡头下面那一条：今天到期该复习的几条，家长一眼看见，点一下直接去抽背 */
function syncStudyReview() {
  const b = document.getElementById('studyReview');
  if (!b) return;

  const n = kpAll().filter(function (p) { return kpIsDue(kpMastery(p.id)); }).length;
  b.hidden = n <= 0;
  if (n <= 0) return;

  const txt = tpl(T.studyReview, { n: n });
  if (b.textContent !== txt) b.textContent = txt;
}

function renderButtons() {
  const list = todayRecords();
  const now = Date.now();

  BTNS.forEach(function (a) {
    const btn = document.querySelector('.act[data-key="' + a.key + '"]');
    if (!btn) return;
    const sub = btn.querySelector('[data-sub]');
    const total = sumBy(list, a.key);

    if (a.pomodoro) {
      const rounds = studyRounds(todayKey(), now);

      // 今日学习综合时间：已结算的 + 这一段已经跑掉的（休息不算）
      let studySec = total;
      if (state.focus && state.focus.phase === 'work') {
        studySec += Math.max(0, Math.floor((now - state.focus.start) / 1000));
      }

      // 卡头这一行（第几次、这一轮多久、今日学习）都搬到「当前状态」区去了，
      // 这里只留卡片的选中态和预计时长回填
      btn.classList.toggle('active', !!state.focus);
      btn.classList.toggle('breaking', !!(state.focus && state.focus.phase === 'break'));
      syncStudyBtns();                  // 卡头按钮：没学「确定」，在学「完成」
      syncStudyReview();                // 卡头下面：今天该复习几条
      if (state.focus && typeof state.focus.est === 'number' && state.focus.est !== estDraft) {
        estDraft = state.focus.est;
      }
      syncEstOpts();

      renderParts(rounds);
      renderCurStatus(rounds, studySec);
      return;
    }

    const isRunning = state.running && state.running.key === a.key;
    let sec = total;

    if (isRunning) {
      sec += Math.floor((now - state.running.start) / 1000);
      btn.classList.add('active');
      sub.textContent = tpl(T.subMiniRunning, { clock: fmtClock(sec) });
    } else {
      btn.classList.remove('active');
      // 迷你按钮位置窄：没记录时就空着，不写「0 分」占地方
      sub.textContent = sec > 0 ? tpl(T.subMini, { dur: fmtDur(sec) }) : '';
    }
  });

  renderHabits();
}

/* 今日累计：放在记录卡标题下面，跟着记录一起看 */
function isTodayKey(k) { return k === todayKey(); }

function renderSummary() {
  const k = dayPick;
  const list = recordsOfDay(k);
  const now = Date.now();
  let total = 0;
  list.forEach(function (r) { total += r.seconds; });

  // 只有看今天时，正在进行的活动/专注才算进合计
  if (isTodayKey(k)) {
    if (state.running) {
      total += Math.floor((now - state.running.start) / 1000);
    }

    if (state.focus) {
      total += Math.max(0, Math.floor((now - state.focus.start) / 1000));
    }
  }

  document.getElementById('todayTotal').textContent =
    tpl(T.totalLine, { total: fmtDur(Math.round(total)), n: list.length });

  // 学习期间上厕所的次数：有才显示，没有就整行不占位
  const tip = document.getElementById('interruptTip');
  if (tip) {
    const n = isTodayKey(k) ? toiletInterruptsToday() : 0;
    tip.hidden = n === 0;
    tip.textContent = n ? tpl(T.interruptLine, { n: n }) : '';
  }

  // 日报只对今天生成；回头看历史时把按钮收起来
  const rep = document.getElementById('reportBtn');
  if (rep) rep.hidden = !isTodayKey(k);

  const dInp = document.getElementById('dayInput');
  if (dInp && dInp.value !== k) dInp.value = k;
}

/* 今天学习被上厕所打断了几次 */
function toiletInterruptsToday() {
  return todayRecords().filter(function (r) {
    return r.key === TOILET_KEY && r.interrupt === true;
  }).length;
}

/* 普通活动：一行一条，右侧时长徽标 */
function buildRecRow(r) {
  // 休息不是首页上的按钮，但记录里要有个正经名字和颜色
  const a = r.key === 'break'
    ? {
        label: T.restLabel,
        main: (ALL['rest'] && ALL['rest'].main) || '#22c3e6',
        tint: (ALL['rest'] && ALL['rest'].tint) || '#ddf6fc'
      }
    : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback, tint: CFG.palette.track });
  const title = r.name ? r.name : a.label;
  const span = tpl(T.timeRange, { start: fmtHM(r.start), end: fmtHM(r.end) });

  // 学习那块上面已经有「学习」标题；没写名字的记录标题就是类型本身，都不用再标一遍
  const typeTag = (r.key === 'study' || !r.name)
    ? ''
    : '<span class="rec-type" style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
        esc(a.label) + '</span>';

  const li = document.createElement('li');
  li.className = 'rec';
  li.dataset.rec = r.id;
  li.innerHTML =
    '<span class="rec-dot" style="background:' + a.main + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + typeTag + esc(title) +
        (r.cut ? '<span class="rec-tag">' + esc(T.cutTag) + '</span>' : '') +
        (isPendingRec(r) ? '<span class="rec-tag pending-tag" title="' + esc(T.pendingTagTip) + '">' + esc(T.pendingTag) + '</span>' : '') +
      '</span>' +
      '<span class="rec-time">' + esc(span) + '</span>' +
    '</span>' +
    '<span class="rec-dur" style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
      esc(fmtDur(r.seconds)) +
    '</span>';
  return li;
}

/* 正在跑的那一段：单独一行，秒数每秒往上走，不用等收尾才出现在记录里 */
/* 今天这一项累计多久（含正在学的这一段）：练字这种一天要练好几回的，光看本段看不出总量 */
function liveTotalSec(r) {
  if (!r) return 0;
  const k = todayKey();
  const name = r.name || '';
  let t = Number(r.seconds) || 0;
  state.records.forEach(function (rec) {
    if (rec.live) return;
    if (rec.key !== r.key) return;
    if ((rec.name || '') !== name) return;
    if (dayKey(rec.start) !== k) return;
    t += safeNum(rec.seconds, 0);
  });
  return t;
}

function buildLiveRow(r) {
  const a = r.key === 'break'
    ? {
        label: T.restLabel,
        main: (ALL['rest'] && ALL['rest'].main) || '#22c3e6',
        tint: (ALL['rest'] && ALL['rest'].tint) || '#ddf6fc'
      }
    : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback, tint: CFG.palette.track });

  const title = r.key === 'study' ? (r.name || T.studyUntagged) : a.label;

  const li = document.createElement('li');
  li.className = 'rec live';
  li.dataset.live = '1';
  li.innerHTML =
    '<span class="rec-dot" style="background:' + a.main + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + esc(title) +
        '<span class="rec-tag live-tag">' + esc(T.liveTag) + '</span>' +
      '</span>' +
      // 结束时间留白：和下面那些行对齐，等这一段收尾再补上
      '<span class="rec-time">' + esc(tpl(T.timeRange, { start: fmtHM(r.start), end: '' })) + '</span>' +
    '</span>' +
    '<span class="rec-dur" data-live-dur style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
      esc(fmtClock(r.seconds)) +
    '</span>' +
    // 当前这段的计时后面跟上今天这一项的累计，别把两个数混成一个
    '<span class="rec-total" data-live-total title="' + esc(T.liveTotalTip) + '">' +
      esc(tpl(T.liveTotal, { clock: fmtClock(liveTotalSec(r)) })) +
    '</span>';
  return li;
}

/* 学习块默认只看标签累计，点开才看每一段 */
let studyOpenSegs = false;

/* 学习：所有段落合成一块，先给整天时长；分项只算「本轮」，不把几轮加在一起 */
function buildStudyGroup(list) {
  const act = ALL.study;
  const total = list.reduce(function (sum, r) { return sum + r.seconds; }, 0);

  // 本轮 = 这天最后一轮（歇够 5 分钟后的那一轮）；分项照它算，跨轮不累加
  const rounds = studyRounds(dayPick);
  const cur = rounds.length ? rounds[rounds.length - 1] : null;

  let tags;
  if (cur) {
    tags = cur.items.map(function (it) {
      return { name: it.name || T.studyUntagged, sec: it.sec };
    });
  } else {
    tags = [];
    const at0 = {};
    list.forEach(function (r) {
      const name = r.name || T.studyUntagged;
      if (!(name in at0)) { at0[name] = tags.length; tags.push({ name: name, sec: 0 }); }
      tags[at0[name]].sec += r.seconds;
    });
  }
  tags.sort(function (a, b) { return b.sec - a.sec; });
  // 标签配色跟日报一致：同一份数据换个地方看还是同一个颜色
  tags.forEach(function (t, i) { t.color = CFG.palette.study[i % CFG.palette.study.length]; });

  const newest = list[0];
  const oldest = list[list.length - 1];
  const span = tpl(T.studyMeta, { n: list.length, start: fmtHM(oldest.start), end: fmtHM(newest.end) });
  // 没进数据仓的那几段单独标出来，一眼知道哪些还只在本机
  const pendN = list.filter(isPendingRec).length;

  const li = document.createElement('li');
  li.className = 'grp';
  li.innerHTML =
    '<div class="grp-head">' +
      '<span class="rec-dot" style="background:' + act.main + '"></span>' +
      '<span class="rec-main">' +
        '<span class="rec-name">' + esc(act.label) + '</span>' +
        '<span class="rec-time">' + esc(span) +
          (pendN ? '<span class="rec-tag pending-tag">' + esc(tpl(T.pendingTagGrp, { n: pendN })) + '</span>' : '') +
        '</span>' +
      '</span>' +
      '<span class="rec-dur" style="color:' + act.main + ';background:' + act.tint + '">' + esc(fmtDur(total)) + '</span>' +
    '</div>' +
    '<div class="tag-list">' +
      (cur ? '<span class="tag-scope">' + esc(T.roundScope) + '</span>' : '') +
      tags.map(function (t) {
        return '<span class="tag">' +
          '<span class="tag-name">' + esc(t.name) + '</span>' +
          '<span class="tag-time" style="color:' + t.color + '">' + esc(fmtDur(t.sec)) + '</span>' +
        '</span>';
      }).join('') +
    '</div>' +
    (studyOpenSegs
      ? '<ul class="seg-list">' +
          list.map(function (r) {
            return '<li class="seg" data-rec="' + r.id + '">' +
              '<span class="seg-time">' + esc(tpl(T.timeRange, { start: fmtHM(r.start), end: fmtHM(r.end) })) + '</span>' +
              '<span class="seg-name">' + esc(r.name || T.studyUntagged) +
                (isPendingRec(r) ? '<span class="rec-tag pending-tag">' + esc(T.pendingTag) + '</span>' : '') +
              '</span>' +
              '<span class="seg-dur">' + esc(fmtDur(r.seconds)) + '</span>' +
            '</li>';
          }).join('') +
        '</ul>'
      : '') +
    '<button class="grp-toggle" type="button">' + esc(T.recSegs) + '</button>';
  return li;
}

function renderList() {
  const ul = document.getElementById('recList');
  const sl = document.getElementById('studyList');
  const empty = document.getElementById('emptyTip');
  const list = recordsOfDay(dayPick).slice().sort(function (a, b) { return b.start - a.start; });
  const focus = tlFocusOf();

  ul.innerHTML = '';
  if (sl) sl.innerHTML = '';
  empty.style.display = list.length ? 'none' : 'block';

  const study = list.filter(function (r) { return r.key === 'study' && !r.live; });
  const live = list.filter(function (r) { return r.live; })[0] || null;
  // 平时只摊开「学习」，其他都收着，等点时间轴上的色块再露出来。
  // 但一整天没有学习记录时别折叠，不然页面一片空白。
  const showAll = !study.length && !focus;
  const others = list.filter(function (r) {
    if (r.key === 'study' || r.live) return false;
    return showAll || r.key === focus;
  });

  if (sl) {
    if (live) sl.appendChild(buildLiveRow(live));
    if (study.length) sl.appendChild(buildStudyGroup(study));
  }
  others.forEach(function (r) { ul.appendChild(buildRecRow(r)); });
}

/* ===================== 记录编辑：改名字 / 改起止 / 拆两段 / 删掉 ===================== */
let recEditingId = 0;

function findRecord(id) {
  return state.records.filter(function (r) { return r.id === id; })[0] || null;
}

/* "09:43" 落回这条记录所在的那一天 */
function timeToTs(dayTs, hhmm) {
  const parts = String(hhmm || '').split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!isFinite(h) || !isFinite(m)) return 0;
  const d = new Date(dayTs);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

function openRecDialog(id) {
  if (isKid()) { toast(T.modeLocked); return; }   // 孩子模式只看不改
  const rec = findRecord(id);
  if (!rec) return;

  recEditingId = id;
  document.getElementById('recName').value = rec.name || '';
  document.getElementById('recStart').value = fmtHM(rec.start);
  document.getElementById('recEnd').value = fmtHM(rec.end);
  document.getElementById('recCut').value = '';
  document.getElementById('recTip').textContent = T.recEditTip;
  document.getElementById('recDialog').classList.add('open');
}

function closeRecDialog() {
  recEditingId = 0;
  document.getElementById('recDialog').classList.remove('open');
}

function recDialogTip(msg) {
  document.getElementById('recTip').textContent = msg;
}

function saveRecEdit() {
  const rec = findRecord(recEditingId);
  if (!rec) { closeRecDialog(); return; }

  const start = timeToTs(rec.start, document.getElementById('recStart').value);
  const end = timeToTs(rec.start, document.getElementById('recEnd').value);

  if (!start || !end || end <= start) {
    recDialogTip(T.recBadTime);
    return;
  }

  const name = document.getElementById('recName').value.trim();
  rec.start = start;
  rec.end = end;
  rec.seconds = Math.round((end - start) / 1000);
  if (name) rec.name = name;
  else delete rec.name;

  saveState();
  closeRecDialog();
  renderAll();
  toast(T.recSaved);
}

/* 从中间拆成两段：前段还在原来那条上，后段新开一条 */
function splitRecEdit() {
  const rec = findRecord(recEditingId);
  if (!rec) { closeRecDialog(); return; }

  const cut = timeToTs(rec.start, document.getElementById('recCut').value);
  if (!cut || cut <= rec.start || cut >= rec.end) {
    recDialogTip(T.recBadCut);
    return;
  }

  const tail = Object.assign({}, rec, {
    id: rec.end,
    start: cut,
    end: rec.end,
    seconds: Math.round((rec.end - cut) / 1000)
  });

  rec.end = cut;
  rec.id = cut;
  rec.seconds = Math.round((cut - rec.start) / 1000);

  state.records.push(tail);
  saveState();
  closeRecDialog();
  renderAll();
  toast(T.recSplitDone);
}

function deleteRecEdit() {
  state.records = state.records.filter(function (r) { return r.id !== recEditingId; });
  saveState();
  closeRecDialog();
  renderAll();
  toast(T.recDeleted);
}

function initRecDialog() {
  document.getElementById('recSave').addEventListener('click', saveRecEdit);
  document.getElementById('recSplit').addEventListener('click', splitRecEdit);
  document.getElementById('recDel').addEventListener('click', deleteRecEdit);
  document.getElementById('recCancel').addEventListener('click', closeRecDialog);

  // 学习那块在时间轴上面，普通记录在下面，两处都要能点开
  const onRecClick = function (e) {
    const seg = e.target.closest('[data-rec]');
    if (seg) { openRecDialog(Number(seg.dataset.rec)); return; }

    if (e.target.closest('.grp-toggle') || e.target.closest('.grp-head')) {
      studyOpenSegs = !studyOpenSegs;
      renderList();
    }
  };

  ['studyList', 'recList'].forEach(function (id) {
    const box = document.getElementById(id);
    if (box) box.addEventListener('click', onRecClick);
  });
}

function renderAll() {
  syncWindows(Date.now());
  renderButtons();
  renderSummary();
  renderStats();
  renderList();
  renderToday();
  renderCalendar();
  renderDayView();
  renderChips();
}

// 每秒只刷新计时相关的部分，列表不重建（避免滚动被打断）
function renderLive() {
  syncWindows(Date.now());
  renderButtons();
  renderSummary();
  tickLiveRow();
}

/* 记录页那条「进行中」：每秒只改一个数字，不重排整页 */
function tickLiveRow() {
  const box = document.querySelector('#studyList [data-live-dur]');
  const tot = document.querySelector('#studyList [data-live-total]');
  if (!box) return;
  const live = liveRecord();
  if (!live) { box.textContent = ''; if (tot) tot.textContent = ''; return; }
  box.textContent = fmtClock(live.seconds);
  if (tot) tot.textContent = tpl(T.liveTotal, { clock: fmtClock(liveTotalSec(live)) });
}

/* ===================== 交互 ===================== */
/* 上厕所是个「有后续动作」的任务：结束之前先确认洗手，确认了才能开下一件事 */
const TOILET_KEY = 'toilet';
let washNext = null;

function askWash(next) {
  washNext = next;
  document.getElementById('washDialog').classList.add('open');
}

function closeWash(ok) {
  document.getElementById('washDialog').classList.remove('open');
  const next = washNext;
  washNext = null;
  if (ok && next) next();
}

/* 返回 true 表示弹窗已经顶住了这次点击，调用方直接结束 */
function washGuard(skip, next) {
  if (skip) return false;
  if (!state.running || state.running.key !== TOILET_KEY) return false;
  askWash(next);
  return true;
}

/* ---------- 通用二选一弹窗：resolve(true) 是「是」，false 是「否」 ---------- */
let askResolve = null;

function ask(title, tip, yesText, noText) {
  return new Promise(function (resolve) {
    askResolve = resolve;
    document.getElementById('askTitle').textContent = title;
    document.getElementById('askTip').textContent = tip || '';
    document.getElementById('askYes').textContent = yesText;
    document.getElementById('askNo').textContent = noText;
    document.getElementById('askDialog').classList.add('open');
  });
}

function closeAsk(ok) {
  document.getElementById('askDialog').classList.remove('open');
  const resolve = askResolve;
  askResolve = null;
  if (resolve) resolve(ok);
}

function onActClick(key, skipWash) {
  if (washGuard(skipWash, function () { onActClick(key, true); })) return;

  const act = ALL[key];

  if (act && act.pomodoro) {
    if (state.focus && state.focus.phase === 'break') {
      // 休息中点学习卡：收掉休息，接着写刚学的那项
      endRest();
      resumeStudy();
      renderAll();
      return;
    }
    if (state.focus) {
      endFocus();                          // 计时中再点一下 = 结束本轮（转成休息）
    } else {
      stopRunning(true);
      // 刚才去干别的把这一项收住了：回来点一下直接接着写，不新开一段空的
      if (state.paused) { resumeStudy(); return; }
      startFocus();

      const typed = nameValue();           // 已经在面板里写好名字就直接用
      if (typed) {
        state.focus.name = typed.slice(0, CFG.ocr.nameMax);
        saveState();
        closeStudyForm();
        resetNameInput();
      } else {
        openStudyForm();                   // 没名字就展开表单让她写，不自动开麦
      }
    }
    renderAll();
    return;
  }

  // 普通活动
  if (state.running && state.running.key === key) {
    stopRunning();
  } else {
    if (state.focus) {
      // 去干别的（吃饭、休整、预习…）：这一段封存，作业保持「在做」不算完成，回来点「继续」接着写
      if (key === TOILET_KEY) pauseStudy('toilet');
      else pauseStudy('away');
    }
    stopRunning(true);
    state.running = { key: key, start: Date.now() };
    if (key === TOILET_KEY && state.paused) state.running.interrupt = true;
    saveState();
    if (state.running.interrupt) toast(T.toastInterrupt);
  }
  renderAll();
}

/* 学习暂停：封存当前段，记下是第几次、学的什么。
   reason = 'toilet' 是上厕所打断（记一次打断），'later' 是自己说「一会再写」（不算打断），
   'away' 是去干别的活动：同样不算完成，作业留在「在做」 */
function pauseStudy(reason) {
  const f = state.focus;
  if (!f) return;

  if (f.phase === 'break') {          // 正在休息就去干别的：这段休息记下来就收掉
    if (reason === 'toilet') pushRecord('break', f.start, Date.now(), '', { sess: f.sess, interrupted: true, rest: true });
    else endRest();
    return;
  }

  const extra = { sess: f.sess, habits: f.habits, part: safeNum(f.part, 1) };
  if (reason === 'toilet') extra.interrupted = true;

  const end = Date.now();
  pushRecord('study', f.start, end, f.name, extra);

  // 回来接着写，剩下的时间要把刚才用掉的扣掉，不能又从头算一遍
  const est = safeNum(f.est, 0);
  const left = est > 0 ? Math.max(0, est - (end - f.start) / 60000) : 0;
  // endAt 记下停下的时刻：「一会再写」是休息，歇多久决定回来算不算新的一轮
  state.paused = { name: f.name, sess: f.sess, est: est, left: left, endAt: end, later: reason === 'later' };
  state.focus = null;
  saveState();
}

/* ===================== 学习日历：一至六年级的每个上学日 ===================== */
function calSettings() {
  const base = CFG.calendar;
  const mine = (state.calendar && typeof state.calendar === 'object') ? state.calendar : {};
  return {
    firstYear: safeNum(mine.firstYear, base.firstYear),
    grades: safeNum(mine.grades, safeNum(base.grades, 6)),
    cols: safeNum(mine.cols, base.cols),
    maxMonthCells: safeNum(mine.maxMonthCells, base.maxMonthCells),
    cellSize: safeNum(mine.cellSize, base.cellSize),
    gradeColors: Array.isArray(mine.gradeColors) && mine.gradeColors.length
      ? mine.gradeColors
      : (base.gradeColors || []),
    view: safeStr(mine.view, base.view) === 'month' ? 'month' : 'all',
    terms: {
      autumn: Object.assign({}, base.terms.autumn, (mine.terms && mine.terms.autumn) || {}),
      spring: Object.assign({}, base.terms.spring, (mine.terms && mine.terms.spring) || {})
    },
    years: Object.assign({}, base.years, mine.years || {}),
    holidays: Object.assign({}, base.holidays, mine.holidays || {}),
    makeup: Object.assign({}, base.makeup, mine.makeup || {}),
    offdays: Array.isArray(mine.offdays) ? mine.offdays : (base.offdays || []),
    schooldays: Array.isArray(mine.schooldays) ? mine.schooldays : (base.schooldays || []),
    scores: (mine.scores && typeof mine.scores === 'object') ? mine.scores : {}
  };
}

function parseDayKey(s) {
  const p = String(s).split('-').map(Number);
  return new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
}

/* 一个学年两段：秋季（跨年）+ 次年春季 */
function termRanges(cfg, year) {
  const y = cfg.years[String(year)] || {};
  const next = year + 1;
  return [
    [y.autumnStart || (year + '-' + cfg.terms.autumn.start), y.autumnEnd || (next + '-' + cfg.terms.autumn.end)],
    [y.springStart || (next + '-' + cfg.terms.spring.start), y.springEnd || (next + '-' + cfg.terms.spring.end)]
  ];
}

/* 这一年到底哪些天要上学：周末、法定假日不算；串休和手动补课算；手动放假不算 */
function schoolDaysOf(year, cfg) {
  const off = cfg.offdays.reduce(function (m, d) { m[d] = true; return m; }, {});
  const add = cfg.schooldays.reduce(function (m, d) { m[d] = true; return m; }, {});
  const makeup = {};
  Object.keys(cfg.makeup).forEach(function (k) {
    (cfg.makeup[k] || []).forEach(function (d) { makeup[d] = true; });
  });
  const hols = [];
  Object.keys(cfg.holidays).forEach(function (k) {
    (cfg.holidays[k] || []).forEach(function (p) { hols.push(p); });
  });

  const out = [];
  termRanges(cfg, year).forEach(function (seg) {
    const from = parseDayKey(seg[0]);
    const to = parseDayKey(seg[1]);
    for (let t = from.getTime(); t <= to.getTime(); t += 86400000) {
      const d = new Date(t);
      const k = dayKey(t);
      const wd = d.getDay();
      let school;

      if (add[k]) school = true;
      else if (off[k]) school = false;
      else if (makeup[k]) school = true;
      else if (hols.some(function (p) { return k >= p[0] && k <= p[1]; })) school = false;
      else if (wd === 0 || wd === 6) school = false;
      else school = true;

      if (school) out.push(k);
    }
  });
  return out;
}

/* 已过那天要不要跟着学年色走，由配置 calendar.doneColor === 'grade' 决定 */
var calDoneGrade = false;

/* 学年色兑淡：keep 是保留多少色量，越小越淡 */
function calTint(hex, keep) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return 'transparent';
  const k = typeof keep === 'number' ? keep : 0.24;
  const n = parseInt(m[1], 16);
  const mix = function (c) { return Math.round(255 - (255 - c) * k); };
  return 'rgb(' + mix((n >> 16) & 255) + ',' + mix((n >> 8) & 255) + ',' + mix(n & 255) + ')';
}

function calCellClass(k, today, scores, g) {
  let cls = 'cal-cell';
  const grade = safeNum(g, 0);
  if (grade >= 1 && grade <= 6) cls += ' cal-g' + grade;
  if (k === today) cls += ' today';
  else if (k < today) cls += calDoneGrade ? ' done cal-done-grade' : ' done';
  // 预留：以后按「家庭 + 学校」综合评分上色，1~5 对应多巴胺色阶
  const score = safeNum(scores[k], 0);
  if (score >= 1 && score <= 6) cls += ' cal-score-' + score;
  return cls;
}

/* 一天一格；学年决定底色，已过/今天/评分各自覆盖底色 */
function calCell(k, today, scores, g) {
  return '<button class="' + calCellClass(k, today, scores, g) + '" type="button" data-cal-day="' + k +
    '" aria-label="' + k + '"></button>';
}

/* 一个月一行：同月的上学日排在一起，行内列数固定，格子才不会被撑大 */
function calMonthRow(month, ks, today, scores, cols, g) {
  return '<div class="cal-month">' +
      '<span class="cal-month-name">' +
        esc(tpl(T.calMonthLabel, { y: month.slice(2, 4), m: month.slice(5, 7) })) +
      '</span>' +
      '<div class="cal-month-row" style="--cols:' + cols + '">' +
        ks.map(function (k) { return calCell(k, today, scores, g); }).join('') +
      '</div>' +
    '</div>';
}

function renderCalendar() {
  const wrap = document.getElementById('calGrades');
  if (!wrap) return;

  const cfg = calSettings();
  const today = todayKey();
  const dot = Math.max(5, Math.min(20, safeNum(cfg.cellSize, 10)));
  const palette = (cfg.gradeColors && cfg.gradeColors.length) ? cfg.gradeColors : ['#e2dcee'];
  // 已过那天的颜色：默认统一绿；配置成 'grade' 就跟着学年色走
  const doneCfg = safeStr(cfg.doneColor, '#2fbe6e');
  calDoneGrade = doneCfg === 'grade';
  const doneColor = calDoneGrade ? '#2fbe6e' : doneCfg;
  let total = 0;
  let passed = 0;
  let terms = '';
  let key = '';
  let vars = '';
  vars += '--done:' + doneColor + ';';

  for (let g = 1; g <= cfg.grades; g += 1) {
    const year = cfg.firstYear + g - 1;
    const days = schoolDaysOf(year, cfg);
    if (!days.length) continue;

    const color = palette[(g - 1) % palette.length];
    const name = tpl(T.calGradeLabel, { g: g });

    total += days.length;
    days.forEach(function (k) { if (k < today) passed += 1; });

    // 一个学年一行：上学期在左、下学期在右，两块底色深浅不同
    const ranges = termRanges(cfg, year);
    const buckets = [[], []];
    days.forEach(function (k) { buckets[k <= ranges[0][1] ? 0 : 1].push(k); });
    terms += '<div class="cal-term-row">' + buckets.map(function (ks, i) {
      if (!ks.length) return '<div class="cal-term"></div>';
      return '<div class="cal-term" style="--tb:' + calTint(color, i ? 0.26 : 0.11) + '">' +
          '<div class="cal-term-strip">' +
            ks.map(function (k) { return calCell(k, today, cfg.scores, g); }).join('') +
          '</div>' +
        '</div>';
    }).join('') + '</div>';

    key += '<span title="' + esc(name + ' ' + tpl(T.calYearRange, { a: year, b: year + 1 })) + '">' +
      '<i style="--cc:' + esc(color) + ';--cb:' + esc(calTint(color)) + '"></i>' + esc(name) + '</span>';

    vars += '--gy' + g + ':' + color + ';';
  }

  const body = '<div class="cal-terms">' + terms + '</div>';
  const hasAny = total > 0;

  // 年级图例并进顶部那一行，不再单独占一行
  const gkey = document.getElementById('calGkey');
  if (gkey) gkey.innerHTML = hasAny ? key : '';

  wrap.innerHTML = hasAny
    ? '<div class="cal-all" style="--cal-dot-base:' + dot + 'px;' + vars + '">' + body + '</div>'
    : '<span class="empty">' + esc(T.calEmpty) + '</span>';

  const digest = document.getElementById('calDigest');
  if (digest) {
    digest.textContent = total ? tpl(T.calDigest, { p: passed, t: total }) : '';
  }
}

/* 点一个格子：这天学了多久、作业做到哪、留了几条记录 */
/* ===================== 回看：挑一天看那天做了什么 ===================== */
let dayPick = todayKey();

/* 正在计时的那一段也当成一条记录交出去：记录页要能看见「现在正在学什么」。
   它不带 id、不进 state，只在渲染时临时插一条。 */
function liveRecord() {
  const now = Date.now();
  const f = state.focus;
  if (f) {
    const rest = f.phase === 'break';
    return {
      live: true,
      key: rest ? 'break' : 'study',
      name: rest ? '' : (f.name || ''),
      start: f.start,
      end: now,
      seconds: Math.max(0, Math.round((now - f.start) / 1000))
    };
  }
  if (state.running) {
    return {
      live: true,
      key: state.running.key,
      start: state.running.start,
      end: now,
      seconds: Math.max(0, Math.round((now - state.running.start) / 1000))
    };
  }
  return null;
}

function recordsOfDay(k) {
  const list = state.records.filter(function (r) { return dayKey(r.start) === k; })
    .sort(function (a, b) { return a.start - b.start; });

  // 只有看今天才接上「正在进行」那一段
  if (k === todayKey()) {
    const live = liveRecord();
    if (live && dayKey(live.start) === k) list.push(live);
  }
  return list;
}

function dayCell(value, label) {
  return '<div class="day-cell">' +
      '<span class="day-cell-v">' + esc(value) + '</span>' +
      '<span class="day-cell-k">' + esc(label) + '</span>' +
    '</div>';
}

/* 一行明细：左色点 + 标题/副标题 + 右侧小标签 */
function dayRow(title, sub, tag) {
  const color = CFG.palette.fallback;
  return '<li class="rec">' +
    '<span class="rec-dot" style="background:' + esc(color) + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + esc(title) + '</span>' +
      (sub ? '<span class="rec-time">' + esc(sub) + '</span>' : '') +
    '</span>' +
    (tag
      ? '<span class="rec-dur" style="color:' + esc(color) + ';background:' + esc(CFG.palette.track) + '">' + esc(tag) + '</span>'
      : '') +
  '</li>';
}

function renderDayView() {
  const k = dayPick;

  const inp = document.getElementById('dayInput');
  if (inp && inp.value !== k) inp.value = k;

  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const notes = state.notes.filter(function (n) { return dayKey(n.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const miss = state.mistakes.filter(function (m) { return dayKey(m.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const school = state.school.filter(function (s) { return dayKey(s.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });

  // 顶部合计 / 四格统计 / 明细列表都按所选这天来
  renderSummary();
  renderStats();
  renderList();

  // 在校内容：先列「上课/自习/午休/课后辅导」，再列学习内容、考试、试卷
  const noteBox = document.getElementById('dayNoteList');
  if (noteBox) {
    const schoolRows = school.map(function (s) {
      const main = [s.subject, s.what].filter(Boolean).join(' · ');
      return dayRow(main || slotLabel(s.slot), fmtHM(s.at), slotLabel(s.slot));
    });
    const noteRows = notes.map(function (n) {
      const typeLabel = n.type === 'exam' ? T.todayExams
        : (n.type === 'paper' ? T.todayPapers : T.todayStudy);
      const sub = [n.extra, n.memo].filter(Boolean).join(' · ') || fmtHM(n.at);
      return dayRow(n.name, sub, typeLabel);
    });
    const rows = schoolRows.concat(noteRows);
    noteBox.innerHTML = rows.length ? rows.join('') : dayRow(T.dayNoNotes, '', '');
  }

  // 作业
  const hwBox = document.getElementById('dayHwList');
  if (hwBox) {
    hwBox.innerHTML = hw.length ? hw.map(function (h) {
      const st = h.status === 'done' ? T.hwStatusDone
        : (h.status === 'doing' ? T.hwStatusDoing : T.hwStatusTodo);
      return dayRow(h.title, h.subject || '', h.missing ? T.dayMissingTag : st);
    }).join('') : dayRow(T.dayNoHw, '', '');
  }

  // 错题
  const missBox = document.getElementById('dayMissList');
  if (missBox) {
    missBox.innerHTML = miss.length ? miss.map(function (m) {
      return dayRow(m.title, [m.subject, m.why].filter(Boolean).join(' · '),
        m.fixed ? T.mistakeFixed : T.mistakeTodo);
    }).join('') : dayRow(T.dayNoMiss, '', '');
  }
}

function dayShift(n) {
  const d = parseDayKey(dayPick) || new Date();
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + n);
  dayPick = dayKey(next.getTime());
  renderDayView();
}

function initDayView() {
  const inp = document.getElementById('dayInput');
  if (!inp) return;

  dayPick = todayKey();
  inp.value = dayPick;

  inp.addEventListener('change', function () {
    const v = String(inp.value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { inp.value = dayPick; return; }
    dayPick = v;
    renderDayView();
  });

  document.getElementById('dayPrev').addEventListener('click', function () { dayShift(-1); });
  document.getElementById('dayNext').addEventListener('click', function () { dayShift(1); });
  document.getElementById('dayTodayBtn').addEventListener('click', function () {
    dayPick = todayKey();
    renderDayView();
  });

  // 再点一次那一类活动就收起来（时间轴上的色块或图例都行）
  initTimeline();
  renderDayView();
}

function showCalDay(k) {
  const box = document.getElementById('calDay');
  if (!box) return;

  const recs = state.records.filter(function (r) { return dayKey(r.start) === k; });
  const studySec = sumBy(recs, 'study');
  const segs = recs.filter(function (r) { return r.key === 'study'; }).length;
  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; });
  const hwDone = hw.filter(function (h) { return h.status === 'done'; }).length;
  const notes = state.notes.filter(function (n) { return dayKey(n.at) === k; });

  const lines = [];
  if (studySec > 0) lines.push(tpl(T.calDayStudy, { dur: fmtDur(studySec) }));
  if (segs > 0) lines.push(tpl(T.calDaySegs, { n: segs }));
  if (hw.length) lines.push(tpl(T.calDayHw, { a: hwDone, b: hw.length }));
  if (notes.length) lines.push(tpl(T.calDayNotes, { n: notes.length }));
  if (!lines.length) lines.push(T.calDayNone);

  box.hidden = false;
  box.innerHTML =
    '<div class="cal-day-head">' +
      '<span class="cal-day-title">' + esc(tpl(T.calDayTitle, { date: k })) + '</span>' +
      '<button class="cal-day-close" id="calDayClose" type="button">' + esc(T.calClose) + '</button>' +
    '</div>' +
    lines.map(function (s) { return '<span class="cal-day-line">' + esc(s) + '</span>'; }).join('');

  document.getElementById('calDayClose').addEventListener('click', function () {
    box.hidden = true;
  });
}

/* ===================== 日历设置：入学年份、学期、按学年自定义、手动放假 ===================== */
let calDraft = null;
let calTab = 'common';

function calYearRows(year, one) {
  const v = function (k) { return esc(one[k] || ''); };
  return '<div class="cal-year-row">' +
      '<span class="cal-year-name">' + year + '–' + (year + 1) + '</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="autumnStart" value="' + v('autumnStart') + '">' +
      '<span class="cal-dash">–</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="autumnEnd" value="' + v('autumnEnd') + '">' +
    '</div>' +
    '<div class="cal-year-row">' +
      '<span class="cal-year-name">' + esc(T.calSetSpring) + '</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="springStart" value="' + v('springStart') + '">' +
      '<span class="cal-dash">–</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="springEnd" value="' + v('springEnd') + '">' +
    '</div>';
}

function renderCalTags() {
  if (!calDraft) return;
  [['off', calDraft.offdays], ['school', calDraft.schooldays]].forEach(function (pair) {
    const box = document.getElementById(pair[0] === 'off' ? 'calOffList' : 'calSchoolList');
    if (!box) return;
    const list = pair[1].slice().sort();
    box.innerHTML = list.length
      ? list.map(function (d) {
          return calTagHtml(pair[0], d);
        }).join('')
      : '<span class="cal-form-note">' + esc(T.calSetEmpty) + '</span>';
  });
  renderCalGradeTags();
  renderCalSummary();
}

function calTagHtml(kind, d) {
  return '<span class="cal-tag">' + esc(d) +
    '<button class="cal-tag-x" type="button" data-cal-tag="' + kind + '" data-cal-date="' + esc(d) +
    '" aria-label="' + esc(T.calSetDel) + '">×</button></span>';
}

/* 当前年级这一学年从开学到放假的区间 */
function calGradeRange() {
  if (!calDraft) return ['', ''];
  const y = calFirstYearOf() + Math.max(1, safeNum(Number(calTab), 1)) - 1;
  const seg = termRanges(calDraftCfg(), y);
  return [seg[0][0], seg[1][1]];
}

/* 用草稿状态临时拼一份配置，让预览和上学日计算跟手改的一致 */
function calDraftCfg() {
  const base = calSettings();
  const md = function (id) {
    const el = document.getElementById(id);
    const v = el ? String(el.value || '').trim() : '';
    return /^\d{2}-\d{2}$/.test(v) ? v : '';
  };

  return Object.assign({}, base, {
    firstYear: calFirstYearOf(),
    terms: {
      autumn: {
        start: md('calAutumnStart') || base.terms.autumn.start,
        end: md('calAutumnEnd') || base.terms.autumn.end
      },
      spring: {
        start: md('calSpringStart') || base.terms.spring.start,
        end: md('calSpringEnd') || base.terms.spring.end
      }
    },
    years: calDraft ? calDraft.years : base.years,
    offdays: calDraft ? calDraft.offdays : base.offdays,
    schooldays: calDraft ? calDraft.schooldays : base.schooldays
  });
}

/* 六年级一共多少上学日，顺手给个区间：改一处立刻能看见结果 */
function renderCalSummary() {
  const box = document.getElementById('calSummary');
  if (!box || !calDraft) return;

  const cfg = calDraftCfg();
  const grades = CFG.calendar.grades;
  let total = 0;
  let rows = '';

  for (let i = 1; i <= grades; i += 1) {
    const y = cfg.firstYear + i - 1;
    const days = schoolDaysOf(y, cfg);
    const seg = termRanges(cfg, y);
    total += days.length;

    rows += '<span class="cal-sum-row">' +
        '<span>' + esc(tpl(T.calGradeLabel, { g: i })) + ' ' +
          esc(tpl(T.calSumRange, { from: seg[0][0], to: seg[1][1] })) + '</span>' +
        '<b>' + esc(tpl(T.calSumDays, { n: days.length })) + '</b>' +
      '</span>';
  }

  box.innerHTML = '<span class="cal-sum-head">' +
      '<span class="cal-sum-title">' + esc(T.calSumTitle) + '</span>' +
      '<span class="cal-sum-grand">' + esc(tpl(T.calSumTotal, { n: total })) + '</span>' +
    '</span>' + rows;
}

/* 年级页只列这一学年里的放假和补课，别把六年的都堆过来 */
function renderCalGradeTags() {
  const box = document.getElementById('calGradeTags');
  if (!box || !calDraft) return;

  const range = calGradeRange();
  const inRange = function (d) { return d >= range[0] && d <= range[1]; };
  const rows = [];

  calDraft.offdays.slice().sort().forEach(function (d) {
    if (inRange(d)) rows.push(calTagHtml('off', d));
  });
  calDraft.schooldays.slice().sort().forEach(function (d) {
    if (inRange(d)) rows.push(calTagHtml('school', d));
  });

  box.innerHTML = rows.length
    ? rows.join('')
    : '<span class="cal-form-note">' + esc(T.calSetEmpty) + '</span>';

  const inp = document.getElementById('calGradeDate');
  if (inp && range[0]) {
    inp.min = range[0];
    inp.max = range[1];
  }
}

function renderCalDraft() {
  if (!calDraft) return;
  const box = document.getElementById('calYears');
  if (!box) return;

  const first = calFirstYearOf();
  const grades = CFG.calendar.grades;
  const g = Math.min(grades, Math.max(1, safeNum(Number(calTab), 1)));
  const y = first + g - 1;

  const now = document.getElementById('calGradeNow');
  if (now) {
    now.textContent = tpl(T.calGradeLabel, { g: g }) + ' · ' +
      tpl(T.calYearRange, { a: y, b: y + 1 });
  }

  box.innerHTML = calYearRows(y, calDraft.years[String(y)] || {});
  renderCalTags();
}

/* 一年级入学年份：以输入框当前值为准，改了年份不用先保存也能看到对应年级 */
function calFirstYearOf() {
  const inp = document.getElementById('calFirstYear');
  const v = Number(inp && inp.value);
  return isFinite(v) && v ? Math.min(2060, Math.max(2010, v)) : CFG.calendar.firstYear;
}

function calTabList() {
  const list = [{ key: 'common', label: T.calSetTabCommon, name: T.calSetTabCommon }];
  const shorts = CFG.calendar.gradeTabLabels || [];

  for (let i = 1; i <= CFG.calendar.grades; i += 1) {
    const name = tpl(T.calGradeLabel, { g: i });
    list.push({ key: String(i), label: safeStr(shorts[i - 1], String(i)), name: name });
  }
  return list;
}

function renderCalTabs() {
  const box = document.getElementById('calTabs');
  if (!box) return;

  box.innerHTML = calTabList().map(function (it) {
    const on = it.key === calTab;
    return '<button class="cal-tab' + (on ? ' on' : '') + '" type="button" role="tab" ' +
      'data-cal-tab="' + it.key + '" aria-selected="' + (on ? 'true' : 'false') + '" ' +
      'aria-label="' + esc(it.name) + '" title="' + esc(it.name) + '">' +
      esc(it.label) + '</button>';
  }).join('');
}

function showCalPane() {
  const common = calTab === 'common';
  const paneC = document.getElementById('calPaneCommon');
  const paneG = document.getElementById('calPaneGrade');
  if (paneC) paneC.hidden = !common;
  if (paneG) paneG.hidden = common;
  if (!common) renderCalDraft();
  renderCalTabs();
  renderCalSummary();
}

function openCalSettings() {
  const cfg = calSettings();
  calDraft = {
    years: Object.assign({}, cfg.years),
    offdays: cfg.offdays.slice(),
    schooldays: cfg.schooldays.slice()
  };

  document.getElementById('calFirstYear').value = cfg.firstYear;
  document.getElementById('calAutumnStart').value = cfg.terms.autumn.start;
  document.getElementById('calAutumnEnd').value = cfg.terms.autumn.end;
  document.getElementById('calSpringStart').value = cfg.terms.spring.start;
  document.getElementById('calSpringEnd').value = cfg.terms.spring.end;
  document.getElementById('calOffDate').value = '';
  document.getElementById('calSchoolDate').value = '';

  calTab = 'common';
  renderCalTags();
  showCalPane();
  document.getElementById('calDialog').classList.add('open');
}

function closeCalSettings() {
  const dlg = document.getElementById('calDialog');
  if (dlg) dlg.classList.remove('open');
  calDraft = null;
}

function saveCalSettings() {
  const md = function (id) {
    const v = document.getElementById(id).value.trim();
    return /^\d{2}-\d{2}$/.test(v) ? v : '';
  };
  const aS = md('calAutumnStart');
  const aE = md('calAutumnEnd');
  const sS = md('calSpringStart');
  const sE = md('calSpringEnd');
  if (!aS || !aE || !sS || !sE) {
    toast(T.calSetBadDate);
    return;
  }

  const firstYear = calFirstYearOf();

  // 只渲染了当前年级的输入框，其余年级的改动都在 calDraft 里，合并着保存
  const years = Object.assign({}, calDraft ? calDraft.years : {});
  document.querySelectorAll('#calYears [data-cal-year]').forEach(function (inp) {
    const y = inp.dataset.calYear;
    const k = inp.dataset.calK;
    const v = inp.value;
    if (!v) return;
    years[y] = years[y] || {};
    years[y][k] = v;
  });

  // 改了入学年份后，超出这六个学年的旧年份数据就没用了，别留在存档里
  const keep = {};
  for (let i = 0; i < CFG.calendar.grades; i += 1) {
    const key = String(firstYear + i);
    if (years[key]) keep[key] = years[key];
  }

  state.calendar = Object.assign({}, state.calendar, {
    firstYear: firstYear,
    terms: { autumn: { start: aS, end: aE }, spring: { start: sS, end: sE } },
    years: keep,
    offdays: calDraft ? calDraft.offdays.slice() : [],
    schooldays: calDraft ? calDraft.schooldays.slice() : []
  });
  saveState();
  closeCalSettings();
  renderCalendar();
  toast(T.calSetSaved);
}

function initCalSettings() {
  const btn = document.getElementById('calSetBtn');
  const dlg = document.getElementById('calDialog');
  if (!btn || !dlg) return;

  btn.hidden = false;
  btn.addEventListener('click', openCalSettings);
  document.getElementById('calCancel').addEventListener('click', closeCalSettings);
  document.getElementById('calApply').addEventListener('click', saveCalSettings);

  document.getElementById('calFirstYear').addEventListener('change', showCalPane);

  // 改学期模板、加放学日，底下的预览要立刻跟着变
  ['calAutumnStart', 'calAutumnEnd', 'calSpringStart', 'calSpringEnd'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', renderCalSummary);
  });

  document.getElementById('calTabs').addEventListener('click', function (e) {
    const b = e.target.closest('[data-cal-tab]');
    if (!b || !calDraft) return;
    calTab = b.dataset.calTab;
    showCalPane();
  });

  document.getElementById('calYears').addEventListener('change', function (e) {
    const inp = e.target.closest('[data-cal-year]');
    if (!inp || !calDraft) return;
    const y = inp.dataset.calYear;
    calDraft.years[y] = calDraft.years[y] || {};
    if (inp.value) calDraft.years[y][inp.dataset.calK] = inp.value;
    else delete calDraft.years[y][inp.dataset.calK];
    renderCalSummary();
  });

  const addDay = function (kind) {
    const input = document.getElementById(kind === 'off' ? 'calOffDate' : 'calSchoolDate');
    const v = input.value;
    if (!v || !calDraft) return;
    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    if (list.indexOf(v) < 0) list.push(v);
    input.value = '';
    renderCalTags();
  };

  document.getElementById('calOffAdd').addEventListener('click', function () { addDay('off'); });
  document.getElementById('calSchoolAdd').addEventListener('click', function () { addDay('school'); });

  // 年级页：只加进本学年，保存时仍然是同一份放假/补课清单
  const addGradeDay = function (kind) {
    const input = document.getElementById('calGradeDate');
    const v = input.value;
    if (!v || !calDraft) return;

    const range = calGradeRange();
    if (range[0] && (v < range[0] || v > range[1])) {
      toast(T.calSetOutOfTerm);
      return;
    }

    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    if (list.indexOf(v) < 0) list.push(v);
    input.value = '';
    renderCalTags();
  };

  document.getElementById('calGradeOffAdd').addEventListener('click', function () { addGradeDay('off'); });
  document.getElementById('calGradeSchoolAdd').addEventListener('click', function () { addGradeDay('school'); });

  dlg.addEventListener('click', function (e) {
    const x = e.target.closest('[data-cal-tag]');
    if (!x || !calDraft) return;
    const kind = x.dataset.calTag;
    const date = x.dataset.calDate;
    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    const i = list.indexOf(date);
    if (i >= 0) list.splice(i, 1);
    renderCalTags();
  });
}

function initCalendar() {
  const wrap = document.getElementById('calGrades');
  if (!wrap) return;
  wrap.addEventListener('click', function (e) {
    const cell = e.target.closest('[data-cal-day]');
    if (cell) showCalDay(cell.dataset.calDay);
  });

  renderCalendar();
}

/* ===================== 跨天：昨天的计时收尾，今天的清单重来 ===================== */
let lastDay = todayKey();

function settleCrossDayRuns() {
  const boundary = new Date().setHours(0, 0, 0, 0);   // 今天 00:00
  let changed = false;

  if (state.running && state.running.start < boundary) {
    const end = Math.max(boundary - 1, state.running.start + 1000);
    pushRecord(state.running.key, state.running.start, end, '', state.running.interrupt ? { interrupt: true } : null);
    state.running = null;
    state.paused = null;
    changed = true;
  }

  if (state.focus && state.focus.start < boundary) {
    const end = Math.max(boundary - 1, state.focus.start + 1000);
    pushRecord(
      state.focus.phase === 'break' ? 'break' : 'study',
      state.focus.start, end,
      state.focus.phase === 'break' ? '' : state.focus.name,
      { sess: state.focus.sess, habits: state.focus.habits, est: state.focus.est }
    );
    state.focus = null;
    changed = true;
  }

  return changed;
}

/* 页面一直开着跨过 0 点：换掉日期、清掉临时筛选、重画当天数据 */
function rolloverIfNewDay() {
  const k = todayKey();
  if (k === lastDay) return false;
  lastDay = k;

  settleCrossDayRuns();
  mistakeFilter = '';
  ensureReviewHomework();                // 新的一天先摆上那条默认的「回顾」
  saveState();

  const dateEl = document.getElementById('dateText');
  if (dateEl) dateEl.textContent = new Date().toLocaleDateString(CFG.locale.date, CFG.locale.dateParts);

  renderAll();
  idleStudyPanel();
  toast(T.toastNewDay);
  return true;
}

function stopRunning(silent) {
  if (!state.running) return;
  const end = Date.now();
  const ended = state.running;
  pushRecord(ended.key, ended.start, end, '', ended.interrupt ? { interrupt: true } : null);
  state.running = null;

  // 刚才那趟是「上厕所打断学习」：回来自动接着学同一项；去得久（超过 5 分钟）就算新的一轮
  if (ended.key === TOILET_KEY && state.paused) {
    const fresh = backToWork(end);
    toast(fresh ? tpl(T.toastRoundNew, { round: studyTimesToday() }) : T.toastBackToStudy);
    renderAll();
    return;
  }

  saveState();
  if (!silent) renderAll();
}

/* 今天第几次学习：按「段」算，一段里换几次任务都还是同一次 */
function maxSessToday() {
  let max = 0;
  todayRecords().forEach(function (r) {
    if (r.key === 'study') max = Math.max(max, safeNum(r.sess, 0));
  });
  return max;
}

/* 已经开始的段数：新数据看 sess，老数据没有 sess 就用学习段数近似 */
function sessionsToday() {
  const max = maxSessToday();
  return max > 0 ? max : countStudySegmentsToday();
}

function studyTimesToday() {
  const n = roundCountToday();
  if (n > 0) return n;
  return Math.max(1, sessionsToday());
}

/* 今天学了几段：和「记录」里学习块的段数一致 */
function countStudySegmentsToday() {
  return todayRecords().filter(function (r) { return r.key === 'study'; }).length;
}

/* 面板里选的预计分钟数，没选就是 0（不提醒） */
function estValue() {
  return estDraft > 0 ? Math.min(600, Math.round(estDraft)) : 0;
}

/* ---------- 预计时长：5/10/15/20/25 分点选，再点一次取消 ---------- */
let estDraft = 0;
let estDelegated = false;

/* 卡面上选中的任务（一次只选一个），点「确定」才真正开始 */
let draftName = '';

/* 按钮上的分钟数（data-min 是字符串，safeNum 只认数字，这里直接用 Number） */
function estMinOf(el) {
  const n = Number(el.getAttribute('data-min'));
  return isFinite(n) && n > 0 ? n : 0;
}

function buildEstOpts() {
  const box = document.getElementById('estOpts');
  if (!box) return;

  box.innerHTML = (CFG.timing.estOptions || []).map(function (n) {
    return '<button class="est-opt" type="button" data-min="' + n + '">' +
      esc(tpl(T.estOpt, { n: n })) + '</button>';
  }).join('');

  // 挂在 document 上：面板重绘后按钮换了也不会丢点击
  if (!estDelegated) {
    estDelegated = true;
    document.addEventListener('click', function (e) {
      const b = e.target && e.target.closest ? e.target.closest('.est-opt') : null;
      if (!b) return;
      const n = estMinOf(b);
      if (!n) return;
      pickEst(estDraft === n ? 0 : n);
    });
  }

  syncEstOpts();
}

function pickEst(n) {
  estDraft = n;
  if (state.focus) {
    state.focus.est = n;
    if (!n) state.focus.estHit = false;
    saveState();
  }
  syncEstOpts();
}

function syncEstOpts() {
  const box = document.getElementById('estOpts');
  if (!box) return;
  const hit = !!(state.focus && state.focus.estHit);
  Array.prototype.forEach.call(box.querySelectorAll('.est-opt'), function (b) {
    const n = estMinOf(b);
    b.classList.toggle('on', n === estDraft);
    b.classList.toggle('hit', hit && n === estDraft);
  });
}

/* 开始一次学习：名字和预计时长由卡面上选好的带进来 */
function startFocus(name) {
  const nm = String(name || '').slice(0, CFG.ocr.nameMax);

  // 正在吃午饭、上厕所这些：点作业就是要开始学了，先把那趟活动结算掉，
  // 不然卡头还挂着「吃午饭」，一边跑吃饭一边跑学习，两套状态打架
  let closedNote = '';
  if (state.running) {
    const ended = state.running;
    const prev = ALL[ended.key] || null;
    const dur = Math.max(0, Math.round((Date.now() - ended.start) / 1000));
    pushRecord(ended.key, ended.start, Date.now(), '', ended.interrupt ? { interrupt: true } : null);
    state.running = null;
    if (prev) closedNote = tpl(T.toastActClosed, { act: prev.label, dur: fmtDur(dur) });
  }

  const fresh = ensureHomework(nm);   // 学习区里新写的内容，直接记进「在校 · 今日作业」
  state.focus = {
    phase: 'work', start: Date.now(), name: nm,
    sess: sessionsToday() + 1, habits: {}, est: estDraft || 0, estHit: false, part: 1
  };
  setHwStatus(nm, 'doing');           // 学的是哪项作业，作业状态跟着变「在做」
  saveState();
  renderHomework();
  syncStudyBtns();                    // 卡头立刻变「完成」，同时亮出「一会再写」和「分次」
  if (fresh) toast(tpl(T.toastHwAuto, { name: nm }));
  const startNote = tpl(T.toastStudyStart, { round: studyTimesToday() });
  toast(closedNote ? (closedNote + ' · ' + startNote) : startNote);
  if (closedNote) renderAll();        // 刚才那趟活动已经结算，卡头和网格跟着换过来
}

/* 分次：这一项再切一段。上一段封存进记录，计时从 0 重新走，作业还是「在做」 */
function splitStudy() {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;

  const now = Date.now();
  const part = safeNum(f.part, 1);
  pushRecord('study', f.start, now, f.name, { sess: f.sess, habits: f.habits, part: part, est: f.est });

  state.focus = {
    phase: 'work', start: now, name: f.name, sess: f.sess,
    habits: {}, est: f.est || 0, estHit: false, part: part + 1
  };
  saveState();
  renderAll();                        // 明细里那行会显示第几次，计时显示归零
  renderHomework();
  syncStudyBtns();
  toast(tpl(T.toastPart, { n: part + 1 }));
}

/* 计时后面那个按钮：学习中按一下开始休息，休息中按一下接着学 */
function onRestClick() {
  if (!state.focus) return;

  const f = state.focus;
  const now = Date.now();
  const part = safeNum(f.part, 1);

  if (f.phase === 'work') {
    pushRecord('study', f.start, now, f.name, { sess: f.sess, habits: f.habits, part: part });
    state.focus = { phase: 'break', start: now, name: f.name, sess: f.sess, habits: {}, est: f.est, estHit: f.estHit, part: part };
    toast(T.toastRest);
  } else {
    pushRecord('break', f.start, now, '', { sess: f.sess });
    state.focus = { phase: 'work', start: now, name: f.name, sess: f.sess, habits: {}, est: f.est, estHit: f.estHit, part: part };
    toast(tpl(T.toastResume, { round: studyTimesToday() }));
  }

  saveState();
  renderAll();
}

/* 学完停下＝开始休息：这一轮封存，紧接着起一段休息，计时跑起来并累计到今日休息 */
function endFocus(silent) {
  if (!state.focus) return;

  const f = state.focus;
  const end = Date.now();

  if (f.phase === 'break') {          // 本来就是休息段，收掉就完事
    pushRecord('break', f.start, end, '', { sess: f.sess });
    state.focus = null;
    saveState();
    renderAll();
    return;
  }

  pushRecord('study', f.start, end, f.name, { sess: f.sess, habits: f.habits, est: f.est, part: safeNum(f.part, 1) });
  setHwStatus(f.name, 'done');        // 这一轮收尾：这项作业标成已完成

  // 学完接着休息：这段休息从停下那一刻开始算，回来「继续」就能接着写同一项
  if (f.name) state.paused = { name: f.name, sess: f.sess, est: f.est, endAt: end, later: false };
  state.focus = { phase: 'break', start: end, name: '', sess: f.sess, habits: {}, rest: true };

  saveState();
  idleStudyPanel();                 // 面板常驻，结束时清空输入回到默认样子
  renderHomework();
  renderAll();
  if (!silent) {
    toast(T.toastRestStart);
    chime('soft');
    speak(T.speakRest);
  }
}

/* 结束这段休息（开始学、去干别的、按停止都会走这里），超过上限就按上限记 */
function endRest() {
  const f = state.focus;
  if (!f || f.phase !== 'break') return false;

  const now = Date.now();
  const cap = safeNum(CFG.timing.restMaxMin, 30) * 60 * 1000;
  pushRecord('break', f.start, Math.min(now, f.start + cap), '', { sess: f.sess, rest: true });
  state.focus = null;
  saveState();
  return true;
}

/* 每秒刷新计时显示：不再自动切换，学多久、歇多久都由按钮决定 */
function tick() {
  rolloverIfNewDay();
  renderLive();
  checkEst();
  checkEyes();
  checkRestCap();
}

/* 连着学太久：隔一会儿喊一声「看窗外」，提醒靠听，不用盯屏 */
function checkEyes() {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;

  const every = safeNum(CFG.timing.eyeEveryMin, 20);
  if (every <= 0) return;

  const base = Number(f.eyeAt) || f.start;
  if (Date.now() - base < every * 60000) return;

  f.eyeAt = Date.now();
  saveState();
  toast(T.toastEyes);
  chime('soft');
  speak(T.speakEyes);
  if (navigator.vibrate) { try { navigator.vibrate(CFG.timing.tickMs); } catch (e) {} }
}

/* 休息超过上限就不再往上累计，自动收掉这一段 */
function checkRestCap() {
  const f = state.focus;
  if (!f || f.phase !== 'break') return;

  const cap = safeNum(CFG.timing.restMaxMin, 30) * 60000;
  if (Date.now() - f.start < cap) return;

  endRest();
  renderAll();
  toast(tpl(T.toastRestOver, { n: safeNum(CFG.timing.restMaxMin, 30) }));
}

/* 预估时长到点：先响一下；还不收，隔几分钟再轻催一两句，别一直响 */
function checkEst() {
  const f = state.focus;
  if (!f || f.phase !== 'work' || !f.est) return;

  const passed = Math.floor((Date.now() - f.start) / 1000);

  if (!f.estHit) {
    if (passed < f.est * 60) return;

    f.estHit = true;
    f.estNudge = 0;
    f.estNudgeAt = Date.now();
    saveState();
    toast(T.toastEst);
    chime('clock');
    speak((f.name ? f.name + '，' : '') + T.speakEst);
    if (navigator.vibrate) { try { navigator.vibrate(CFG.timing.tickMs); } catch (e) {} }
    syncEstOpts();
    return;
  }

  // 到点了还在写：隔 nudgeEveryMin 再提醒一句，最多 nudgeMax 次，之后就安静
  const every = safeNum(CFG.timing.nudgeEveryMin, 5) * 60000;
  const max = safeNum(CFG.timing.nudgeMax, 2);
  const sent = safeNum(f.estNudge, 0);
  if (every <= 0 || sent >= max) return;

  const base = safeNum(f.estNudgeAt, 0) || (f.start + f.est * 60000);
  if (Date.now() - base < every) return;

  f.estNudge = sent + 1;
  f.estNudgeAt = Date.now();
  saveState();
  toast(T.toastEstNudge);
  chime('soft');
  speak((f.name ? f.name + '，' : '') + T.speakEstNudge);
}

/* ===================== 家长记录面板：坏习惯 + 时段截取 ===================== */
function parentUsable() {
  return !!state.focus && state.focus.phase === 'work';
}

function buildHabits() {
  const grid = document.getElementById('habitGrid');
  if (!grid) return;

  CFG.habits.forEach(function (h) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'habit';
    btn.dataset.habit = h.key;
    btn.innerHTML = '<span>' + esc(h.label) + '</span><span class="habit-count" data-count></span>';
    bindHabitBtn(btn, h.key);
    grid.appendChild(btn);
  });

  document.getElementById('parentToggle').addEventListener('click', function () {
    const box = document.getElementById('parent');
    const body = document.getElementById('parentBody');
    const open = body.hidden;
    body.hidden = !open;
    box.classList.toggle('open', open);
    this.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  document.getElementById('cutBtn').addEventListener('click', doCut);
}

/* 点一下 +1，长按 -1 */
function bindHabitBtn(btn, key) {
  let timer = null;
  let longpressed = false;

  const start = function () {
    longpressed = false;
    if (!parentUsable()) return;
    timer = setTimeout(function () {
      timer = null;
      longpressed = true;
      bumpHabit(key, -1);
    }, CFG.timing.longPressMs);
  };
  const stop = function () {
    if (timer) { clearTimeout(timer); timer = null; }
  };

  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  btn.addEventListener('click', function () {
    if (longpressed) { longpressed = false; return; }
    bumpHabit(key, 1);
  });
}

function bumpHabit(key, delta) {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;
  if (!f.habits) f.habits = {};
  const next = Math.max(0, (safeNum(f.habits[key], 0)) + delta);
  if (next === 0) delete f.habits[key];
  else f.habits[key] = next;
  saveState();
  renderHabits();
}

/* 计数为 0 时不显示数字；休息中、空闲时整块置灰 */
function renderHabits() {
  const grid = document.getElementById('habitGrid');
  if (!grid) return;

  const f = state.focus;
  const usable = !!f && f.phase === 'work';

  grid.querySelectorAll('[data-habit]').forEach(function (btn) {
    const n = (f && f.habits) ? safeNum(f.habits[btn.dataset.habit], 0) : 0;
    btn.querySelector('[data-count]').textContent = n > 0 ? String(n) : '';
    btn.classList.toggle('has', n > 0);
    btn.disabled = !usable;
  });

  const cutBtn = document.getElementById('cutBtn');
  if (cutBtn) cutBtn.disabled = !usable;

  const lock = document.getElementById('parentLock');
  if (lock) lock.textContent = usable ? '' : T.parentLocked;
}

/* 向前截一段，拆成玩耍；前段封存，接着重新计时 */
async function doCut() {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;

  const minEl = document.getElementById('cutMin');
  const memoEl = document.getElementById('cutMemo');
  const mins = Number(minEl.value);

  if (!mins || mins <= 0) {
    toast(T.cutNeedMin);
    return;
  }

  const now = Date.now();
  const studied = now - f.start;
  let cutMs = Math.round(mins * 60000);

  if (cutMs >= studied) {
    const all = await ask(tpl(T.cutTooLong, { dur: fmtDur(Math.round(studied / 1000)) }),
                          T.cutTooLongTip, T.cutAll, T.cutCancel);
    if (!all) return;
    cutMs = studied;
  }

  const cutStart = now - cutMs;
  const memo = memoEl.value.trim().slice(0, CFG.ocr.nameMax);

  // 前面真正学到的部分留下来；整段都截走就不用留了
  if (cutStart > f.start) {
    pushRecord('study', f.start, cutStart, f.name, { sess: f.sess, habits: f.habits, est: f.est });
  }
  pushRecord('play', cutStart, now, memo, { cut: true });

  state.focus = {
    phase: 'work', start: now, name: f.name, sess: f.sess,
    habits: {}, est: f.est, estHit: false
  };
  saveState();

  minEl.value = '';
  memoEl.value = '';
  renderAll();
  toast(tpl(T.toastCut, { dur: fmtDur(Math.round(cutMs / 1000)) }));
}

/* ===================== 提醒：声音 + 震动 + 提示条 ===================== */
let toastTimer = null;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, CFG.timing.toastMs);
}

/* ---------- 声音：合成铃声 + 系统语音，不引任何音频文件 ----------
 * 浏览器不让「没人点过就出声」，所以第一次点屏幕（splash 那一下）顺手唤醒音频上下文，
 * 之后到点、该歇眼睛都能直接响。手机锁屏时网页被冻结，声音不会响，这是浏览器的规矩。
 */
let audioCtx = null;
let audioUnlocked = false;    // 真的 running 了才算解锁成功
let audioPrimed = false;      // 是否已经放过那一下静音

/* iPhone / iPad 的 Safari 有三条硬规矩，少一条就全程静音：
 * 1) 新建的 AudioContext 是 suspended，必须在「用户手势」里 resume，等定时器再 resume 它不理你；
 * 2) 老 iOS 还要求真放过一次（静音也行）才把这个输出口打开；
 * 3) 切到后台会被挂起，回来还得再点一下。
 * 所以：每一次触摸/点击都试一次解锁，成功了才撤监听；页面回到前台重新挂上。 */
const AUDIO_EVENTS = ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'keydown', 'click'];

function soundPref() {
  const s = state.sound || {};
  return { on: s.on !== false, vol: typeof s.vol === 'number' ? s.vol : 0.6 };
}

function markAudioUnlocked() {
  audioUnlocked = true;
  disarmAudio();
}

function disarmAudio() {
  AUDIO_EVENTS.forEach(function (ev) {
    try { document.removeEventListener(ev, onAudioGesture, true); } catch (e) {}
  });
}

function onAudioGesture() {
  unlockAudio();
}

function armAudio() {
  if (audioUnlocked) return;
  AUDIO_EVENTS.forEach(function (ev) {
    try { document.removeEventListener(ev, onAudioGesture, true); } catch (e) {}
    try { document.addEventListener(ev, onAudioGesture, true); } catch (e) {}
  });
}

function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;

  if (!audioCtx) {
    try { audioCtx = new AC(); } catch (e) { audioCtx = null; return; }
  }

  if (audioCtx.state === 'running') { markAudioUnlocked(); }
  else if (audioCtx.resume) {
    try {
      const p = audioCtx.resume();
      if (p && p.then) p.then(markAudioUnlocked).catch(function () {});
      else markAudioUnlocked();
    } catch (e) {}
  }

  // 放一帧静音，把管道彻底捅开；只做一次
  if (audioPrimed) return;
  audioPrimed = true;
  try {
    const buf = audioCtx.createBuffer(1, 1, audioCtx.sampleRate || 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    if (src.start) src.start(0);
    else if (src.noteOn) src.noteOn(0);
    else src.connect(audioCtx.destination);
  } catch (e) {
    audioPrimed = false;   // 这次没成，下次手势再试
  }
}

/* 柔和的几声铃：clock 三声（到点），soft 两声（歇一下） */
function chime(kind) {
  const pref = soundPref();
  if (!pref.on) return;

  unlockAudio();
  // 还没解开（iPad 常见）：不排音，免得解锁那一刻憋着的音一起炸出来；顺手挂上监听等下一次点击
  if (!audioCtx || audioCtx.state !== 'running') { armAudio(); return; }

  const seq = kind === 'clock' ? [880, 660, 880] : [660, 880];
  const peak = Math.max(0.02, pref.vol) * 0.22;
  const t0 = audioCtx.currentTime;

  seq.forEach(function (f, i) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = f;

    const at = t0 + i * 0.22;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.34);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.36);
  });
}

/* ===== 念给孩子听：挑最像真人的中文语音，按标点断句慢慢念 =====
 * 系统里通常只有 SAPI 的老语音（慧慧/康康/瑶瑶），听感差别很大，
 * 能装到 Edge 的「晓晓 / 云希」这类自然音就优先用它们 */
let voiceList = [];
let voiceChosen = null;

function voicePrefName() {
  const s = state.sound || {};
  return typeof s.voice === 'string' ? s.voice : '';
}

function syncVoiceList() {
  if (!window.speechSynthesis) { voiceList = []; return; }
  voiceList = speechSynthesis.getVoices() || [];
  voiceChosen = null;
}

function voiceScore(v) {
  const name = String(v.name || '').toLowerCase();
  const lang = String(v.lang || '').toLowerCase();
  if (lang.indexOf('zh') !== 0) return -1;
  let s = 0;
  if (lang.indexOf('zh-cn') === 0 || lang.indexOf('zh_cn') === 0) s += 8;
  if (name.indexOf('natural') >= 0 || name.indexOf('online') >= 0) s += 12;
  const nice = ['xiaoxiao', 'xiaoyi', 'yunxi', 'yunyang', 'yunxia', 'tingting', 'huihui', 'meijia', 'sinji', 'yaoyao'];
  nice.forEach(function (k, i) { if (name.indexOf(k) >= 0) s += (6 - Math.min(5, i)); });
  if (name.indexOf('kangkang') >= 0) s -= 4;   // 男声老引擎，最机械，排最后
  if (v.localService) s += 1;
  return s;
}

function zhVoices() {
  if (!voiceList.length) syncVoiceList();
  return voiceList.filter(function (v) { return voiceScore(v) >= 0; })
    .sort(function (a, b) { return voiceScore(b) - voiceScore(a); });
}

function pickVoice() {
  if (voiceChosen) return voiceChosen;
  const list = zhVoices();
  if (!list.length) return null;
  const want = voicePrefName();
  const byName = want ? list.filter(function (v) { return v.name === want; })[0] : null;
  voiceChosen = byName || list[0];
  return voiceChosen;
}

/* 书名号、括号这类符号念出来很怪，念之前抹掉；顺带把长句切成小段 */
function speakParts(text) {
  const clean = String(text || '')
    .replace(/[《》「」『』“”"'’‘]/g, '')
    .replace(/[（(）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const out = [];
  let buf = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf += ch;
    if ('。！？；'.indexOf(ch) >= 0) { out.push(buf); buf = ''; }
    else if ('，、'.indexOf(ch) >= 0 && buf.length >= 12) { out.push(buf); buf = ''; }
  }
  if (buf.trim()) out.push(buf);
  return out.filter(function (s) { return s.trim().length; });
}

let speakToken = 0;

function speakQueue(parts, voice, vol) {
  const token = ++speakToken;
  let i = 0;
  const next = function () {
    if (token !== speakToken || i >= parts.length) return;
    const u = new SpeechSynthesisUtterance(parts[i]);
    u.lang = 'zh-CN';
    u.rate = 0.88;
    u.pitch = 1;
    u.volume = vol;
    if (voice) u.voice = voice;
    const step = function () {
      if (token !== speakToken) return;
      i += 1;
      // 句间留一口气，一口气念完像背书机器
      setTimeout(next, 230);
    };
    u.onend = step;
    u.onerror = step;
    try { window.speechSynthesis.speak(u); } catch (e) { step(); }
  };
  next();
}

function speak(text) {
  const pref = soundPref();
  if (!pref.on || !text) return;
  if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') return;

  const parts = speakParts(text);
  if (!parts.length) return;
  const voice = pickVoice();
  const vol = Math.min(1, Math.max(0.05, pref.vol));

  try {
    window.speechSynthesis.cancel();
    speakQueue(parts, voice, vol);
  } catch (e) {}
}

/* 试听：设置里点语音名听一句，选定的存下来 */
function tryVoice(name) {
  if (!window.speechSynthesis) return;
  syncVoiceList();
  const list = zhVoices();
  const v = name ? list.filter(function (x) { return x.name === name; })[0] : list[0];
  if (!v) return;
  voiceChosen = v;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance('床前明月光，疑是地上霜。');
    u.lang = 'zh-CN';
    u.rate = 0.88;
    u.volume = Math.min(1, Math.max(0.05, soundPref().vol));
    u.voice = v;
    window.speechSynthesis.speak(u);
  } catch (e) {}
}

function voiceShortName(v) {
  return String((v && v.name) || '')
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s*[-—]\s*Chinese.*$/i, '')
    .trim();
}

function voiceKind(v) {
  const n = String((v && v.name) || '').toLowerCase();
  if (n.indexOf('natural') >= 0 || n.indexOf('online') >= 0) return '自然音·最像真人';
  if (n.indexOf('kangkang') >= 0) return '男声·偏机械';
  if (v && v.localService) return '系统语音';
  return '在线';
}

function renderVoiceList() {
  const box = document.getElementById('voiceList');
  if (!box) return;
  syncVoiceList();
  const list = zhVoices();
  if (!list.length) {
    box.innerHTML = '<span class="dialog-tip">这台设备没装中文语音。Windows 里到「设置 → 时间和语言 → 语音」加一个中文语音包，或者换 Edge 打开就有更自然的声音。</span>';
    return;
  }
  const pick = pickVoice();
  box.innerHTML = list.map(function (v) {
    const on = pick && v.name === pick.name;
    return '<button class="voice-item' + (on ? ' on' : '') + '" type="button" data-voice="' + esc(v.name) + '">' +
      '<span class="dot" aria-hidden="true"></span>' +
      '<span class="vn">' + esc(voiceShortName(v)) + '</span>' +
      '<span class="vk">' + esc(voiceKind(v)) + '</span>' +
    '</button>';
  }).join('');
}

function syncVoiceBtn() {
  const btn = document.getElementById('kpSpeakVoice');
  if (!btn) return;
  const v = pickVoice();
  btn.textContent = v ? ('声音：' + voiceShortName(v) + ' · 点这换') : '这台设备没有中文语音';
}

function openVoiceDialog() {
  renderVoiceList();
  const dl = document.getElementById('voiceDialog');
  if (dl) dl.classList.add('open');
}

function closeVoiceDialog() {
  const dl = document.getElementById('voiceDialog');
  if (dl) dl.classList.remove('open');
  syncVoiceBtn();
}

function toggleSound() {
  if (isKid()) { toast(T.modeLocked); return; }
  state.sound = soundPref();
  state.sound.on = !state.sound.on;
  saveState();
  syncSoundBtn();
  if (state.sound.on) { chime('soft'); speak(T.speakEyes); }
}

function syncSoundBtn() {
  const btn = document.getElementById('soundBtn');
  if (!btn) return;
  const on = soundPref().on;
  btn.textContent = on ? T.soundOn : T.soundOff;
  btn.dataset.on = on ? '1' : '0';
}


/* ===================== 学习命名：语音识别 + 手动兜底 ===================== */
const CHIPS = CFG.chips;

/* 备选任务：今天的作业全部排前面（做完的也留着，灰一点），接着是家长起过的项目；
   两边都空才用默认那几项。重名只留第一个，顺序即优先级 */
function chipPool() {
  const hw = state.homework
    .filter(function (h) { return dayKey(h.at) === todayKey(); })
    .map(function (h) { return h.title; })
    .filter(Boolean);

  const mine = (state.items || [])
    .slice()
    .sort(function (a, b) { return (b.at || 0) - (a.at || 0); })
    .slice(0, 12)
    .map(function (it) { return it.name; });

  const out = [];
  const seen = {};
  hw.concat(mine).forEach(function (t) {
    const s = String(t || '').trim();
    if (!s || seen[s]) return;
    seen[s] = true;
    out.push(s);
  });
  return out.length ? out : CHIPS;
}

/* 已经交卷的任务：交过卷就不再放回备选，没交卷的还留着接着做 */
function submittedNames() {
  const set = {};
  todayRecords().forEach(function (r) {
    if (r.key === 'study' && r.submitted === true && r.name) set[r.name] = true;
  });
  return set;
}

/* 任务备选：点哪项就开始哪项，不用再点一次「开始」 */
function onChipClick(t) {
  const name = String(t || '').trim();
  if (!name) return;

  draftName = name;
  const input = document.getElementById('nameInput');
  if (input && input.value) { input.value = ''; autoGrow(input); }   // 点了预设就把手写的清掉，避免两个名字打架
  stopRecog();
  syncChips();
  startByName(name);
}

/* 高亮当前这一项：正在学的优先，其次是上一轮收住的，最后才是刚点的 */
function syncChips() {
  const box = document.getElementById('chips');
  if (!box) return;
  const f = state.focus;
  const on = (f && f.phase === 'work' ? f.name : '') ||
    (state.paused ? state.paused.name : '') || draftName;
  Array.prototype.forEach.call(box.querySelectorAll('.chip'), function (b) {
    b.classList.toggle('on', b.textContent.trim() === on);
  });
}

/* 任务认科目：先按配置里的关键词匹配，一个都不中就落到「其他」 */
function chipCatOf(name) {
  const s = String(name || '').toLowerCase();
  const cats = CFG.chipCats || [];
  for (let i = 0; i < cats.length; i += 1) {
    const words = cats[i].words || [];
    for (let j = 0; j < words.length; j += 1) {
      if (s.indexOf(String(words[j]).toLowerCase()) >= 0) return cats[i].key;
    }
  }
  return 'other';
}

/* ===== 学习项目库：家长起过的任务名留下来，下次还是可选 =====
 * 只认名字 + 分类 + 最后一次使用时间。同名的只留一条，用得越多排得越前。
 */
function itemCatOf(name) {
  const t = String(name || '').trim();
  if (!t) return '';
  const hit = (state.items || []).filter(function (it) { return it.name === t; })[0];
  return hit && CAT_KEYS.indexOf(hit.cat) >= 0 ? hit.cat : '';
}

function rememberItem(name, cat) {
  const t = String(name || '').trim().slice(0, 40);
  if (!t) return;

  if (!Array.isArray(state.items)) state.items = [];
  const now = Date.now();
  const c = CAT_KEYS.indexOf(cat) >= 0 ? cat : '';

  const hit = state.items.filter(function (it) { return it.name === t; })[0];
  if (hit) {
    hit.at = now;
    hit.n = (hit.n || 1) + 1;
    if (c) hit.cat = c;
    return;
  }

  state.items.push({ name: t, cat: c || chipCatOf(t), at: now, n: 1 });

  // 存太多了就按「最久没用」丢掉，只留 ITEM_MAX 条
  if (state.items.length > ITEM_MAX) {
    state.items.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    state.items = state.items.slice(state.items.length - ITEM_MAX);
  }
}

/* 任务按科目分组显示：语文 / 数学 / 英语 / 其他，空组不占行 */
function renderChips() {
  const box = document.getElementById('chips');
  if (!box) return;

  syncHwHistBtn();                       // 卡头上的历史开关跟着状态走

  const done = submittedNames();
  const doneHw = {};
  state.homework.forEach(function (h) {
    if (h.title && h.status === 'done' && dayKey(h.at) === todayKey()) doneHw[h.title] = true;
  });
  const cats = (CFG.chipCats && CFG.chipCats.length)
    ? CFG.chipCats
    : [{ key: 'other', label: '', words: [] }];

  const groups = {};
  const order = [];
  cats.forEach(function (c) {
    groups[c.key] = { cat: c, items: [] };
    order.push(c.key);
  });

  chipPool().forEach(function (raw) {
    const t = String(raw || '').trim();
    if (!t) return;
    const key = hwCatOf(t) || itemCatOf(t) || chipCatOf(t);   // 家长改过分类就听家长的，其次听项目库
    const g = groups[key] || groups.other;
    if (!g || g.items.indexOf(t) >= 0) return;
    g.items.push(t);
  });

  const f = state.focus;
  const onName = (f && f.phase === 'work' ? f.name : '') ||
    (state.paused ? state.paused.name : '') || draftName;

  box.innerHTML = '';
  order.forEach(function (key) {
    const g = groups[key];
    if (!g || !g.items.length) return;

    const row = document.createElement('div');
    row.className = 'chip-group';

    if (g.cat.label) {
      const lab = document.createElement('span');
      lab.className = 'chip-cat';
      lab.dataset.cat = g.cat.key;
      lab.textContent = g.cat.label;
      row.appendChild(lab);
    }

    const line = document.createElement('div');
    line.className = 'chips chips-line';

    g.items.forEach(function (t) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (t === onName ? ' on' : '') + ((done[t] || doneHw[t]) ? ' chip-done' : '');
      b.dataset.cat = g.cat.key;
      b.textContent = t;
      b.addEventListener('click', function () { onChipClick(t); });
      line.appendChild(b);
    });

    row.appendChild(line);
    box.appendChild(row);
  });

  renderHistHw();                        // 卡头开关开着时，没做完的老作业跟在后面
}

let recog = null;
let recogTimer = null;
let recogBase = '';
let recogFinal = '';
let recogRunning = false;

/* 学习区永久展开：表单一直留在卡里，没有收起状态。
   开麦只由「语音」按钮触发，点开始专注不会自己去听 */
function openStudyForm() {
  const form = document.getElementById('studyForm');
  if (!form) return;

  form.hidden = false;                 // 兜底：旧版本可能留下了 hidden
  renderChips();                       // 作业改了、任务交卷了，备选跟着变
  syncStudyBtns();
  syncMicBtn();
  syncNameHint();
}

/* 只收掉麦克风和识别候选，表单本身不收起 */
function closeStudyForm() {
  stopRecog();
  resetOcr();
}

let studyBtnSig = '';

/* 输入框下面那句提示跟着状态走：空闲教一遍怎么开始，学中说明正在学哪项 */
let nameHintSig = '';

function syncNameHint() {
  const el = document.getElementById('nameHint');
  if (!el) return;

  const f = state.focus;
  const sig = f
    ? f.phase + '|' + (f.name || '')
    : (state.paused ? 'paused|' + state.paused.name : 'idle');
  if (sig === nameHintSig) return;      // 状态没变就别抢识别、拍照自己的提示
  nameHintSig = sig;

  let text = T.nameHintIdle;
  if (f && f.phase === 'work') text = tpl(T.nameHintRunning, { name: f.name });
  else if (f && f.phase === 'break') text = T.nameHintResting;
  else if (state.paused) text = tpl(T.nameHintPaused, { name: state.paused.name });
  el.textContent = text;
}

/* 点哪项就开始哪项：已经在学这一项就不动；上一轮收住的同名项接着写（剩余时间照扣）；
   换别的项就把手上这项收成「一会再写」，再开新的 */
function startByName(raw) {
  const nm = String(raw || '').replace(/\s*\n+\s*/g, '、').trim().slice(0, CFG.ocr.nameMax);
  if (!nm) { toast(T.nameHintPick); return; }

  const f = state.focus;

  if (f && f.phase === 'break') endRest();          // 正歇着：点了项目就先收掉休息

  // 点的正是上一轮收住的那一项：手上这项先封存，再回到它，轮次和剩余时间都接上
  if (state.paused && state.paused.name === nm) {
    if (state.focus && state.focus.phase === 'work') {
      const cur = state.focus;
      pushRecord('study', cur.start, Date.now(), cur.name,
        { sess: cur.sess, habits: cur.habits, part: safeNum(cur.part, 1) });
      state.focus = null;
    }
    // 刚才一直在学（只是换了项），不算歇过：衔接时刻按现在算，别误判成新的一轮
    state.paused = {
      name: nm, sess: state.paused.sess, est: state.paused.est,
      left: state.paused.left, endAt: Date.now(), later: false
    };
    resumeStudy();
    return;
  }

  if (f && f.phase === 'work') {
    if (f.name === nm) { toast(T.toastAlready); return; }
    pauseStudy('later');                            // 换项：手上这项先留着，等会儿还能接着写
    startFocus(nm);
    return;
  }

  state.paused = null;                              // 开全新的一项，旧的暂停项作废
  startFocus(nm);
}

/* 学习中的四个动作 / 休息中的「结束休息」：卡头不再有开始、继续这两颗按钮，
   学什么一律由「点项目」或「输入后回车」决定 */
function syncStudyBtns() {
  const f = state.focus;
  const working = !!(f && f.phase === 'work');
  const resting = !!(f && f.phase === 'break');

  const show = function (id, on) {
    const el = document.getElementById(id);
    if (el) el.hidden = !on;
  };

  // 学习中
  show('curDone', working);                  // 完成
  show('curLater', working);                 // 一会再写
  show('curPart', working);                  // 分次
  show('curToilet', working);                // 上厕所
  // 休息中
  show('curEndRest', resting);               // 结束休息

  const box = document.getElementById('curActs');
  if (box) box.hidden = !(working || resting);

  syncChips();        // 正在学哪一项，那一颗就亮着
  syncNameHint();
}

/* 输入框跟着内容长高，一行起步，最多到两行多 */
function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 84) + 'px';
}

function nameValue() {
  const el = document.getElementById('nameInput');
  return el ? el.value.replace(/\s*\n+\s*/g, '、').trim() : '';
}

/* 清空输入框并恢复成空闲提示 */
function resetNameInput() {
  const el = document.getElementById('nameInput');
  if (!el) return;
  el.value = '';
  autoGrow(el);
  document.getElementById('nameHint').textContent = T.nameHintIdle;
}

/* 回到「空闲且面板展开」的默认样子 */
function idleStudyPanel() {
  resetNameInput();
  resetOcr();
  estDraft = 0;
  draftName = '';
  syncChips();
  syncEstOpts();
  openStudyForm();
}

/* 回车就是开始：输入框里写了什么就开什么，不再需要第二下确认 */
function submitTyped() {
  const name = nameValue().slice(0, CFG.ocr.nameMax);
  if (!name) { toast(T.nameHintPick); return; }

  const input = document.getElementById('nameInput');
  if (input) { input.value = ''; autoGrow(input); }
  startByName(name);
}

/* 「一会再写」：这一轮先收住，任务留着，回来点同一项就接着写 */
function pauseLater() {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;

  pauseStudy('later');
  renderAll();
  renderHomework();
  toast(T.toastLater);
}

/* 接着写上一轮：不换任务、不重新选。
   歇够 5 分钟（「一会再写」、上厕所、去干别的都算）就是新的一轮：
   段号从第 1 段重排、预计时长重新给整的；歇不到 5 分钟还算同一轮，接着剩下的时间走。
   返回 true 表示这次回来开的是新的一轮 */
function backToWork(now) {
  const p = state.paused;
  const at = now || Date.now();
  const from = safeNum(p.endAt, 0) || at;
  const gap = Math.max(0, at - from);
  const fresh = gap > ROUND_GAP_MS;

  // 「一会再写」就是休息：歇过一分钟就记一段休息，歇眼睛的计时也从这儿重新起算
  if (p.later && gap >= 60 * 1000) {
    pushRecord('break', from, at, '', { sess: safeNum(p.sess, 0) });
  }

  const sess = fresh ? sessionsToday() + 1 : (safeNum(p.sess, 0) || sessionsToday() + 1);
  const est = fresh ? safeNum(p.est, 0) : (typeof p.left === 'number' ? p.left : safeNum(p.est, 0));

  state.focus = {
    phase: 'work', start: at, name: p.name, sess: sess,
    habits: {}, est: est, estHit: false, part: 1
  };
  state.paused = null;
  setHwStatus(p.name, 'doing');
  saveState();
  return fresh;
}

function resumeStudy() {
  const p = state.paused;
  if (!p || !p.name) { state.paused = null; saveState(); renderAll(); return; }

  const fresh = backToWork();
  renderAll();
  renderHomework();
  toast(fresh
    ? tpl(T.toastRoundNew, { round: studyTimesToday() })
    : tpl(T.toastStudyStart, { round: studyTimesToday() }));
}

function startRecog() {
  const hint = document.getElementById('nameHint');

  if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    hint.textContent = T.nameHintNoSrec;
    return;
  }
  if (recogRunning) return;

  if (!primeRecog()) {
    hint.textContent = T.nameHintError;
    return;
  }

  try {
    recogBase = (document.getElementById('nameInput').value || '').trim();
    recogFinal = '';
    recog.start();
    hint.textContent = T.nameHintListening;
    syncMicBtn();

    if (recogTimer) clearTimeout(recogTimer);
    // 说完还没停就自动收，避免一直占着麦克风
    recogTimer = setTimeout(function () {
      try { if (recog) recog.stop(); } catch (e) {}
    }, CFG.timing.recogMaxMs);

  } catch (e) {
    hint.textContent = T.nameHintError;
  }
}

/* 麦克风按钮跟着识别状态走：听的时候变成「停止」 */
function syncMicBtn() {
  const b = document.getElementById('micBtn');
  if (!b) return;
  b.hidden = !(window.SpeechRecognition || window.webkitSpeechRecognition);
  b.classList.toggle('on', recogRunning);
  // 按钮只显示一个话筒图标，状态和意思放 aria-label / title
  b.setAttribute('aria-label', recogRunning ? T.micBtnStop : T.micBtn);
  b.title = recogRunning ? T.micBtnStop : T.micBtn;
}

/* 建识别引擎：页面加载时预热一次，之后一直复用；start 才真正要麦克风 */
function primeRecog() {
  if (recog) return true;

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;

  try {
    const r = new SR();
    r.lang = CFG.ocr.speechLang;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;

    r.onstart = function () { recogRunning = true; syncMicBtn(); };

    r.onresult = function (e) {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const txt = e.results[i][0].transcript;
        if (e.results[i].isFinal) recogFinal += txt;
        else interim += txt;
      }
      const heard = (recogFinal + interim).replace(/[。，、！？\s]+$/g, '');
      const input = document.getElementById('nameInput');
      if (!input) return;
      input.value = (recogBase ? recogBase + '\n' : '') + heard.slice(0, CFG.ocr.nameMax);
      autoGrow(input);
      const hint = document.getElementById('nameHint');
      if (hint) hint.textContent = T.nameHintHeard;
    };

    r.onerror = function (ev) {
      recogRunning = false;
      syncMicBtn();
      const hint = document.getElementById('nameHint');
      if (hint) {
        hint.textContent = (ev && ev.error === 'not-allowed')
          ? T.nameHintDenied
          : T.nameHintFail;
      }
    };

    r.onend = function () {
      recogRunning = false;
      syncMicBtn();
      if (recogTimer) { clearTimeout(recogTimer); recogTimer = null; }
    };

    recog = r;
    return true;
  } catch (e) {
    recog = null;
    return false;
  }
}

function stopRecog() {
  if (recogTimer) { clearTimeout(recogTimer); recogTimer = null; }
  try { if (recog) recog.stop(); } catch (e) {}
  recogRunning = false;
  syncMicBtn();
  // 实例留着复用，下次点麦克风直接 start，不再重新构造
}

function confirmName() {
  const v = nameValue().slice(0, CFG.ocr.nameMax);
  const f = state.focus;

  // 已经在学一项，又写了另一项：先问交卷，再问检查，两步都过才切换
  if (f && f.phase === 'work' && f.name && v && v !== f.name) {
    askSwitch(f.name, v);
    return;
  }

  if (state.focus) {
    state.focus.name = v;
    saveState();
  }
  closeStudyForm();
  resetNameInput();
  renderAll();
}

/* ---------- 换学习任务：上一项封存，状态回「未开始」，不算完成 ---------- */
/* 不管做没做完，换任务这一下都不把上一项标成完成：完成只认「完成」按钮 */
function switchStudy(name) {
  const f = state.focus;
  if (!f) return;

  const now = Date.now();
  pushRecord('study', f.start, now, f.name, {
    sess: f.sess,
    habits: f.habits,
    part: safeNum(f.part, 1)
  });
  const fresh = ensureHomework(name);   // 换过去的新任务也记进今日作业
  state.focus = {
    phase: 'work', start: now, name: name, sess: f.sess,
    habits: {}, est: 0, estHit: false, part: 1
  };
  setHwStatus(f.name, 'todo');        // 上一项放回「未开始」，回头能接着做
  setHwStatus(name, 'doing');
  estDraft = 0;                       // 换任务后预计时长回到未选
  saveState();
  resetNameInput();
  closeStudyForm();
  renderAll();
  renderHomework();
  toast(tpl(T.toastSwitchKeep, { name: name, from: f.name }));
  if (fresh) toast(tpl(T.toastHwAuto, { name: name }));
}

/* ---------- 作业拍照 → OCR → 候选标签 ---------- */
const OCR_CDN = CFG.ocr.cdn;
let ocrWorker = null;
let ocrBusy = false;
let ocrPrime = null;      // 预热中的 Promise，防止重复下载
let ocrIdleTimer = null;

/* 拿 worker：预热过就直接用，没预热过就现场建；并发调用共用同一个 Promise */
function ensureOcrWorker(onProgress) {
  if (ocrWorker) return Promise.resolve(ocrWorker);
  if (ocrPrime) return ocrPrime;

  ocrPrime = (async function () {
    if (!window.Tesseract) await loadScriptOnce(OCR_CDN);
    const w = await window.Tesseract.createWorker(CFG.ocr.lang, 1, {
      logger: function (m) { if (onProgress) onProgress(m); }
    });
    ocrWorker = w;
    ocrPrime = null;
    touchOcrIdle();
    return w;
  })();

  // 失败别把位置占住，下次还能重试
  ocrPrime.catch(function () { ocrPrime = null; });
  return ocrPrime;
}

/* 用完开始计时，久不用就把引擎释放掉，别一直占内存 */
function touchOcrIdle() {
  if (ocrIdleTimer) clearTimeout(ocrIdleTimer);
  ocrIdleTimer = setTimeout(function () {
    if (ocrWorker && !ocrBusy) {
      try { ocrWorker.terminate(); } catch (e) {}
      ocrWorker = null;
    }
  }, safeNum(CFG.ocr.idleMs, 600000));
}

/* 页面加载后不再预热拍图引擎：十几 MB 的识别引擎和中文包会把带宽占满，
 * 打开页面就变慢。改成第一次点「拍照识别」时才取一次，之后一直复用。 */
function loadScriptOnce(src) {
  return new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = function () { reject(new Error('script load failed')); };
    document.head.appendChild(s);
  });
}

function shrinkImage(file, maxSide) {
  return new Promise(function (resolve, reject) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', CFG.ocr.jpegQuality));
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('image load failed'));
    };
    img.src = url;
  });
}

/* 把识别出的整段文字裁成候选标签 */
function extractTags(text) {
  const raw = String(text || '')
    .replace(/[ \t]+/g, ' ')
    .split(/[\n\r，,。.、；;：:！!？?／/|]+/);

  const out = [];
  raw.forEach(function (line) {
    const t = line.replace(/\s+/g, '').trim();
    if (t.length >= CFG.ocr.tagMin && t.length <= CFG.ocr.tagMax && out.indexOf(t) === -1) out.push(t);
  });
  return out.slice(0, CFG.ocr.tagLimit);
}

function renderOcrChips(tags) {
  const box = document.getElementById('ocrChips');
  const input = document.getElementById('nameInput');
  box.innerHTML = '';

  tags.forEach(function (t) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip ocr';
    b.textContent = t;
    b.addEventListener('click', function () {
      input.value = t.slice(0, CFG.ocr.nameMax);
      autoGrow(input);
      draftName = '';                    // 手写/识别出来的名字优先，预设不再高亮
      syncChips();
      document.getElementById('nameHint').textContent = T.chosen;
    });
    box.appendChild(b);
  });
}

async function recognizeHomework(file) {
  const hint = document.getElementById('nameHint');
  const btn = document.getElementById('photoBtn');
  if (ocrBusy) return;

  ocrBusy = true;
  btn.disabled = true;

  try {
    hint.textContent = T.ocrShrink;
    const dataUrl = await shrinkImage(file, CFG.ocr.maxSide);

    // 引擎多半已经预热好了；万一没好，就在这一步等它
    hint.textContent = T.ocrLoading;
    const worker = await ensureOcrWorker(function (m) {
      if (m && m.status === 'recognizing text') {
        hint.textContent = tpl(T.ocrProgress, { pct: Math.round((m.progress || 0) * 100) });
      }
    });

    hint.textContent = tpl(T.ocrProgress, { pct: 0 });
    const res = await worker.recognize(dataUrl);
    const tags = extractTags(res && res.data ? res.data.text : '');

    renderOcrChips(tags);
    hint.textContent = tags.length ? T.ocrTags : T.ocrNone;

  } catch (e) {
    hint.textContent = T.ocrFail;
  } finally {
    ocrBusy = false;
    btn.disabled = false;
    touchOcrIdle();
  }
}

function resetOcr() {
  const box = document.getElementById('ocrChips');
  if (box) box.innerHTML = '';
  // 引擎留着复用，下次拍照不用重新下载语言包
}

function initStudyForm() {
  const input = document.getElementById('nameInput');

  renderChips();

  // 学习卡头上的「看历史作业」：开着才把没做完的老作业翻出来
  const histBtn = document.getElementById('studyHist');
  if (histBtn) histBtn.addEventListener('click', function () {
    hwHistOn = !hwHistOn;
    hwHistSave();
    renderChips();                       // 按钮状态和清单一起刷
  });

  // 点清单里的历史作业：搬成今天的作业，接着就能直接点名字开计时
  const studyForm = document.getElementById('studyForm');
  if (studyForm) studyForm.addEventListener('click', function (e) {
    const row = e.target.closest('[data-hist-hw]');
    if (row) promoteHomework(Number(row.dataset.histHw));
  });

  // 该复习了：点一下切到进度页，直接落在「今日抽背」那张卡上
  document.getElementById('studyReview').addEventListener('click', function () {
    setTab('kp');
    const card = document.getElementById('kpToday');
    if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  // 学习中的三个动作放在「当前状态」里
  document.getElementById('curLater').addEventListener('click', pauseLater);
  document.getElementById('curPart').addEventListener('click', splitStudy);
  document.getElementById('curDone').addEventListener('click', function () { endFocus(); });
  document.getElementById('curEndRest').addEventListener('click', function () { endFocus(); });

  // 一行写完：Enter 就开始计时，Shift+Enter 才换行；输入法组字时的回车要放过
  input.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.shiftKey) return;
    e.preventDefault();
    submitTyped();
  });

  input.addEventListener('input', function () { autoGrow(input); });
  autoGrow(input);

  // 拍作业识别
  const photoBtn = document.getElementById('photoBtn');
  const photoInput = document.getElementById('photoInput');

  photoBtn.addEventListener('click', function () { photoInput.click(); });

  photoInput.addEventListener('change', function () {
    const f = photoInput.files && photoInput.files[0];
    if (f) recognizeHomework(f);
    photoInput.value = '';           // 允许连续拍同一张
  });

  // 语音识别：跟在拍作业识别后面，随时能再听一轮
  const micBtn = document.getElementById('micBtn');
  if (micBtn) {
    micBtn.addEventListener('click', function () {
      if (recogRunning) stopRecog();
      else startRecog();
    });
  }

  // 学习面板常驻：初始化就是展开的空面板
  buildHabits();
  buildEstOpts();
  idleStudyPanel();
}

/* ===================== 今日 tab：在校学习内容 + 考试 + 练习册和卷子 ===================== */
const NOTE_SECTIONS = {
  reward: { list: 'rewardList', nameKey: 'rewardName', extraKey: 'rewardExtra', tipKey: 'rewardTip' },
  exam: { list: 'examList', nameKey: 'examName', extraKey: 'examExtra', tipKey: 'examTip' },
  paper: { list: 'paperList', nameKey: 'paperName', extraKey: 'paperExtra', tipKey: 'paperTip' }
};

function todayNotes(type) {
  const k = todayKey();
  return state.notes.filter(function (n) {
    return n.type === type && dayKey(n.at) === k;
  }).sort(function (a, b) { return a.at - b.at; });
}

/* 成绩写法很多：「92」「92分」「92/100」「错8分」，都认 */
function parseScore(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  let m = s.match(/^(\d+(?:\.\d+)?)\s*[\/／]\s*(\d+(?:\.\d+)?)$/);
  if (m) return { score: Number(m[1]), full: Number(m[2]) };

  m = s.match(/^(?:错|扣)\s*(\d+(?:\.\d+)?)\s*分?$/);
  if (m) return { deduct: Number(m[1]) };

  m = s.match(/^(\d+(?:\.\d+)?)\s*分?$/);
  if (m) return { score: Number(m[1]) };

  return { text: s };
}

function scoreText(raw) {
  const p = parseScore(raw);
  if (!p) return '';
  if (p.deduct != null) return tpl(T.noteDeduct, { n: p.deduct });
  if (p.score != null && p.full) return tpl(T.noteScoreFull, { score: p.score, full: p.full });
  if (p.score != null) return p.score + T.noteScoreUnit;
  return p.text;
}

function renderNoteList(type) {
  const ul = document.getElementById(NOTE_SECTIONS[type].list);
  const items = todayNotes(type);

  if (!items.length) {
    ul.innerHTML = '<li class="note-empty">' + esc(T.todayNoteEmpty) + '</li>';
    return;
  }

  ul.innerHTML = items.map(function (n) {
    const extraText = type === 'exam' ? scoreText(n.extra) : n.extra;
    const extra = extraText ? '<span class="note-extra">' + esc(extraText) + '</span>' : '';
    const memo = n.memo ? '<span class="note-memo">' + esc(n.memo) + '</span>' : '';

    // 考试条目：扣分合计 + 进扣分表的按钮
    let deduct = '';
    if (type === 'exam') {
      const sum = deductTotal(n);
      deduct = sum > 0
        ? '<span class="note-extra note-deduct">' + esc(tpl(T.deductTotal, { n: sum })) + '</span>'
        : '';
      deduct += '<button class="note-link" type="button" data-deduct="' + n.id + '">' + esc(T.deduct) + '</button>';
    }

    // 试卷条目：每一张都问两句——做完了吗、检查了吗，再标订正
    if (type === 'paper') {
      deduct =
        '<button class="note-link' + (n.done ? ' on' : '') + '" type="button" data-pdone="' + n.id + '">' +
          esc(n.done ? T.paperDoneYes : T.paperDoneNo) + '</button>' +
        '<button class="note-link' + (n.checked ? ' on' : '') + '" type="button" data-pcheck="' + n.id + '">' +
          esc(n.checked ? T.paperCheckYes : T.paperCheckNo) + '</button>' +
        '<button class="note-link' + (n.fixed ? ' on' : '') + '" type="button" data-fixed="' + n.id + '">' +
          esc(n.fixed ? T.paperFixed : T.paperTodo) + '</button>';
    }

    // 奖励与犯错：点一下切换「奖励 / 犯错」
    if (type === 'reward') {
      const good = n.kind !== 'bad';
      deduct = '<button class="note-link reward-' + (good ? 'good' : 'bad') + '" type="button" data-kind="' + n.id + '">' +
        esc(good ? T.rewardGood : T.rewardBad) + '</button>';
    }

    return '<li class="note"><div class="note-row">' +
      '<span class="note-name">' + esc(n.name) + '</span>' + extra + deduct +
      '<button class="note-del" type="button" data-del="' + n.id + '" aria-label="' + esc(T.noteDel) + '">×</button>' +
      '</div>' + memo + '</li>';
  }).join('');
}

/* ---------- 家长密码：4 位数字，挡住孩子自己切到家长模式 ---------- */
const PIN_KEY = CFG.storage.pin;
const PIN_ROUNDS = 1500;

function pinHash(pin, salt) {
  let h = 0x811c9dc5;
  const src = salt + '|' + pin + '|wengu';
  for (let i = 0; i < PIN_ROUNDS; i++) {
    for (let j = 0; j < src.length; j++) {
      h ^= src.charCodeAt(j) + i;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

function pinSalt() {
  const buf = new Uint8Array(8);
  if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
  else for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
  return Array.prototype.map.call(buf, function (b) {
    return ('0' + b.toString(16)).slice(-2);
  }).join('');
}

function getPinRecord() {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && o.hash && o.salt ? o : null;
  } catch (e) { return null; }
}

function hasPin() { return !!getPinRecord(); }

function savePin(pin) {
  const salt = pinSalt();
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify({ v: 1, salt: salt, hash: pinHash(pin, salt) }));
    return true;
  } catch (e) { return false; }
}

function checkPin(pin) {
  const rec = getPinRecord();
  return !!rec && pinHash(pin, rec.salt) === rec.hash;
}

/* 弹窗状态：goal = parent（切家长）/ change（改密码），step = check / set1 / set2 */
let pinFlow = null;

function pinDialogEl() { return document.getElementById('pinDialog'); }

function pinSetText(title, tip, isErr) {
  const t = document.getElementById('pinTitle');
  const p = document.getElementById('pinTip');
  if (t) t.textContent = title;
  if (p) {
    p.textContent = tip;
    p.classList.toggle('pin-err', !!isErr);
  }
  const inp = document.getElementById('pinInput');
  if (inp) { inp.value = ''; inp.focus(); }
}

function pinPrompt(step) {
  if (!pinFlow) return;
  pinFlow.step = step;

  const cancel = document.getElementById('pinCancel');
  if (step === 'check') {
    pinSetText(T.pinTitleCheck, pinFlow.goal === 'change' ? T.pinManageTip : T.pinTipCheck, false);
    if (cancel) cancel.textContent = T.pinCancel;
    return;
  }
  if (step === 'set1') {
    pinSetText(T.pinTitleSet, T.pinTipSet, false);
    if (cancel) cancel.textContent = pinFlow.goal === 'parent' ? T.pinSkip : T.pinCancel;
    return;
  }
  pinSetText(T.pinTitleSet, T.pinTipSet2, false);
  if (cancel) cancel.textContent = T.pinCancel;
}

function openPinFlow(step, goal) {
  pinFlow = { goal: goal, step: step, pending: '' };
  const dlg = pinDialogEl();
  if (!dlg) return;
  pinPrompt(step);
  dlg.classList.add('open');
}

function pinClose() {
  pinFlow = null;
  const dlg = pinDialogEl();
  if (dlg) dlg.classList.remove('open');
  const p = document.getElementById('pinTip');
  if (p) p.classList.remove('pin-err');
}

function pinFail(msg) {
  const p = document.getElementById('pinTip');
  if (p) { p.textContent = msg; p.classList.add('pin-err'); }
  const inp = document.getElementById('pinInput');
  if (inp) { inp.value = ''; inp.focus(); }
}

function pinSubmit() {
  if (!pinFlow) return;
  const inp = document.getElementById('pinInput');
  const v = String(inp.value || '').replace(/\D/g, '');
  if (v.length !== 4) { pinFail(T.pinErrLen); return; }

  const goal = pinFlow.goal;

  if (pinFlow.step === 'check') {
    if (!checkPin(v)) { pinFail(T.pinErrWrong); return; }
    if (goal === 'parent') { pinClose(); enterParent(); return; }
    pinPrompt('set1');
    return;
  }

  if (pinFlow.step === 'set1') {
    pinFlow.pending = v;
    pinPrompt('set2');
    return;
  }

  if (v !== pinFlow.pending) {
    pinPrompt('set1');
    pinFail(T.pinErrDiff);
    return;
  }

  if (!savePin(v)) { pinClose(); return; }
  pinClose();
  toast(goal === 'change' ? T.pinChanged : T.pinSetDone);
  if (goal === 'parent') enterParent();
}

/* ---------- 家长 / 孩子视图 ---------- */
function isKid() { return state.view !== 'parent'; }

function applyView() {
  const kid = isKid();
  document.body.classList.toggle('view-kid', kid);
  renderHwTip();
  applyFunShow();          // 娱乐区要不要出现，跟着视图与家长开关走

  // 管理页只有家长能看：切回孩子视图时如果正停在管理页，退回首页
  if (kid) {
    const on = document.querySelector('.tab.on');
    if (on && on.dataset.tab === 'admin') setTab('home');
  }

  const btn = document.getElementById('viewSwitch');
  if (!btn) return;
  btn.textContent = kid ? T.viewKid : T.viewParent;
  btn.setAttribute('aria-pressed', kid ? 'false' : 'true');
  btn.setAttribute('aria-label', kid ? T.viewToParent : T.viewToKid);
  btn.setAttribute('title', kid ? T.viewToParent : T.viewToKid);
}

function enterParent() {
  state.view = 'parent';
  saveState();
  applyView();
  toast(T.toastViewParent);
}

function enterKid() {
  state.view = 'kid';
  saveState();
  applyView();
  toast(T.toastViewKid);
}

function initView() {
  const btn = document.getElementById('viewSwitch');
  if (btn) {
    btn.addEventListener('click', function () {
      if (!isKid()) { enterKid(); return; }
      openPinFlow(hasPin() ? 'check' : 'set1', 'parent');
    });
  }
  applyView();
}

function initPin() {
  const dlg = pinDialogEl();
  if (!dlg) return;

  document.getElementById('pinOk').addEventListener('click', pinSubmit);

  document.getElementById('pinCancel').addEventListener('click', function () {
    const skip = pinFlow && pinFlow.goal === 'parent' && pinFlow.step === 'set1';
    pinClose();
    if (skip) enterParent();   // 暂不设置密码，仍进家长模式
  });

  const inp = document.getElementById('pinInput');
  inp.addEventListener('input', function () {
    inp.value = inp.value.replace(/\D/g, '').slice(0, 4);
  });
  inp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); pinSubmit(); }
  });

  dlg.addEventListener('click', function (e) { if (e.target === dlg) pinClose(); });

  const mgr = document.getElementById('pinManageBtn');
  if (mgr) {
    mgr.addEventListener('click', function () {
      openPinFlow(hasPin() ? 'check' : 'set1', 'change');
    });
  }
}

/* ---------- 错题与犯错：一道题一条 ---------- */
function normalizeMistake(m) {
  if (!m || typeof m !== 'object') return null;
  const title = safeStr(m.title, '').trim();
  const at = safeNum(m.at, 0);
  if (!title || at <= 0) return null;
  return {
    id: safeNum(m.id, at),
    title: title,
    subject: safeStr(m.subject, ''),
    why: safeStr(m.why, ''),
    fix: safeStr(m.fix, ''),
    fixed: !!m.fixed,
    at: at
  };
}

function normalizeMistakes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  list.forEach(function (m) {
    const one = normalizeMistake(m);
    if (one) out.push(one);
  });
  return out;
}

let mistakeFilter = '';

function mistakeSubjectOf(m) {
  return m.subject || T.mistakeNoSubject;
}

function renderMistakeSum() {
  const box = document.getElementById('mistakeSum');
  if (!box) return;

  if (!state.mistakes.length) {
    box.innerHTML = '';
    mistakeFilter = '';
    return;
  }

  const todo = state.mistakes.filter(function (m) { return !m.fixed; }).length;
  const subjects = [];
  state.mistakes.forEach(function (m) {
    const s = mistakeSubjectOf(m);
    if (subjects.indexOf(s) < 0) subjects.push(s);
  });
  if (mistakeFilter && subjects.indexOf(mistakeFilter) < 0) mistakeFilter = '';

  let html = '<span class="mistake-sum-tip">' +
    esc(tpl(T.mistakeSumTip, { n: state.mistakes.length, m: todo })) + '</span>';
  html += '<button class="mistake-chip' + (mistakeFilter ? '' : ' on') + '" type="button" data-m-filter="">' +
    esc(T.mistakeSumAll) + '</button>';
  subjects.forEach(function (s) {
    const left = state.mistakes.filter(function (m) { return mistakeSubjectOf(m) === s && !m.fixed; }).length;
    html += '<button class="mistake-chip' + (mistakeFilter === s ? ' on' : '') + '" type="button" data-m-filter="' +
      esc(s) + '">' + esc(s) + ' ' + left + '</button>';
  });
  box.innerHTML = html;
}

function renderMistakes() {
  const ul = document.getElementById('mistakeList');
  if (!ul) return;

  renderMistakeSum();

  const items = state.mistakes
    .filter(function (m) { return !mistakeFilter || mistakeSubjectOf(m) === mistakeFilter; })
    .sort(function (a, b) { return b.at - a.at; });

  if (!items.length) {
    ul.innerHTML = '<li class="note-empty">' +
      esc(state.mistakes.length ? T.mistakeFilterEmpty : T.mistakeEmpty) + '</li>';
    return;
  }

  ul.innerHTML = items.map(function (m) {
    const subject = mistakeSubjectOf(m);
    return '<li class="mistake' + (m.fixed ? ' fixed' : '') + '">' +
      '<div class="mistake-row">' +
        '<span class="mistake-title">' + esc(m.title) + '</span>' +
        '<span class="note-extra">' + esc(subject) + '</span>' +
        '<button class="mistake-flag' + (m.fixed ? ' on' : '') + '" type="button" data-m-fix="' + m.id + '">' +
          esc(m.fixed ? T.mistakeFixed : T.mistakeTodo) +
        '</button>' +
        '<button class="note-del" type="button" data-m-del="' + m.id + '" aria-label="' + esc(T.mistakeDel) + '">×</button>' +
      '</div>' +
      (m.why ? '<span class="mistake-why">' + esc(m.why) + '</span>' : '') +
      (m.fix ? '<span class="mistake-fix">' + esc(m.fix) + '</span>' : '') +
    '</li>';
  }).join('');
}

function openMistakeForm() {
  const form = document.getElementById('mistakeForm');
  if (!form) return;
  form.hidden = false;
  ['mistakeTitle', 'mistakeSubject', 'mistakeWhy', 'mistakeFix'].forEach(function (id) {
    document.getElementById(id).value = '';
  });
  const box = document.getElementById('mistakeChips');
  if (box && !box.childElementCount && CFG.schoolSubjects) {
    buildNoteChips(CFG.schoolSubjects, document.getElementById('mistakeSubject'), box);
  }
  document.getElementById('mistakeTitle').focus();
}

function closeMistakeForm() {
  const form = document.getElementById('mistakeForm');
  if (form) form.hidden = true;
}

function saveMistake() {
  const title = document.getElementById('mistakeTitle').value.trim();
  if (!title) {
    document.getElementById('mistakeTitle').focus();
    return;
  }

  const now = Date.now();
  state.mistakes.push({
    id: now,
    title: title,
    subject: document.getElementById('mistakeSubject').value.trim(),
    why: document.getElementById('mistakeWhy').value.trim(),
    fix: document.getElementById('mistakeFix').value.trim(),
    fixed: false,
    at: now
  });
  saveState();
  closeMistakeForm();
  renderToday();
  toast(T.mistakeAdded);
}

function initMistakes() {
  const add = document.getElementById('mistakeAdd');
  const form = document.getElementById('mistakeForm');
  if (!add || !form) return;

  add.addEventListener('click', openMistakeForm);
  document.getElementById('mistakeCancel').addEventListener('click', closeMistakeForm);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    saveMistake();
  });

  document.getElementById('mistakeSum').addEventListener('click', function (e) {
    const chip = e.target.closest('[data-m-filter]');
    if (!chip) return;
    mistakeFilter = chip.dataset.mFilter || '';
    renderMistakes();
  });

  document.getElementById('mistakeList').addEventListener('click', function (e) {
    const fixBtn = e.target.closest('[data-m-fix]');
    if (fixBtn) {
      const id = Number(fixBtn.dataset.mFix);
      const one = state.mistakes.filter(function (m) { return m.id === id; })[0];
      if (!one) return;
      one.fixed = !one.fixed;
      saveState();
      renderToday();
      return;
    }

    const delBtn = e.target.closest('[data-m-del]');
    if (delBtn) {
      if (isKid()) { toast(T.modeLocked); return; }
      const id = Number(delBtn.dataset.mDel);
      state.mistakes = state.mistakes.filter(function (m) { return m.id !== id; });
      saveState();
      renderToday();
    }
  });
}

/* ---------- 扣分表：一张卷子扣在哪几处 ---------- */
let deductNoteId = 0;

function deductTotal(note) {
  if (!note || !note.deducts) return 0;
  return note.deducts.reduce(function (sum, d) { return sum + safeNum(d.pts, 0); }, 0);
}

function renderDeductDialog() {
  const note = state.notes.filter(function (n) { return n.id === deductNoteId; })[0];
  const ul = document.getElementById('deductList');
  const total = document.getElementById('deductTotal');

  if (!note) { ul.innerHTML = ''; total.textContent = ''; return; }
  if (!note.deducts) note.deducts = [];

  if (!note.deducts.length) {
    ul.innerHTML = '<li class="deduct-empty">' + esc(T.deductEmpty) + '</li>';
  } else {
    ul.innerHTML = note.deducts.map(function (d, i) {
      return '<li class="deduct-item">' +
        '<span>' + esc(d.why || T.dash) + '</span>' +
        '<span class="deduct-pts-val">-' + esc(String(d.pts)) + '</span>' +
        '<button class="deduct-del" type="button" data-deduct-del="' + i + '" aria-label="' + esc(T.deductDel) + '">×</button>' +
      '</li>';
    }).join('');
  }

  total.textContent = note.deducts.length ? tpl(T.deductTotal, { n: deductTotal(note) }) : '';
}

function openDeductDialog(id) {
  deductNoteId = id;
  document.getElementById('deductWhy').value = '';
  document.getElementById('deductPts').value = '';
  renderDeductDialog();
  document.getElementById('deductDialog').classList.add('open');
}

function closeDeductDialog() {
  deductNoteId = 0;
  document.getElementById('deductDialog').classList.remove('open');
}

function addDeduct() {
  const note = state.notes.filter(function (n) { return n.id === deductNoteId; })[0];
  if (!note) { closeDeductDialog(); return; }

  const pts = Number(document.getElementById('deductPts').value);
  if (!pts || pts <= 0) { document.getElementById('deductPts').focus(); return; }

  if (!note.deducts) note.deducts = [];
  note.deducts.push({ why: document.getElementById('deductWhy').value.trim(), pts: pts });
  saveState();

  document.getElementById('deductWhy').value = '';
  document.getElementById('deductPts').value = '';
  renderDeductDialog();
  renderToday();
  toast(T.deductAdded);
}

function deleteDeduct(idx) {
  const note = state.notes.filter(function (n) { return n.id === deductNoteId; })[0];
  if (!note || !note.deducts) return;
  note.deducts.splice(idx, 1);
  saveState();
  renderDeductDialog();
  renderToday();
}

function initDeduct() {
  document.getElementById('deductAdd').addEventListener('click', addDeduct);
  document.getElementById('deductClose').addEventListener('click', closeDeductDialog);
  document.getElementById('deductList').addEventListener('click', function (e) {
    const btn = e.target.closest('[data-deduct-del]');
    if (btn) deleteDeduct(Number(btn.dataset.deductDel));
  });

  ['examList', 'rewardList', 'paperList'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function (e) {
      const btn = e.target.closest('[data-deduct]');
      if (btn) openDeductDialog(Number(btn.dataset.deduct));
    });
  });
}

/* ---------- 作业：今天的清单，状态一路往右推 ---------- */
/* 周五留的作业，周末还得做：周六周日把它也算进「当天的作业」，照常打勾、改分类、删掉 */
function hwTodayKeys(now) {
  const d = now ? new Date(now) : new Date();
  const keys = [dayKey(d.getTime())];
  const wd = d.getDay();
  if (wd === 0 || wd === 6) {
    const back = wd === 0 ? 2 : 1;          // 周日退两天、周六退一天，都落到周五
    const fri = new Date(d.getTime());
    fri.setDate(d.getDate() - back);
    keys.push(dayKey(fri.getTime()));
  }
  return keys;
}

function todayHomework() {
  const keys = hwTodayKeys();
  return state.homework.filter(function (h) {
    return keys.indexOf(dayKey(h.at)) >= 0;
  }).sort(function (a, b) { return a.at - b.at; });
}

/* 历史作业开关就挂在学习卡头上：开着才把没做完的老作业翻出来 */
const HW_HIST_KEY = 'wengu_hw_hist_v1';
let hwHistOn = false;
try { hwHistOn = localStorage.getItem(HW_HIST_KEY) === '1'; } catch (e) {}

function hwHistSave() {
  try { localStorage.setItem(HW_HIST_KEY, hwHistOn ? '1' : '0'); } catch (e) {}
}

function syncHwHistBtn() {
  const btn = document.getElementById('studyHist');
  if (!btn) return;
  btn.textContent = hwHistOn ? T.hwHistHide : T.hwHistShow;
  btn.dataset.on = hwHistOn ? '1' : '0';
  btn.setAttribute('aria-pressed', hwHistOn ? 'true' : 'false');
  const box = document.getElementById('histHw');
  if (box) box.hidden = !hwHistOn;
}

const HW_WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* 点历史作业 = 把它当今天的作业：日期改成现在，立刻进「今天的作业」，状态还是没开始。
   原来那天记在 fromDay 上，今日清单里仍能看出这是补的哪天的 */
function promoteHomework(id) {
  const h = findHomework(id);
  if (!h) return;

  const now = Date.now();
  h.fromDay = dayKey(h.at);
  h.at = now;
  h.updated = now;
  saveState();
  renderHomework();
  renderChips();                     // 清单里这一项消失，名字进今日候选
  toast(T.hwHistMoved);
}

function hwDayLabel(ts) {
  const d = new Date(ts);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + HW_WD[d.getDay()];
}

/* 历史作业是「内容 + 日期」合起来的一项，日期只用数字，省得一行放不下 */
function hwShortDay(ts) {
  const d = new Date(ts);
  return (d.getMonth() + 1) + '/' + d.getDate();
}

/* dayKey('2026-11-21') 也照上面的格式写回 11/21：补上来的作业要认得出是哪天的 */
function shortDayKey(dk) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dk || ''));
  return m ? (Number(m[2]) + '/' + Number(m[3])) : '';
}

function hwStatusText(status) {
  if (status === 'doing') return T.hwStatusDoing;
  if (status === 'done') return T.hwStatusDone;
  return T.hwStatusTodo;
}

function renderHomework() {
  const ul = document.getElementById('hwList');
  const tip = document.getElementById('hwMissing');
  if (!ul) return;

  const todayKeys = hwTodayKeys();
  const items = todayHomework();
  const missing = items.filter(function (h) { return h.missing && h.status !== 'done'; });

  if (tip) {
    tip.hidden = missing.length === 0;
    tip.textContent = tpl(T.hwMissingLine, { n: missing.length });
  }

  if (!items.length) {
    ul.innerHTML = '<li class="note-empty">' + esc(T.hwEmpty) + '</li>';
    return;
  }

  ul.innerHTML = items.map(function (h) {
    const sub = h.subject ? '<span class="hw-sub">' + esc(h.subject) + '</span>' : '';
    const cat = h.cat || chipCatOf(h.title);
    const dk = dayKey(h.at);
    // 从历史里补上来的，标题后面用括号标出原来那天，免得和今天的同名作业混一起
    const fromTag = (h.fromDay && h.fromDay !== dk)
      ? '<span class="hw-from">（' + esc(shortDayKey(h.fromDay)) + '）</span>' : '';
    // 周末带出来的周五作业单独标一下，免得以为记到今天了
    const friTag = (todayKeys.indexOf(dk) >= 0 && dk !== dayKey(Date.now()))
      ? '<span class="hw-flag">' + esc(T.hwFriTag) + '</span>' : '';

    return '<li class="hw s-' + h.status + '" data-hw="' + h.id + '">' +
      '<button class="hw-status s-' + h.status + '" type="button" data-hw-status="' + h.id + '">' +
        esc(hwStatusText(h.status)) +
      '</button>' +
      '<span class="hw-main">' +
        '<span class="hw-title">' + esc(h.title) + fromTag + '</span>' +
        sub +
      '</span>' +
      friTag +
      '<button class="hw-cat" type="button" data-hw-cat="' + h.id + '" data-cat="' + cat + '" ' +
        'aria-label="' + esc(T.hwCatTip) + '">' + esc(catLabel(cat)) + '</button>' +
      '<button class="hw-miss' + (h.missing ? ' on' : '') + '" type="button" data-hw-miss="' + h.id + '" ' +
        'aria-label="' + esc(h.missing ? T.hwNeedOff : T.hwNeedOn) + '">' + esc(T.hwNeed) + '</button>' +
      '<button class="hw-del" type="button" data-hw-del="' + h.id + '" aria-label="' + esc(T.hwDel) + '">×</button>' +
    '</li>';
  }).join('');
}

/* 每天一条默认作业「回顾」：一天只加一次，家长自己删了当天也不再补 */
const HW_REVIEW_KEY = 'wengu_review_day_v1';
let hwReviewDay = '';

function ensureReviewHomework(now) {
  const ts = now || Date.now();
  const k = dayKey(ts);
  if (k === hwReviewDay) return false;
  hwReviewDay = k;

  // 别的设备可能已经加过：今天已经有「回顾」就不再添第二条
  const has = state.homework.some(function (h) {
    return h.auto === 'review' && dayKey(h.at) === k;
  });
  let marked = '';
  try { marked = localStorage.getItem(HW_REVIEW_KEY) || ''; } catch (e) {}
  if (has || marked === k) {
    try { localStorage.setItem(HW_REVIEW_KEY, k); } catch (e) {}
    return false;
  }

  state.homework.push({
    id: ts,
    title: T.hwReview,
    subject: '',
    status: 'todo',
    missing: false,
    cat: '',
    at: ts,
    updated: ts,
    auto: 'review'
  });
  try { localStorage.setItem(HW_REVIEW_KEY, k); } catch (e) {}
  return true;
}

/* 历史作业：不是今天的、还没做完的，按日期从近到远；做过的就不翻出来了 */
function histHomework() {
  const keys = hwTodayKeys();
  return state.homework.filter(function (h) {
    return h.status !== 'done' && keys.indexOf(dayKey(h.at)) < 0;
  }).sort(function (a, b) { return b.at - a.at; });
}

/* 学习卡里的历史清单：一行一项，名字 + 一个日期小圆点，点一下就当今天的作业 */
function renderHistHw() {
  const box = document.getElementById('histHw');
  if (!box) return;

  box.hidden = !hwHistOn;
  if (!hwHistOn) { box.innerHTML = ''; return; }

  const items = histHomework();
  if (!items.length) {
    box.innerHTML = '<span class="hist-hw-empty">' + esc(T.hwHistEmpty) + '</span>';
    return;
  }

  box.innerHTML = '<span class="hist-hw-head">' + esc(T.hwHistHead) + '</span>' +
    items.map(function (h) {
      const d = new Date(h.at);
      const hue = (d.getDate() * 37) % 360;      // 同一天一个颜色，扫一眼就知道是哪天的
      // 一项历史作业 = 作业内容 + 那天的日期，点就是分隔，别拆成两个能认错的词
      return '<button class="hist-hw-item" type="button" data-hist-hw="' + h.id + '">' +
        '<span class="hist-hw-name">' + esc(h.title) + '</span>' +
        '<span class="hist-hw-when">' +
          '<span class="hist-hw-dot" aria-hidden="true" style="--dot:hsl(' + hue + ' 68% 58%)"></span>' +
          '<span class="hist-hw-day">' + esc(hwShortDay(h.at)) + '</span>' +
        '</span>' +
      '</button>';
    }).join('');
}

function findHomework(id) {
  return state.homework.filter(function (h) { return h.id === id; })[0] || null;
}

/* 科目分类：显示名 + 手动改（点一下轮换语文→数学→英语→其他） */
function catLabel(key) {
  const hit = (CFG.chipCats || []).filter(function (c) { return c.key === key; })[0];
  return hit ? hit.label : '';
}

/* 这项作业今天手动设过分类就用它，没设过交给关键词去猜 */
function hwCatOf(title) {
  const t = String(title || '').trim();
  if (!t) return '';
  const k = todayKey();
  const hit = state.homework.filter(function (h) {
    return dayKey(h.at) === k && String(h.title || '').trim() === t;
  })[0];
  return hit && CAT_KEYS.indexOf(hit.cat) >= 0 ? hit.cat : '';
}

function cycleHomeworkCat(id) {
  if (isKid()) { toast(T.modeLocked); return; }
  const h = findHomework(id);
  if (!h) return;

  const cur = CAT_KEYS.indexOf(h.cat || chipCatOf(h.title));
  h.cat = CAT_KEYS[(cur < 0 ? 0 : cur + 1) % CAT_KEYS.length];
  h.updated = Date.now();
  saveState();
  renderHomework();
  renderChips();                     // 首页任务分组跟着换
  toast(catLabel(h.cat));
}

/* 学习区里新写的任务（打字/语音/拍照/截取都可能出现）：没记过就补一条今日作业，返回新条目 */
function ensureHomework(title) {
  const t = String(title || '').trim();
  if (!t) return null;

  const k = todayKey();
  const hit = state.homework.filter(function (h) {
    return dayKey(h.at) === k && String(h.title || '').trim() === t;
  })[0];
  if (hit) {                          // 已经有了，不重复记；项目库只刷一下最近使用
    rememberItem(t, hit.cat);
    return null;
  }

  const now = Date.now();
  let id = now;
  while (findHomework(id)) id += 1;   // 同一毫秒连着记两条也别撞 id

  state.homework.push({
    id: id,
    title: t.slice(0, 40),
    subject: '',
    cat: chipCatOf(t),                // 按关键词先归到语文/数学/英语/其他
    status: 'todo',
    missing: false,
    at: now,
    updated: now
  });

  rememberItem(t, chipCatOf(t));      // 起过的名字进项目库，明天还能直接点
  return t;
}

/* 作业状态跟着居家学习走：开始学它 = 在做，这一轮学完 = 已完成 */
function setHwStatus(title, status) {
  const t = String(title || '').trim();
  if (!t) return false;

  const k = todayKey();
  let hit = null;
  state.homework.forEach(function (h) {
    if (hit) return;
    if (dayKey(h.at) === k && String(h.title || '').trim() === t) hit = h;
  });
  if (!hit || hit.status === status) return false;

  hit.status = status;
  hit.updated = Date.now();
  return true;
}

/* 未开始 → 在做 → 已完成 → 未开始，点一下推一格 */
function cycleHomework(id) {
  const h = findHomework(id);
  if (!h) return;
  const i = HW_STATUS.indexOf(h.status);
  h.status = HW_STATUS[(i + 1) % HW_STATUS.length];
  h.updated = Date.now();
  saveState();
  renderToday();
  if (h.status === 'done') {
    toast(T.hwDoneToast);
    kpHwRecite(h.title);   // 背诵类作业做完，顺手把今天的抽背打开
  }
}

function toggleHomeworkMissing(id) {
  const h = findHomework(id);
  if (!h) return;
  h.missing = !h.missing;
  h.updated = Date.now();
  saveState();
  renderHomework();
  toast(h.missing ? T.hwMissingToast : T.hwReadyToast);
}

function deleteHomework(id) {
  if (isKid()) { toast(T.modeLocked); return; }
  state.homework = state.homework.filter(function (h) { return h.id !== id; });
  saveState();
  renderToday();
}

function openHwForm() {
  const form = document.getElementById('hwForm');
  if (!form) return;
  form.hidden = false;
  document.getElementById('hwFormTip').textContent = T.hwTip;
  document.getElementById('hwTitle').value = '';
  document.getElementById('hwSubject').value = '';
  document.getElementById('hwTitle').focus();
}

function closeHwForm() {
  const form = document.getElementById('hwForm');
  if (form) form.hidden = true;
}

function saveHw() {
  const box = document.getElementById('hwTitle');
  const lines = String(box.value || '').split(/\r?\n/).map(function (s) {
    return s.trim();
  }).filter(Boolean).slice(0, 30);

  if (!lines.length) {
    box.focus();
    return;
  }

  const subject = document.getElementById('hwSubject').value.trim();
  const now = Date.now();

  // 一行一项：每条各自成一条作业，顺序按输入的顺序排
  lines.forEach(function (title, i) {
    state.homework.push({
      id: now + i,
      title: title.slice(0, 40),
      subject: subject,
      cat: chipCatOf(title),
      status: 'todo',
      missing: false,
      at: now + i,
      updated: now
    });
    rememberItem(title, chipCatOf(title));   // 同时进学习项目库：明天、下周还是可选
  });

  saveState();
  closeHwForm();
  renderHomework();
  renderToday();
  toast(lines.length > 1 ? tpl(T.hwAddedN, { n: lines.length }) : T.hwAdded);
}

function initHomework() {
  const add = document.getElementById('hwAdd');
  const form = document.getElementById('hwForm');
  if (!add || !form) return;

  add.addEventListener('click', openHwForm);

  // 作业上方的历史开关已经搬去学习卡头，这里只管今天的清单
  syncHwHistBtn();
  document.getElementById('hwCancel').addEventListener('click', closeHwForm);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    saveHw();
  });

  document.getElementById('hwList').addEventListener('click', function (e) {
    const status = e.target.closest('[data-hw-status]');
    if (status) { cycleHomework(Number(status.dataset.hwStatus)); return; }

    const cat = e.target.closest('[data-hw-cat]');
    if (cat) { cycleHomeworkCat(Number(cat.dataset.hwCat)); return; }

    const miss = e.target.closest('[data-hw-miss]');
    if (miss) { toggleHomeworkMissing(Number(miss.dataset.hwMiss)); return; }

    const del = e.target.closest('[data-hw-del]');
    if (del) { deleteHomework(Number(del.dataset.hwDel)); return; }
  });
}

/* 今天还没记作业 → 首页亮一条提醒，点一下跳到「今日」 */
function renderHwTip() {
  const box = document.getElementById('hwTip');
  if (!box) return;

  let show = false;
  if (!isKid()) {
    const from = safeNum(cfgValue('homework.remindFrom'), 15);
    show = new Date().getHours() >= from && todayHomework().length === 0;
  }
  box.hidden = !show;
}

function initHwTip() {
  const box = document.getElementById('hwTip');
  if (!box) return;
  box.addEventListener('click', function () { setTab('today'); });
}

/* ===================== 在校：上课 / 自习课 / 午休 / 课后辅导 ===================== */
function schoolOfDay(k) {
  return state.school.filter(function (s) { return dayKey(s.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
}

function slotLabel(slot) {
  return T['schoolSlot_' + slot] || T.schoolTitle;
}

/* 一句话看今天在学校怎么样：记了几个时段、作业交了几项、考了几场、试卷订正了没 */
function schoolLine(k) {
  const list = schoolOfDay(k);
  const used = SCHOOL_SLOTS.filter(function (sl) {
    return list.some(function (s) { return s.slot === sl; });
  }).length;

  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; });
  const hwDone = hw.filter(function (h) { return h.status === 'done'; }).length;
  const exams = state.notes.filter(function (n) { return n.type === 'exam' && dayKey(n.at) === k; });
  const papers = state.notes.filter(function (n) { return n.type === 'paper' && dayKey(n.at) === k; });
  const fixed = papers.filter(function (n) { return n.fixed === true; }).length;

  const parts = [tpl(T.schoolSlotLine, { n: used, t: SCHOOL_SLOTS.length })];
  if (hw.length) parts.push(tpl(T.schoolHwLine, { done: hwDone, all: hw.length }));
  if (exams.length) parts.push(tpl(T.schoolExamLine, { n: exams.length }));
  if (papers.length) {
    parts.push(tpl(T.schoolPaperLine, { done: fixed, all: papers.length }));
    const unchecked = papers.filter(function (n) { return n.checked !== true; }).length;
    if (unchecked) parts.push(tpl(T.schoolPaperUnchecked, { n: unchecked }));
  }
  return parts.join(' · ');
}

function renderSchool() {
  const box = document.getElementById('slotList');
  if (!box) return;

  const list = schoolOfDay(todayKey());
  const kid = isKid();

  box.innerHTML = SCHOOL_SLOTS.map(function (slot) {
    const rows = list.filter(function (s) { return s.slot === slot; }).map(function (s) {      // 存的是结构化字段，显示时拼回来：科目 · 第几单元 · 课时 · 教材/练习册 P32 · 补充说明
      const resText = [SLOT_RES_LABEL[s.res] || '', s.resPos || ''].filter(Boolean).join(' ');
      const main = [
        s.subject,
        safeNum(s.unitNo, 0) > 0 ? '第 ' + safeNum(s.unitNo, 0) + ' 单元' : '',
        s.lesson,
        resText,
        s.what
      ].filter(Boolean).join(' · ');
      return '<li class="note"><div class="note-row">' +
        '<span class="note-name">' + esc(main) + '</span>' +
        (kid ? '' : '<button class="note-del" type="button" data-slotdel="' + s.id +
          '" aria-label="' + esc(T.noteDel) + '">×</button>') +
        '</div></li>';
    }).join('');

    // 早自习跟上课、自习一样：空着就等 ＋ 打开表单填，不再塞一颗固定的「回顾」
    const empty = '<li class="note-empty">' + esc(T.schoolEmpty) + '</li>';

    return '<div class="slot" data-slot="' + slot + '">' +
      '<div class="sec-head">' +
        '<span class="sec-title">' + esc(slotLabel(slot)) + '</span>' +
        (kid ? '' : '<button class="sec-add" type="button" data-slotadd="' + slot +
          '" aria-label="' + esc(T.noteAdd) + '">＋</button>') +
      '</div>' +
      '<ul class="note-list">' + (rows || empty) + '</ul>' +
      '</div>';
  }).join('');

  document.getElementById('todayDigest').textContent = schoolLine(todayKey());
}

const slotForm = document.getElementById('slotForm');
let slotEditing = '';

/* 资料在哪本上、翻到第几：教材 / 练习册 / 卷子，U 单元 / L 课时 / P 页 */
const SLOT_RES_LABEL = { book: '教材', wb: '练习册', paper: '卷子' };
let slotRes = '';
let slotMark = '';                       // 当前在填 U / L / P 哪一个
let slotPos = { U: '', L: '', P: '' };
let slotUnitNo = '';                     // 选中的单元（单选，一颗圆点）
let slotLessonName = '';                 // 选中的课时名

function slotPosText() {
  return ['U', 'L', 'P'].filter(function (k) { return slotPos[k]; })
    .map(function (k) { return k + slotPos[k]; }).join(' ');
}

function renderSlotMarks() {
  document.querySelectorAll('#slotRes .slot-pill').forEach(function (b) {
    b.classList.toggle('on', b.getAttribute('data-res') === (slotRes || ''));
  });
  document.querySelectorAll('#slotLpu .slot-pill').forEach(function (b) {
    b.classList.toggle('on', b.getAttribute('data-lpu') === (slotMark || ''));
  });

  const pos = document.getElementById('slotPos');
  if (pos) {
    const parts = ['U', 'L', 'P'].map(function (k) {
      if (k === slotMark) return k + ' ' + (slotPos[k] || '–');
      return slotPos[k] ? k + ' ' + slotPos[k] : '';
    }).filter(Boolean);
    pos.textContent = parts.join(' · ');
  }

  const pad = document.getElementById('numPad');
  if (pad) pad.hidden = !slotMark;
}

/* 数字面板只搭一次：九个数字 + 清空 + 0 + 退格 */
function buildNumPad() {
  const pad = document.getElementById('numPad');
  if (!pad || pad.childElementCount) return;

  ['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(function (n) {
    pad.appendChild(numKey(n, 'num', n));
  });
  pad.appendChild(numKey('清空', 'clear', ''));
  pad.appendChild(numKey('0', 'num', '0'));
  pad.appendChild(numKey('←', 'back', ''));
}

function numKey(label, kind, num) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'num-key' + (kind === 'num' ? '' : ' num-fn');
  b.textContent = label;
  b.setAttribute('data-fn', kind);
  if (kind === 'num') b.setAttribute('data-num', num);
  return b;
}

/* 点数字就往当前那一位后面接，最多三位：99 页、第 120 课都塞得下 */
function onNumKey(b) {
  if (!slotMark) return;
  const fn = b.getAttribute('data-fn');
  const cur = slotPos[slotMark] || '';

  if (fn === 'clear') slotPos[slotMark] = '';
  else if (fn === 'back') slotPos[slotMark] = cur.slice(0, -1);
  else {
    if (cur.length >= 3) return;
    const d = b.getAttribute('data-num');
    slotPos[slotMark] = cur === '0' ? d : cur + d;
  }
  renderSlotMarks();
}

/* 单元、课时从知识点库里取：只认当前科目、当前这一册 */
function slotPointsOf(subject) {
  const s = String(subject || '').trim();
  if (!s || typeof KB === 'undefined' || !KB || !Array.isArray(KB.points)) return [];
  return KB.points.filter(function (p) {
    return p.subject === s && (!p.book || p.book === kpBook);
  });
}

/* 第一级定下来，第二级才有得选：单元按 unitNo 去重排好，一颗颗圆点摆出来 */
function fillSlotUnits(subject) {
  const box = document.getElementById('slotUnit');
  if (!box) return;

  slotUnitNo = '';
  const nos = [];
  slotPointsOf(subject).forEach(function (p) {
    if (nos.indexOf(p.unitNo) < 0) nos.push(p.unitNo);
  });
  nos.sort(function (a, b) { return a - b; });

  box.innerHTML = nos.map(function (n) {
    return '<button class="slot-radio" type="button" aria-checked="false" data-unit="' + esc(n) + '">第 ' + esc(n) + ' 单元</button>';
  }).join('');
  box.hidden = !nos.length;

  fillSlotLessons(subject, '');
}

/* 选到第几单元，课时只列这一单元的；一个单元里有多条就一条条列出来 */
function fillSlotLessons(subject, unitNo) {
  const box = document.getElementById('slotLesson');
  if (!box) return;

  slotLessonName = '';
  if (unitNo === '' || unitNo === null || unitNo === undefined) {
    box.innerHTML = '';
    box.hidden = true;
    return;
  }

  const list = slotPointsOf(subject).filter(function (p) {
    return String(p.unitNo) === String(unitNo);
  });

  box.innerHTML = list.map(function (p) {
    return '<button class="slot-radio" type="button" aria-checked="false" data-lesson="' + esc(p.name) + '">' + esc(p.name) + '</button>';
  }).join('');
  box.hidden = !list.length;
}

/* 圆点点亮哪一颗：一组里只有一颗是 on */
function markSlotRadio(box, on) {
  if (!box) return;
  box.querySelectorAll('.slot-radio').forEach(function (b) {
    b.classList.toggle('on', b === on);
    b.setAttribute('aria-checked', b === on ? 'true' : 'false');
  });
}

/* 选中的单元、课时读回来：只点了单元也算数，课时可以不点 */
function slotLessonPick() {
  if (!slotUnitNo) return null;

  const subject = document.getElementById('slotSubject').value.trim();
  const list = slotPointsOf(subject).filter(function (p) {
    return String(p.unitNo) === String(slotUnitNo);
  });
  const p = slotLessonName
    ? list.filter(function (x) { return x.name === slotLessonName; })[0]
    : null;
  // 没点课时就用这一单元里任意一条的单元名，回显才不会只剩一个「第 2 单元」
  const unitName = p ? (p.unit || '') : (list[0] ? (list[0].unit || '') : '');

  return { unitNo: safeNum(Number(slotUnitNo), 0), lesson: p ? p.name : '', unitName: unitName };
}

function openSlotForm(slot) {
  const holder = document.querySelector('.slot[data-slot="' + slot + '"]');
  if (!holder || !slotForm) return;

  slotEditing = slot;
  const ul = holder.querySelector('.note-list');
  ul.parentNode.insertBefore(slotForm, ul.nextSibling);
  slotForm.dataset.slot = slot;
  slotForm.hidden = false;

  document.getElementById('slotFormTip').textContent = slotLabel(slot);
  const subj = document.getElementById('slotSubject');
  const what = document.getElementById('slotWhat');
  subj.value = '';
  what.value = '';

  // 午休没什么科目好选；其余三段都能点到科目，自习和课后辅导也常按科目记
  const chips = document.getElementById('slotChips');
  const subjects = CFG.schoolSubjects || [];
  const showChips = slot !== 'nap' && subjects.length > 0;
  chips.hidden = !showChips;
  if (showChips) {
    if (!chips.childElementCount) buildNoteChips(subjects, subj, chips);
    chips.querySelectorAll('.note-chip').forEach(function (x) { x.classList.remove('on'); });
  }

  subj.hidden = slot === 'nap';

  // 有知识点库才给三级联动；没有就退回手填
  const cascade = document.getElementById('slotCascade');
  const canCascade = showChips && kpAll().length > 0;
  if (cascade) cascade.hidden = !canCascade;
  if (canCascade) fillSlotUnits('');

  // 教材 / 练习册 / 卷子 与 U L P：午休用不上，其余三段都留着
  slotRes = '';
  slotMark = '';
  slotPos = { U: '', L: '', P: '' };
  ['slotRes', 'slotLpu'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.hidden = slot === 'nap';
  });
  buildNumPad();
  renderSlotMarks();

  (slot === 'nap' ? what : subj).focus();
}

function closeSlotForm() {
  if (!slotForm) return;
  slotForm.hidden = true;
  slotForm.dataset.slot = '';
  slotEditing = '';
}

function saveSlot() {
  const slot = slotEditing;
  if (!slot) return;

  const subjEl = document.getElementById('slotSubject');
  const whatEl = document.getElementById('slotWhat');
  const subject = slot === 'nap' ? '' : subjEl.value.trim();
  const what = whatEl.value.trim();
  const pick = slotLessonPick();
  const res = slot === 'nap' ? '' : slotRes;
  const resPos = slot === 'nap' ? '' : slotPosText();

  if (!subject && !what && !pick) { whatEl.focus(); return; }

  state.school.push({
    id: Date.now(),
    at: Date.now(),
    slot: slot,
    subject: subject,
    what: what,
    unitNo: pick ? pick.unitNo : 0,
    unitName: pick ? pick.unitName : '',
    lesson: pick ? pick.lesson : '',
    res: res,
    resPos: resPos
  });

  saveState();
  closeSlotForm();
  renderToday();
  toast(T.noteSaved);
}

function initSchool() {
  const box = document.getElementById('slotList');
  if (!box) return;

  box.addEventListener('click', function (e) {
    const add = e.target.closest('[data-slotadd]');
    if (add) {
      if (isKid()) { toast(T.modeLocked); return; }
      openSlotForm(add.getAttribute('data-slotadd'));
      return;
    }

    const del = e.target.closest('[data-slotdel]');
    if (del) {
      if (isKid()) { toast(T.modeLocked); return; }
      const id = Number(del.getAttribute('data-slotdel'));
      state.school = state.school.filter(function (s) { return s.id !== id; });
      saveState();
      renderToday();
    }
  });

  if (slotForm) {
    slotForm.addEventListener('submit', function (e) {
      e.preventDefault();
      saveSlot();
    });
    document.getElementById('slotCancel').addEventListener('click', closeSlotForm);

    // 三级联动：手写或点 chip 改了科目，单元跟着换；点了某一单元，课时跟着换
    const subjEl = document.getElementById('slotSubject');
    const unitBox = document.getElementById('slotUnit');
    const lessonBox = document.getElementById('slotLesson');
    const onSubj = function () { fillSlotUnits(subjEl.value.trim()); };
    subjEl.addEventListener('input', onSubj);
    subjEl.addEventListener('change', onSubj);

    unitBox.addEventListener('click', function (e) {
      const b = e.target.closest('[data-unit]');
      if (!b) return;
      slotUnitNo = b.getAttribute('data-unit');
      markSlotRadio(unitBox, b);
      fillSlotLessons(subjEl.value.trim(), slotUnitNo);
    });

    lessonBox.addEventListener('click', function (e) {
      const b = e.target.closest('[data-lesson]');
      if (!b) return;
      slotLessonName = b.getAttribute('data-lesson');
      markSlotRadio(lessonBox, b);
    });

    // 资料、U L P、数字面板
    document.getElementById('slotRes').addEventListener('click', function (e) {
      const b = e.target.closest('[data-res]');
      if (!b) return;
      const v = b.getAttribute('data-res');
      slotRes = slotRes === v ? '' : v;      // 再点一下取消
      renderSlotMarks();
    });

    document.getElementById('slotLpu').addEventListener('click', function (e) {
      const b = e.target.closest('[data-lpu]');
      if (!b) return;
      const v = b.getAttribute('data-lpu');
      slotMark = slotMark === v ? '' : v;
      renderSlotMarks();
    });

    document.getElementById('numPad').addEventListener('click', function (e) {
      const b = e.target.closest('.num-key');
      if (b) onNumKey(b);
    });
  }
}

function renderToday() {
  renderSchool();
  renderHomework();
  renderMistakes();
  renderNoteList('reward');
  renderNoteList('exam');
  renderNoteList('paper');
  renderHwTip();
}

/* 在校学习内容：科目点一下就填进"科目"那格 */
function buildNoteChips(list, input, box) {
  box.innerHTML = '';
  list.forEach(function (label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'note-chip';
    b.textContent = label;
    b.addEventListener('click', function () {
      input.value = label;
      box.querySelectorAll('.note-chip').forEach(function (x) { x.classList.toggle('on', x === b); });
      input.focus();
    });
    box.appendChild(b);
  });
}

function syncNoteChips(type, input) {
  const box = document.getElementById('noteChips');
  if (!box) return;
  const show = type === 'study' && CFG.schoolSubjects && CFG.schoolSubjects.length;
  box.hidden = !show;
  if (!show) { box.innerHTML = ''; return; }
  if (!box.childElementCount) buildNoteChips(CFG.schoolSubjects, input, box);
  box.querySelectorAll('.note-chip').forEach(function (x) {
    x.classList.toggle('on', x.textContent === input.value.trim());
  });
}

/* ＋ 号：把共用的小表单挪到对应小节下面 */
function openNoteForm(type) {
  const form = document.getElementById('noteForm');
  const conf = NOTE_SECTIONS[type];
  const list = document.getElementById(conf.list);

  list.parentNode.insertBefore(form, list.nextSibling);
  form.dataset.type = type;
  form.hidden = false;

  document.getElementById('noteFormTip').textContent = T[conf.tipKey];
  document.getElementById('noteName').placeholder = T[conf.nameKey];
  document.getElementById('noteExtra').placeholder = T[conf.extraKey];
  document.getElementById('noteName').value = '';
  document.getElementById('noteExtra').value = '';
  document.getElementById('noteMemo').value = '';
  syncNoteChips(type, document.getElementById('noteExtra'));
  document.getElementById('noteName').focus();
}

function closeNoteForm() {
  const form = document.getElementById('noteForm');
  if (!form) return;
  form.hidden = true;
  form.dataset.type = '';
}

function saveNote() {
  const form = document.getElementById('noteForm');
  const type = form.dataset.type;
  const name = document.getElementById('noteName').value.trim();

  if (!type || !name) {
    document.getElementById('noteName').focus();
    return;
  }

  const note = {
    id: Date.now(),
    type: type,
    name: name,
    extra: document.getElementById('noteExtra').value.trim(),
    memo: document.getElementById('noteMemo').value.trim(),
    at: Date.now()
  };
  if (type === 'reward') note.kind = 'good';
  if (type === 'paper') { note.done = false; note.checked = false; note.fixed = false; }
  state.notes.push(note);

  saveState();
  closeNoteForm();
  renderToday();
  toast(type === 'paper' ? T.paperAsk : T.noteSaved);
}

function initToday() {
  document.querySelectorAll('.sec-add').forEach(function (b) {
    if (!b.dataset.note) return;
    b.addEventListener('click', function () { openNoteForm(b.dataset.note); });
  });

  document.getElementById('noteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    saveNote();
  });
  document.getElementById('noteCancel').addEventListener('click', closeNoteForm);

  ['rewardList', 'examList', 'paperList'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function (e) {
      // 试卷：先问做完了吗、检查了吗，再看订正
      const pd = e.target.closest('[data-pdone]');
      if (pd) {
        if (isKid()) { toast(T.modeLocked); return; }
        const nid = Number(pd.getAttribute('data-pdone'));
        state.notes.forEach(function (n) { if (n.id === nid) n.done = !n.done; });
        saveState();
        renderToday();
        return;
      }

      const pc = e.target.closest('[data-pcheck]');
      if (pc) {
        if (isKid()) { toast(T.modeLocked); return; }
        const cid = Number(pc.getAttribute('data-pcheck'));
        state.notes.forEach(function (n) { if (n.id === cid) n.checked = !n.checked; });
        saveState();
        renderToday();
        return;
      }

      // 试卷：点一下切换「已订正 / 没订正」
      const fx = e.target.closest('[data-fixed]');
      if (fx) {
        if (isKid()) { toast(T.modeLocked); return; }
        const nid = Number(fx.getAttribute('data-fixed'));
        state.notes.forEach(function (n) { if (n.id === nid) n.fixed = !n.fixed; });
        saveState();
        renderToday();
        return;
      }

      // 奖励与犯错：点一下切换「奖励 / 犯错」
      const kd = e.target.closest('[data-kind]');
      if (kd) {
        if (isKid()) { toast(T.modeLocked); return; }
        const kid = Number(kd.getAttribute('data-kind'));
        state.notes.forEach(function (n) { if (n.id === kid) n.kind = n.kind === 'bad' ? 'good' : 'bad'; });
        saveState();
        renderToday();
        return;
      }

      const btn = e.target.closest('[data-del]');
      if (!btn) return;
      if (isKid()) { toast(T.modeLocked); return; }
      const noteId = Number(btn.dataset.del);
      state.notes = state.notes.filter(function (n) { return n.id !== noteId; });
      saveState();
      renderToday();
    });
  });

  initSchool();
}

/* ===================== 学习日报：画成一张图片 ===================== */
const R = CFG.report;
let reportCanvas = null;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/* ---------- 某一天的汇总：学习 / 段数 / 打断 / 提醒 / 作业 / 玩耍 ---------- */
function statsOfDay(k) {
  // 正在进行的那段没结束，先不算进总账，单独一行显示
  const list = recordsOfDay(k).filter(function (r) { return !r.live; });
  const study = list.filter(function (r) { return r.key === 'study'; });

  let habits = 0;
  study.forEach(function (r) {
    if (!r.habits) return;
    Object.keys(r.habits).forEach(function (key) { habits += safeNum(r.habits[key], 0); });
  });

  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; });

  return {
    studySec: sumBy(list, 'study'),
    segs: study.length,
    interrupts: list.filter(function (r) { return r.key === TOILET_KEY && r.interrupt === true; }).length,
    habits: habits,
    hwDone: hw.filter(function (h) { return h.status === 'done'; }).length,
    hwAll: hw.length,
    playSec: sumBy(list, 'play')
  };
}

function todayStats() { return statsOfDay(todayKey()); }

function renderStats() {
  const box = document.getElementById('stats');
  if (!box) return;

  const s = statsOfDay(dayPick);
  const cells = [
    { label: T.statsStudy, value: s.studySec > 0 ? fmtDur(s.studySec) : T.statsNone },
    { label: T.statsSegs, value: s.segs > 0 ? tpl(T.statsSegUnit, { n: s.segs }) : T.statsNone },
    { label: T.statsPlay, value: s.playSec > 0 ? fmtDur(s.playSec) : T.statsNone },
    { label: T.statsBreak, value: s.interrupts > 0 ? tpl(T.statsTimes, { n: s.interrupts }) : T.statsNone, hot: s.interrupts > 0 },
    { label: T.statsHabit, value: s.habits > 0 ? tpl(T.statsTimes, { n: s.habits }) : T.statsNone, hot: s.habits > 0 },
    { label: T.statsHw, value: s.hwAll > 0 ? s.hwDone + '/' + s.hwAll : T.statsNone, good: s.hwAll > 0 && s.hwDone === s.hwAll }
  ];

  box.innerHTML = cells.map(function (c) {
    const cls = 'stat' + (c.hot ? ' hot' : '') + (c.good ? ' good' : '');
    return '<div class="' + cls + '">' +
      '<span class="stat-label">' + esc(c.label) + '</span>' +
      '<span class="stat-value">' + esc(c.value) + '</span>' +
    '</div>';
  }).join('');

  renderTimeline();
}

/* 时间轴上点了哪一类活动就只看哪一类；换一天自动复位 */
let tlFocusKey = '';
let tlFocusDay = '';

function tlFocusOf() {
  return tlFocusDay === dayPick ? tlFocusKey : '';
}

function setTlFocus(key) {
  const cur = tlFocusOf();
  tlFocusKey = cur === key ? '' : key;
  tlFocusDay = dayPick;
  renderStats();   // 里面会重画时间轴，高亮跟着变
  renderList();
}

function initTimeline() {
  const bar = document.getElementById('tlBar');
  const legend = document.getElementById('tlLegend');

  const pick = function (e) {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const k = el.dataset.act;
    if (k === 'study') return;   // 学习本来就一直显示，点了没意义
    setTlFocus(k);
  };

  if (bar) bar.addEventListener('click', pick);
  if (legend) legend.addEventListener('click', pick);
}

/* 时间轴：把当天的记录按时间铺在一条横杠上，色块 = 一段，图例 = 各活动 */
function renderTimeline() {
  const wrap = document.getElementById('tlWrap');
  const bar = document.getElementById('tlBar');
  const axis = document.getElementById('tlAxis');
  const legend = document.getElementById('tlLegend');
  if (!wrap || !bar || !axis || !legend) return;

  const list = recordsOfDay(dayPick);
  if (!list.length) { wrap.hidden = true; bar.innerHTML = ''; axis.innerHTML = ''; legend.innerHTML = ''; return; }
  wrap.hidden = false;

  // 轴范围：当天最早一段到最晚一段，整点向外取整，至少撑开 2 小时
  let a = list[0].start;
  let b = list[0].end || list[0].start;
  list.forEach(function (r) { if (r.start < a) a = r.start; if (r.end > b) b = r.end; });
  const h0 = new Date(a); h0.setMinutes(0, 0, 0);
  let t0 = h0.getTime();
  const h1 = new Date(b); h1.setMinutes(0, 0, 0);
  let t1 = h1.getTime() + 3600000;
  if (t1 - t0 < 7200000) { t1 = t0 + 7200000; }
  const span = t1 - t0;

  const pct = function (v) { return Math.max(0, Math.min(100, (v - t0) / span * 100)); };

  // 色块：按活动色，学习块用渐变紫粉，和日报一致；点一下只看这一类
  const focus = tlFocusOf();
  const segs = list.map(function (r) {
    const meta = ALL[r.key] || null;
    const color = meta ? meta.main : CFG.palette.fallback;
    const left = pct(r.start);
    const right = pct(r.end > r.start ? r.end : r.start + 1000);
    const w = Math.max(0.5, right - left);
    const label = (meta ? meta.label : r.key) + (r.name ? '·' + r.name : '');
    const tip = label + ' ' + fmtHM(r.start) + '–' + fmtHM(r.end) + ' ' + fmtDur(r.seconds);
    return '<span class="tl-seg" data-act="' + esc(r.key) + '"' + (focus === r.key ? ' data-on="1"' : '') +
      ' style="left:' + left.toFixed(2) + '%;width:' + w.toFixed(2) + '%;background:' + color + '" title="' + esc(tip) + '"></span>';
  });
  bar.innerHTML = segs.join('');

  // 刻度：跨度大就每 2 小时一格，小就每小时
  const stepH = span > 6 * 3600000 ? 2 : 1;
  const ticks = [];
  const d = new Date(t0);
  while (d.getTime() <= t1) {
    const hh = d.getHours();
    if (hh % stepH === 0) {
      const p = pct(d.getTime());
      if (p >= 0 && p <= 100) ticks.push('<span class="tl-tick" style="left:' + p.toFixed(2) + '%">' + (hh < 10 ? '0' + hh : hh) + '</span>');
    }
    d.setHours(d.getHours() + 1);
  }
  axis.innerHTML = ticks.join('');

  // 图例：当天出现过的活动，按时长从多到少取前 4 个；点一个就只看它
  const acc = {};
  list.forEach(function (r) {
    const meta = ALL[r.key] || null;
    const k = r.key;
    if (!acc[k]) acc[k] = { key: k, label: meta ? meta.label : k, color: meta ? meta.main : CFG.palette.fallback, sec: 0 };
    acc[k].sec += r.seconds;
  });
  legend.innerHTML = Object.keys(acc).map(function (k) { return acc[k]; })
    .sort(function (x, y) { return y.sec - x.sec; })
    .slice(0, 4)
    .map(function (x) {
      return '<button type="button" class="tl-lg" data-act="' + esc(x.key) + '"' +
        (focus === x.key ? ' data-on="1"' : '') + '>' +
        '<i style="background:' + x.color + '"></i>' + esc(x.label) + ' ' + esc(fmtDur(x.sec)) + '</button>';
    }).join('');
}

/* 把今天的记录按「活动 / 学习名称」合并成条目，再从长到短排 */
function groupToday() {
  const groups = {};
  let total = 0;

  todayRecords().forEach(function (r) {
    const isStudy = r.key === 'study' && !!r.name;
    const key = isStudy ? 'study:' + r.name : r.key;

    if (!groups[key]) {
      const meta = isStudy ? null : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback });
      groups[key] = {
        label: isStudy ? r.name : meta.label,
        color: isStudy ? CFG.palette.study[0] : meta.main,
        sec: 0,
        study: isStudy
      };
    }
    groups[key].sec += r.seconds;
    total += r.seconds;
  });

  const items = Object.keys(groups).map(function (k) { return groups[k]; })
    .sort(function (a, b) { return b.sec - a.sec; });

  // 不同的学习内容用不同的蓝色系，避免混成一片
  let si = 0;
  items.forEach(function (it) {
    if (it.study) { it.color = CFG.palette.study[si % CFG.palette.study.length]; si++; }
  });

  return { items: items, total: total };
}

/* ---------- 日报用的圆环：slices = [{sec, color}]，占比按秒算 ---------- */
function drawDonut(ctx, cx, cy, r, hole, slices) {
  const total = slices.reduce(function (s, x) { return s + x.sec; }, 0);

  if (total <= 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = CFG.palette.empty;
    ctx.fill();
  } else {
    let a0 = -Math.PI / 2;
    slices.forEach(function (s) {
      if (s.sec <= 0) return;
      const a1 = a0 + (s.sec / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.fill();
      a0 = a1;
    });
  }

  if (hole > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, hole, 0, Math.PI * 2);
    ctx.fillStyle = CFG.palette.white;
    ctx.fill();
  }

  return total;
}

/* 当天第一条几点开始、到几点收工：记了睡觉就用睡觉那一刻，否则用最后一条的结束 */
function daySpan(k) {
  const list = recordsOfDay(k);
  if (!list.length) return null;

  let start = Infinity;
  let end = -Infinity;
  let sleep = 0;

  list.forEach(function (r) {
    start = Math.min(start, r.start);
    end = Math.max(end, r.end);
    if (r.key === 'sleep') sleep = sleep ? Math.min(sleep, r.start) : r.start;
  });

  return { start: start, end: sleep || end };
}

function buildReport() {
  const grouped = groupToday();
  const items = grouped.items;
  const total = grouped.total;

  if (!items.length) {
    items.push({ label: T.reportEmpty, color: CFG.palette.empty, sec: 0 });
  }

  const P = R.pie;
  const D = P.donut;
  const L = P.legend;
  const cols = Math.max(1, safeNum(L.cols, 2));
  const keep = Math.max(2, safeNum(L.maxRows, 6));

  const studyItems = items.filter(function (it) { return it.study && it.sec > 0; });
  const studySec = studyItems.reduce(function (s, it) { return s + it.sec; }, 0);
  const others = items.filter(function (it) { return !it.study && it.sec > 0; });

  // 一张饼放不下太多块，尾巴并成「其他 N 项」
  const cap = function (list, n) {
    if (list.length <= n) return list.slice();
    const rest = list.slice(n - 1);
    return list.slice(0, n - 1).concat([{
      label: tpl(T.reportMore, { n: rest.length }),
      color: CFG.palette.empty,
      sec: rest.reduce(function (s, it) { return s + it.sec; }, 0)
    }]);
  };

  // 左饼：学习算一整块，其他活动一项一项列出来；右饼：学习拆到每个任务
  const listA = [{ label: T.reportLearn, color: CFG.palette.study[0], sec: studySec }]
    .concat(cap(others, keep - 1));
  const listB = cap(studyItems, keep);

  const W = R.width;
  const gap = safeNum(P.gap, 28);
  const inner = W - R.padX * 2;
  const cardW = (inner - gap) / 2;

  const pieBlock = safeNum(D.top, 30) + D.r * 2;
  const rowsA = Math.ceil(listA.length / cols);
  const rowsB = Math.max(1, Math.ceil(listB.length / cols));

  // 最上面一条：今天的考试 + 奖励与惩罚（两栏并排），饼图整体往下让位
  const NR = R.notes;
  const k = todayKey();
  const examNotes = state.notes.filter(function (n) {
    return n.type === 'exam' && dayKey(n.at) === k;
  }).sort(function (a, b) { return a.at - b.at; });
  const rewardNotes = state.notes.filter(function (n) {
    return n.type === 'reward' && dayKey(n.at) === k;
  }).sort(function (a, b) { return a.at - b.at; });

  const noteRows = Math.min(
    safeNum(NR.maxRows, 3),
    Math.max(1, examNotes.length, rewardNotes.length)
  );
  const noteCard = {
    top: R.cardTop,
    h: safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26) + safeNum(NR.titleGap, 22)
      + noteRows * safeNum(NR.rowH, 46) + safeNum(NR.padBottom, 32)
  };

  const pieCard = {
    top: noteCard.top + noteCard.h + gap,
    h: pieBlock + safeNum(L.top, 22) + Math.max(rowsA, rowsB) * L.rowH + safeNum(P.cardPadBottom, 24)
  };

  // 明细：学习当一个整体块参与排序，块里再列出各项任务
  const SROW = R.subRow;
  const blocks = [];
  if (studySec > 0) {
    const rows = [{ kind: 'main', label: T.reportLearn, color: CFG.palette.study[0], sec: studySec }];
    studyItems.forEach(function (it) {
      rows.push({ kind: 'sub', label: it.label, color: it.color, sec: it.sec });
    });
    blocks.push({ sec: studySec, rows: rows });
  }
  others.forEach(function (it) {
    blocks.push({ sec: it.sec, rows: [{ kind: 'main', label: it.label, color: it.color, sec: it.sec }] });
  });
  blocks.sort(function (a, b) { return b.sec - a.sec; });

  let detailH = 0;
  const detailRows = [];
  if (!blocks.length) {
    detailRows.push({ kind: 'main', label: T.reportEmpty, color: CFG.palette.empty, sec: 0 });
    detailH += R.rowH;
  }
  blocks.forEach(function (b, bi) {
    b.rows.forEach(function (row) {
      detailRows.push(row);
      detailH += row.kind === 'sub' ? safeNum(SROW.h, 62) : R.rowH;
    });
    // 块之间空一点，学习那一组和下面的活动不会糊在一起
    if (bi < blocks.length - 1) {
      const bh = safeNum(P.blockGap, 26);
      detailRows.push({ kind: 'gap', h: bh });
      detailH += bh;
    }
  });

  // 第三块：明细
  const cardC = {
    top: pieCard.top + pieCard.h + gap,
    h: safeNum(P.detailTop, 24) + R.row.top + detailH + safeNum(P.detailBottom, 24)
  };

  const H = cardC.top + cardC.h + R.footerSpace;

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  // 背景：品牌渐变
  const bg = ctx.createLinearGradient(0, 0, W * R.gradientFromX, H);
  CFG.palette.gradient.forEach(function (color, i) {
    bg.addColorStop(CFG.palette.gradientStops[i], color);
  });
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = CFG.palette.white;
  ctx.font = '800 ' + R.logo.size + 'px ' + R.font;
  ctx.fillText(CFG.brand.name, R.logo.x, R.logo.y);

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.brand + ')';
  ctx.font = '600 ' + R.brand.size + 'px ' + R.font;
  ctx.fillText(T.reportTitle, R.brand.x, R.brand.y);

  const now = new Date();
  const dateLine = tpl(T.reportDateLine, {
    y: now.getFullYear(),
    m: now.getMonth() + 1,
    d: now.getDate(),
    week: CFG.locale.weekShort[now.getDay()]
  });
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.date + ')';
  ctx.font = '400 ' + R.date.size + 'px ' + R.font;
  ctx.fillText(dateLine, R.padX, R.date.y);

  // 顶部：今天第一条几点开始、到几点收工（记了睡觉就写睡觉那一刻），不再写「今日累计」
  const sp = daySpan(todayKey());
  const spanStr = sp ? fmtHM(sp.start) + ' – ' + fmtHM(sp.end) : T.dash;

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.today + ')';
  ctx.font = '400 ' + R.today.size + 'px ' + R.font;
  ctx.fillText(T.reportSpanLabel, R.padX, R.today.y);

  ctx.fillStyle = CFG.palette.white;
  ctx.font = '800 ' + R.total.size + 'px ' + R.font;
  ctx.fillText(spanStr, R.padX, R.total.y);

  // 一行小字：今天几段、几次打断、几次提醒、作业完成情况
  const st = todayStats();
  const brief = tpl(T.reportBrief, {
    segs: st.segs,
    brk: st.interrupts,
    habit: st.habits,
    hw: st.hwAll > 0 ? st.hwDone + '/' + st.hwAll : T.statsNone
  });
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.date + ')';
  ctx.font = '400 ' + R.brief.size + 'px ' + R.font;
  ctx.fillText(fitText(ctx, brief, W - R.padX * 2), R.padX, R.brief.y);

  // 白卡片
  const drawCard = function (x, top, w, h) {
    ctx.save();
    ctx.shadowColor = R.shadow.color;
    ctx.shadowBlur = R.shadow.blur;
    ctx.shadowOffsetY = R.shadow.offsetY;
    ctx.fillStyle = CFG.palette.white;
    roundRect(ctx, x, top, w, h, R.cardRadius);
    ctx.fill();
    ctx.restore();
  };

  // 左边一张饼：上面圆环，下面两列图例（色点 + 名字 + 时长）
  const drawPieCard = function (x, list, emptyText) {
    drawCard(x, pieCard.top, cardW, pieCard.h);

    const cx = x + cardW / 2;
    const cy = pieCard.top + safeNum(D.top, 30) + D.r;

    if (!list.length) {
      ctx.beginPath();
      ctx.arc(cx, cy, D.r, 0, Math.PI * 2);
      ctx.fillStyle = CFG.palette.empty;
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '600 ' + safeNum(P.center.sub, 22) + 'px ' + R.font;
      ctx.fillText(emptyText, cx, cy + 8);
      ctx.textAlign = 'left';
      return;
    }

    drawDonut(ctx, cx, cy, D.r, D.hole, list.map(function (it) {
      return { sec: it.sec, color: it.color };
    }));

    const rows = Math.ceil(list.length / cols);
    const colGap = safeNum(L.colGap, 26);
    const colW = (cardW - safeNum(L.padX, 26) * 2 - colGap * (cols - 1)) / cols;

    list.forEach(function (it, i) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const lx = x + safeNum(L.padX, 26) + c * (colW + colGap);
      const ly = pieCard.top + pieBlock + safeNum(L.top, 22) + r * L.rowH;

      ctx.beginPath();
      ctx.arc(lx + L.dotR, ly - L.dotR - 1, L.dotR, 0, Math.PI * 2);
      ctx.fillStyle = it.color;
      ctx.fill();

      ctx.fillStyle = CFG.palette.ink;
      ctx.font = '600 ' + L.size + 'px ' + R.font;
      ctx.fillText(fitText(ctx, it.label, colW - L.dotR * 2 - L.dotGap - safeNum(L.valW, 74)),
        lx + L.dotR * 2 + L.dotGap, ly);

      ctx.textAlign = 'right';
      ctx.font = '700 ' + L.valSize + 'px ' + R.font;
      ctx.fillText(it.sec > 0 ? fmtDur(it.sec) : T.dash, lx + colW - 4, ly);
      ctx.textAlign = 'left';
    });
  };

  // 最上面一条：左边今天的考试，右边今天的奖励与惩罚
  const drawNoteCard = function () {
    drawCard(R.padX, noteCard.top, inner, noteCard.h);

    const padX = safeNum(NR.padX, 44);
    const colGapN = safeNum(NR.colGap, 56);
    const colW = (inner - padX * 2 - colGapN) / 2;
    const titleY = noteCard.top + safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26);
    const listTop = noteCard.top + safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26) + safeNum(NR.titleGap, 22);
    const rowH = safeNum(NR.rowH, 46);
    const maxRows = safeNum(NR.maxRows, 3);

    const colsData = [{
      x: R.padX + padX,
      title: T.reportNotesExam,
      empty: T.reportNotesExamNone,
      rows: examNotes.map(function (n) {
        const sc = scoreText(n.extra);
        return { text: (n.name || T.dash) + (sc ? ' · ' + sc : ''), color: CFG.palette.study[0] };
      })
    }, {
      x: R.padX + padX + colW + colGapN,
      title: T.reportNotesReward,
      empty: T.reportNotesRewardNone,
      rows: rewardNotes.map(function (n) {
        const good = n.kind !== 'bad';
        return {
          text: (good ? '✓ ' : '✗ ') + (n.name || T.dash),
          color: good ? CFG.palette.study[3] : CFG.palette.study[1]
        };
      })
    }];

    colsData.forEach(function (col) {
      ctx.fillStyle = 'rgba(43,35,80,0.55)';
      ctx.font = '700 ' + safeNum(NR.titleSize, 26) + 'px ' + R.font;
      ctx.fillText(col.title, col.x, titleY);

      const list = col.rows.slice(0, maxRows);
      const rest = col.rows.length - list.length;

      if (!list.length) {
        ctx.fillStyle = 'rgba(43,35,80,0.42)';
        ctx.font = '400 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(col.empty, col.x, listTop + rowH * 0.5);
        return;
      }

      list.forEach(function (row, i) {
        const y = listTop + i * rowH + 24;

        ctx.beginPath();
        ctx.arc(col.x + safeNum(NR.dotR, 7), y - safeNum(NR.dotR, 7) - 2, safeNum(NR.dotR, 7), 0, Math.PI * 2);
        ctx.fillStyle = row.color;
        ctx.fill();

        ctx.fillStyle = CFG.palette.ink;
        ctx.font = '600 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(fitText(ctx, row.text, colW - 30), col.x + 26, y);
      });

      if (rest > 0) {
        ctx.fillStyle = 'rgba(43,35,80,0.42)';
        ctx.font = '400 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(tpl(T.reportNotesMore, { n: rest }), col.x + 26, listTop + list.length * rowH + 24);
      }
    });
  };

  drawNoteCard();

  // 第一排：左「学习 + 各项活动」，右「学习内容」
  drawPieCard(R.padX, listA, T.reportEmpty);
  drawPieCard(R.padX + cardW + gap, listB, T.reportNoStudy);

  // 第三块：明细
  drawCard(R.padX, cardC.top, inner, cardC.h);

  const baseX = R.padX + R.detail.inset;
  const barX = baseX + R.bar.x;
  const barMaxW = inner - R.bar.x - R.bar.rightReserve;
  const maxSec = Math.max.apply(null, blocks.map(function (b) { return b.sec; }).concat([1]));

  let rowY = cardC.top + safeNum(P.detailTop, 24) + R.row.top;

  detailRows.forEach(function (it) {
    const y = rowY;
    const isSub = it.kind === 'sub';

    if (it.kind === 'gap') {
      rowY += safeNum(it.h, 26);
      return;
    }

    if (isSub) {
      // 学习下面拆出来的那几项：缩进、字小一号、细条，一眼看出是子项
      const sx = baseX + safeNum(SROW.inset, 30);

      ctx.beginPath();
      ctx.arc(sx, y + R.dot.dy, safeNum(SROW.dot, 6), 0, Math.PI * 2);
      ctx.fillStyle = it.color;
      ctx.fill();

      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '600 ' + safeNum(SROW.size, 26) + 'px ' + R.font;
      ctx.fillText(fitText(ctx, it.label, R.label.maxW), sx + safeNum(SROW.inset, 30), y);

      ctx.fillStyle = CFG.palette.track;
      roundRect(ctx, barX, y + safeNum(SROW.barTop, -18), barMaxW, safeNum(SROW.barH, 8), 4);
      ctx.fill();

      ctx.fillStyle = it.color;
      roundRect(ctx, barX, y + safeNum(SROW.barTop, -18),
        Math.max(R.bar.minW, barMaxW * (it.sec / maxSec)), safeNum(SROW.barH, 8), 4);
      ctx.fill();

      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '700 ' + safeNum(SROW.valSize, 26) + 'px ' + R.font;
      ctx.textAlign = 'right';
      ctx.fillText(fmtDur(it.sec), W - R.padX - R.value.rightPad, y);
      ctx.textAlign = 'left';

      rowY += safeNum(SROW.h, 62);
      return;
    }

    ctx.beginPath();
    ctx.arc(baseX + R.dot.dx, y + R.dot.dy, R.dot.r, 0, Math.PI * 2);
    ctx.fillStyle = it.color;
    ctx.fill();

    ctx.fillStyle = CFG.palette.ink;
    ctx.font = '600 ' + R.label.size + 'px ' + R.font;
    ctx.fillText(fitText(ctx, it.label, R.label.maxW), baseX + R.label.x, y);

    ctx.fillStyle = CFG.palette.track;
    roundRect(ctx, barX, y + R.bar.top, barMaxW, R.bar.h, R.bar.r);
    ctx.fill();

    if (it.sec > 0) {
      ctx.fillStyle = it.color;
      roundRect(ctx, barX, y + R.bar.top, Math.max(R.bar.minW, barMaxW * (it.sec / maxSec)), R.bar.h, R.bar.r);
      ctx.fill();
    }

    ctx.fillStyle = CFG.palette.ink;
    ctx.font = '700 ' + R.value.size + 'px ' + R.font;
    ctx.textAlign = 'right';
    ctx.fillText(it.sec > 0 ? fmtDur(it.sec) : T.dash, W - R.padX - R.value.rightPad, y);
    ctx.textAlign = 'left';

    rowY += R.rowH;
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.slogan + ')';
  ctx.font = '400 ' + R.slogan.size + 'px ' + R.font;
  ctx.fillText(T.reportSlogan, W / 2, H - R.slogan.bottom);

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.footer + ')';
  ctx.font = '400 ' + R.footer.size + 'px ' + R.font;
  ctx.fillText(tpl(T.reportFooter, { time: fmtHM(Date.now()) }), W / 2, H - R.footer.bottom);
  ctx.textAlign = 'left';

  return cv;
}

function openReport() {
  const cv = buildReport();
  if (!cv) {
    toast(T.reportNoCanvas);
    return;
  }
  reportCanvas = cv;
  document.getElementById('reportImg').src = cv.toDataURL(R.mime);
  document.getElementById('report').classList.add('open');
  mailOnReport();
}

function closeReport() {
  document.getElementById('report').classList.remove('open');
}

/* 统一出口：能弹系统分享面板就走面板（里面就有隔空投送 / 微信 / 邮件 / 存到文件），
 * 弹不出来就老老实实下载到本地。手机上要 https 才有分享面板，本机 127.0.0.1 也算。
 */
function canShareFiles() {
  return !!(navigator.canShare && typeof navigator.share === 'function');
}

async function shareBlob(blob, name, title) {
  if (!canShareFiles()) return false;
  let file = null;
  try {
    file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  } catch (e) { return false; }
  if (!navigator.canShare({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file], title: title || name });
    return true;
  } catch (e) {
    return !!(e && e.name === 'AbortError');   // 自己按了取消，也算走通了
  }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function saveReport() {
  if (!reportCanvas) return;
  downloadBlob(dataUrlToBlob(reportCanvas.toDataURL(R.mime)), T.reportPrefix + todayKey() + T.imageExt);
}

function dataUrlToBlob(url) {
  const parts = String(url).split(',');
  const head = parts[0] || '';
  const bin = atob(parts[1] || '');
  const mime = (head.match(/:(.*?);/) || [])[1] || R.mime;
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: mime });
}

async function shareReport() {
  if (!reportCanvas) return;
  try {
    const blob = dataUrlToBlob(reportCanvas.toDataURL(R.mime));
    if (await shareBlob(blob, T.reportFile, T.reportShareTitle)) return;
  } catch (e) { /* 走下载 */ }
  saveReport();
}

/* ===================== 导出全部数据（JSON，换设备 / 存档用） ===================== */
/* 打包内容：主数据 + 本地偏好（主题 tab、功能折叠、开机提示）+ 天气缓存 */
function collectAllData() {
  const store = {};
  Object.keys(CFG.storage).forEach(function (k) {
    const name = CFG.storage[k];
    let v = null;
    try { v = localStorage.getItem(name); } catch (e) { v = null; }
    if (v != null) store[name] = v;
  });

  return {
    app: CFG.brand.full,
    kind: 'wengu-all',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      records: state.records.length,
      notes: state.notes.length,
      homework: state.homework.length,
      mistakes: state.mistakes.length
    },
    state: state,
    storage: store
  };
}

/* ===================== 邮箱备份：EmailJS，每天自动发一份 ===================== */
const MAIL_KEY = CFG.storage.mail;
const MAIL_SDK = 'https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js';
let mailSdk = null;
let mailBusy = false;
let catchUpDay = '';

function readMail() {
  try {
    const raw = localStorage.getItem(MAIL_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : null;
  } catch (e) { return null; }
}

function writeMail(o) {
  try { localStorage.setItem(MAIL_KEY, JSON.stringify(o)); return true; }
  catch (e) { return false; }
}

function mailConf() {
  const m = readMail() || {};
  return {
    to: safeStr(m.to, ''),
    serviceId: safeStr(m.serviceId, ''),
    templateId: safeStr(m.templateId, ''),
    key: safeStr(m.key, ''),
    hour: Math.min(23, Math.max(0, safeNum(m.hour, 20))),
    lastDay: safeStr(m.lastDay, '')
  };
}

function mailReady(c) { return !!(c.to && c.serviceId && c.templateId && c.key); }

/* 邮件正文的摘要：只用当天真实记录拼出来，读一遍就知道这天怎么样 */
function mailDigest(k) {
  const st = statsOfDay(k);
  const lines = [];

  const recs = recordsOfDay(k).filter(function (r) { return r.key === 'study'; });
  const tags = {};
  recs.forEach(function (r) {
    const name = r.name || T.studyUntagged;
    tags[name] = (tags[name] || 0) + r.seconds;
  });
  const tagText = Object.keys(tags).map(function (n) { return n + ' ' + fmtDur(tags[n]); });

  if (st.studySec > 0) {
    lines.push(tpl(T.mailSumStudy, {
      dur: fmtDur(st.studySec),
      n: st.segs,
      tags: tagText.length ? '：' + tagText.join('、') : ''
    }));
  }
  if (st.playSec > 0) lines.push(tpl(T.mailSumPlay, { dur: fmtDur(st.playSec) }));
  if (st.interrupts > 0) lines.push(tpl(T.mailSumBreak, { n: st.interrupts }));
  if (st.habits > 0) lines.push(tpl(T.mailSumHabit, { n: st.habits }));

  const school = schoolOfDay(k);
  if (school.length) {
    lines.push(tpl(T.mailSumSchool, {
      text: school.map(function (s) {
        return slotLabel(s.slot) + ' ' + [s.subject, s.what].filter(Boolean).join('·');
      }).join('；')
    }));
  }

  if (st.hwAll > 0) lines.push(tpl(T.mailSumHw, { done: st.hwDone, all: st.hwAll }));

  const exams = state.notes.filter(function (n) { return n.type === 'exam' && dayKey(n.at) === k; });
  if (exams.length) {
    lines.push(tpl(T.mailSumExam, {
      text: exams.map(function (n) {
        return n.name + (n.extra ? ' ' + scoreText(n.extra) : '');
      }).join('、')
    }));
  }

  const papers = state.notes.filter(function (n) { return n.type === 'paper' && dayKey(n.at) === k; });
  if (papers.length) {
    const fixed = papers.filter(function (n) { return n.fixed === true; }).length;
    lines.push(tpl(T.mailSumPaper, { done: fixed, all: papers.length }));
  }

  if (!lines.length) lines.push(T.mailNoData);
  return lines.join('\n') + '\n\n' + T.mailFoot;
}

function loadMailSdk() {
  if (window.emailjs) return Promise.resolve(window.emailjs);
  if (mailSdk) return mailSdk;

  mailSdk = new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = MAIL_SDK;
    s.onload = function () {
      if (window.emailjs) resolve(window.emailjs);
      else { mailSdk = null; reject(new Error('sdk')); }
    };
    s.onerror = function () { mailSdk = null; reject(new Error('sdk')); };
    document.head.appendChild(s);
  });
  return mailSdk;
}

/* manual=true 是点「现在发一份」，成功失败都提示；自动发只记状态不打搅 */
function sendMail(manual, dayArg) {
  const c = mailConf();
  if (!mailReady(c)) { if (manual) toast(T.mailNeedConf); return; }
  if (mailBusy) return;
  mailBusy = true;

  const k = dayArg || todayKey();
  const payload = {
    to_email: c.to,
    subject: tpl(T.mailSubject, { date: k }),
    summary: mailDigest(k),
    backup: JSON.stringify(collectAllData())
  };

  if (manual) toast(T.mailSending);

  loadMailSdk().then(function (sdk) {
    sdk.init({ publicKey: c.key });
    return sdk.send(c.serviceId, c.templateId, payload);
  }).then(function () {
    mailBusy = false;
    const now = readMail() || {};
    now.lastDay = k;
    now.lastAt = Date.now();
    writeMail(now);
    toast(tpl(T.mailSent, { to: c.to }));
    fillMailState();
  }).catch(function (err) {
    mailBusy = false;
    const msg = String((err && (err.text || err.message)) || 'error').slice(0, 60);
    toast(tpl(T.mailFailed, { msg: msg }));
  });
}

/* 点「生成日报」就把当天这份发出去 */
function mailOnReport() {
  sendMail(false, todayKey());
}

/* 第二天打开时：昨天整晚都没生成日报，就把昨天那份补发，并问一句要不要看 */
function mailCatchUp() {
  if (isKid()) return;
  const c = mailConf();
  const yKey = dayKey(Date.now() - 86400000);
  if (!c.lastDay) return;                 // 从没发过，第一次不打扰
  if (c.lastDay === yKey) return;         // 昨天发过了
  if (c.lastDay === todayKey()) return;    // 今天已经发过
  if (!dayHasData(yKey)) return;          // 昨天本来就没数据
  if (mailReady(c)) sendMail(false, yKey);
  showCatchUp(yKey);
}

function dayHasData(k) {
  if (state.records.some(function (r) { return dayKey(r.start) === k; })) return true;
  if (state.school.some(function (s) { return dayKey(s.at) === k; })) return true;
  if (state.notes.some(function (n) { return dayKey(n.at) === k; })) return true;
  return false;
}

function showCatchUp(k) {
  catchUpDay = k;
  const box = document.getElementById('catchUp');
  if (!box) return;
  document.getElementById('catchUpText').textContent = tpl(T.catchUpTip, { date: k });
  box.classList.add('open');
}

function hideCatchUp() {
  const box = document.getElementById('catchUp');
  if (box) box.classList.remove('open');
}

/* 点「看昨天」：记录页切到昨天那天 */
function goCatchUpDay() {
  if (!catchUpDay) return;
  dayPick = catchUpDay;
  const inp = document.getElementById('dayInput');
  if (inp) inp.value = catchUpDay;
  setTab('records');
  renderDayView();
  hideCatchUp();
}

function fillMailState() {
  const box = document.getElementById('mailState');
  if (!box) return;
  const c = mailConf();
  box.textContent = c.lastDay ? tpl(T.mailLast, { date: c.lastDay }) : T.mailNever;
}

function openMailDialog() {
  if (isKid()) { toast(T.modeLocked); return; }
  const c = mailConf();
  document.getElementById('mailTo').value = c.to;
  document.getElementById('mailService').value = c.serviceId;
  document.getElementById('mailTemplate').value = c.templateId;
  document.getElementById('mailKey').value = c.key;
  fillMailState();
  document.getElementById('mailDialog').classList.add('open');
}

function closeMailDialog() {
  document.getElementById('mailDialog').classList.remove('open');
}

function saveMailConf() {
  const old = readMail() || {};

  writeMail({
    to: document.getElementById('mailTo').value.trim(),
    serviceId: document.getElementById('mailService').value.trim(),
    templateId: document.getElementById('mailTemplate').value.trim(),
    key: document.getElementById('mailKey').value.trim(),
    hour: Math.min(23, Math.max(0, safeNum(old.hour, 20))),
    lastDay: safeStr(old.lastDay, ''),
    lastAt: safeNum(old.lastAt, 0)
  });
  closeMailDialog();
  toast(T.noteSaved);
}

function initMail() {
  const btn = document.getElementById('mailBtn');
  if (btn) btn.addEventListener('click', openMailDialog);

  const goBtn = document.getElementById('catchUpGo');
  if (goBtn) goBtn.addEventListener('click', goCatchUpDay);
  const xBtn = document.getElementById('catchUpClose');
  if (xBtn) xBtn.addEventListener('click', hideCatchUp);

  const dlg = document.getElementById('mailDialog');
  if (!dlg) return;
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeMailDialog(); });

  document.getElementById('mailCancel').addEventListener('click', closeMailDialog);
  document.getElementById('mailSave').addEventListener('click', saveMailConf);
  document.getElementById('mailTest').addEventListener('click', function () {
    saveMailConf();
    sendMail(true);
  });

  setTimeout(mailCatchUp, 4000);
}

function exportAllData(wantShare) {
  const blob = new Blob([JSON.stringify(collectAllData(), null, 2)], { type: T.backupMime });
  const name = T.backupPrefix + 'all-' + todayKey() + T.jsonExt;

  if (wantShare) {
    shareBlob(blob, name, T.exportTitle).then(function (ok) {
      if (!ok) { downloadBlob(blob, name); toast(T.shareNoPanel); }
    });
  } else {
    downloadBlob(blob, name);
  }

  toast(tpl(T.exportAllOk, { n: state.records.length }));
}

/* ===================== 导出：先勾范围，再导出一个文件 ===================== */
/* 基础设置只带偏好项，家长密码和天气缓存一概不出去 */
const EXPORT_CFG_KEYS = ['tab', 'funOpen', 'parts', 'splash'];

function exportScopeOf() {
  return {
    all: !!document.getElementById('expAll').checked,
    hw: !!document.getElementById('expHw').checked,
    study: !!document.getElementById('expStudy').checked,
    cfg: !!document.getElementById('expCfg').checked
  };
}

function exportScopeCount() {
  const s = exportScopeOf();
  if (s.all) return 1;
  return (s.hw ? 1 : 0) + (s.study ? 1 : 0) + (s.cfg ? 1 : 0);
}

/* 勾了「全部」就把前三项压灰，避免以为能只要一半 */
function syncExportGo() {
  const s = exportScopeOf();
  const go = document.getElementById('exportGo');
  if (go) go.disabled = exportScopeCount() === 0;

  ['expHw', 'expStudy', 'expCfg'].forEach(function (id) {
    const box = document.getElementById(id);
    box.disabled = s.all;
    box.closest('.pick').classList.toggle('off', s.all);
  });
}

function openExportDialog() {
  const k = todayKey();
  const hwN = state.homework.filter(function (h) { return dayKey(h.at) === k; }).length;
  const recN = state.records.filter(function (r) { return dayKey(r.start) === k; }).length;

  document.getElementById('expHwN').textContent = tpl(T.exportHwN, { n: hwN });
  document.getElementById('expStudyN').textContent = tpl(T.exportStudyN, { n: recN });
  document.getElementById('expAll').checked = false;
  document.getElementById('expHw').checked = true;
  document.getElementById('expStudy').checked = true;
  document.getElementById('expCfg').checked = false;

  document.getElementById('exportDialog').classList.add('open');
  syncExportGo();
}

function closeExportDialog() {
  const dlg = document.getElementById('exportDialog');
  if (dlg) dlg.classList.remove('open');
}

/* 按勾选只取今天的那部分：作业 / 学习内容 / 偏好设置 */
function collectScopedData(scope) {
  const k = todayKey();
  const st = {};
  const parts = [];

  if (scope.hw) {
    st.homework = state.homework.filter(function (h) { return dayKey(h.at) === k; });
    parts.push('homework');
  }

  if (scope.study) {
    st.records = state.records.filter(function (r) { return dayKey(r.start) === k; });
    st.notes = state.notes.filter(function (n) { return dayKey(n.at) === k; });
    st.mistakes = state.mistakes.filter(function (m) { return dayKey(m.at) === k; });
    st.school = state.school.filter(function (s) { return dayKey(s.at) === k; });
    parts.push('study');
  }

  const out = {
    app: CFG.brand.full,
    kind: 'wengu-part',
    version: 1,
    exportedAt: new Date().toISOString(),
    day: k,
    scope: parts,
    state: st
  };

  if (scope.cfg) {
    const store = {};
    EXPORT_CFG_KEYS.forEach(function (key) {
      const name = CFG.storage[key];
      let v = null;
      try { v = localStorage.getItem(name); } catch (e) { v = null; }
      if (v != null) store[name] = v;
    });
    try {
      const fun = localStorage.getItem(FUN_SHOW_KEY);
      if (fun != null) store[FUN_SHOW_KEY] = fun;
    } catch (e) { /* 读不出来就算了 */ }

    out.storage = store;
    out.calendar = state.calendar || {};
    parts.push('settings');
  }

  return out;
}

function runExport(wantShare) {
  const scope = exportScopeOf();
  if (exportScopeCount() === 0) { toast(T.exportEmpty); return; }

  if (scope.all) {
    exportAllData(wantShare);
    closeExportDialog();
    return;
  }

  const data = collectScopedData(scope);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: T.backupMime });
  const name = T.backupPrefix + data.scope.join('-') + '-' + todayKey() + T.jsonExt;

  if (wantShare) {
    shareBlob(blob, name, T.exportTitle).then(function (ok) {
      if (!ok) { downloadBlob(blob, name); toast(T.shareNoPanel); }
    });
  } else {
    downloadBlob(blob, name);
  }

  closeExportDialog();
  toast(tpl(T.exportPartOk, { n: data.scope.length }));
}

function initExport() {
  const btn = document.getElementById('exportBtn');
  const dlg = document.getElementById('exportDialog');
  if (!btn || !dlg) return;

  btn.addEventListener('click', openExportDialog);
  document.getElementById('exportCancel').addEventListener('click', closeExportDialog);
  document.getElementById('exportGo').addEventListener('click', function () { runExport(false); });

  // 能弹系统分享面板的（手机 / iPad / Mac 的 https 页面）才给「发送」这个出口
  const shareBtn = document.getElementById('exportShare');
  if (shareBtn && canShareFiles()) {
    shareBtn.style.display = '';
    shareBtn.addEventListener('click', function () { runExport(true); });
  }

  ['expHw', 'expStudy', 'expCfg', 'expAll'].forEach(function (id) {
    document.getElementById(id).addEventListener('change', syncExportGo);
  });

  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeExportDialog(); });
}

/* ===================== 导入备份（把另一台设备的 JSON 灌回来） ===================== */
/* 同 id 的留新的那条，其余追加；导两次不会翻倍 */
function mergeById(oldList, newList, stampKey) {
  const out = (oldList || []).slice();
  (newList || []).forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const idx = out.findIndex(function (o) { return o && o.id === item.id; });
    if (idx < 0) { out.push(item); return; }
    const a = safeNum(out[idx][stampKey || 'updated'], 0);
    const b = safeNum(item[stampKey || 'updated'], 0);
    if (b >= a) out[idx] = item;
  });
  return out;
}

/* ---------- 差异引擎：比完再决定并哪几块 ---------- */
function stableStr(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(stableStr).join(',') + ']';
  return '{' + Object.keys(v).sort().map(function (k) {
    return JSON.stringify(k) + ':' + stableStr(v[k]);
  }).join(',') + '}';
}

function itemKey(o, i) {
  if (o && o.id != null) return 'id:' + o.id;
  if (o && o.start != null) return 'st:' + o.start + '|' + (o.name || '');
  if (o && o.at != null) return 'at:' + o.at + '|' + (o.name || o.text || '');
  return 'ix:' + i;
}

function diffList(cur, inc, stamp) {
  const map = {};
  (cur || []).forEach(function (o, i) { if (o && typeof o === 'object') map[itemKey(o, i)] = o; });

  const res = { add: [], upd: [], same: 0 };
  (inc || []).forEach(function (o, i) {
    if (!o || typeof o !== 'object') return;
    const k = itemKey(o, i);
    const old = map[k];
    if (!old) { res.add.push(o); return; }
    if (stableStr(old) === stableStr(o)) { res.same++; return; }
    const a = safeNum(old[stamp], 0);
    const b = safeNum(o[stamp], 0);
    res.upd.push({ key: k, old: old, inc: o, win: b >= a ? 'inc' : 'cur' });
  });
  return res;
}

function diffMap(cur, inc) {
  const res = { add: [], upd: [], same: 0 };
  Object.keys(inc || {}).forEach(function (k) {
    const o = inc[k];
    const old = (cur || {})[k];
    if (old === undefined) { res.add.push([k, o]); return; }
    if (stableStr(old) === stableStr(o)) { res.same++; return; }
    const a = safeNum(old && old.lastAt, 0);
    const b = safeNum(o && o.lastAt, 0);
    res.upd.push({ key: k, old: old, inc: o, win: b >= a ? 'inc' : 'cur' });
  });
  return res;
}

function diffSettings(storage) {
  const res = { add: [], upd: [], same: 0 };
  Object.keys(storage || {}).forEach(function (k) {
    const v = storage[k];
    if (typeof v !== 'string') return;
    let cur = null;
    try { cur = localStorage.getItem(k); } catch (e) { cur = null; }
    if (cur === null) res.add.push([k, v]);
    else if (cur === v) res.same++;
    else res.upd.push({ key: k, old: cur, inc: v, win: 'inc' });
  });
  return res;
}

function itemsToMap(list) {
  const m = {};
  (list || []).forEach(function (o) { if (o && o.name) m[o.name] = o; });
  return m;
}

function importBlockDefs() {
  return [
    { key: 'homework', kind: 'list', stamp: 'at' },
    { key: 'records', kind: 'list', stamp: 'end' },
    { key: 'notes', kind: 'list', stamp: 'at' },
    { key: 'mistakes', kind: 'list', stamp: 'at' },
    { key: 'school', kind: 'list', stamp: 'at' },
    { key: 'knowledge', kind: 'map' },
    { key: 'calendar', kind: 'map' },
    { key: 'items', kind: 'items' },
    { key: 'settings', kind: 'settings' }
  ];
}

const IMPORT_LABEL = {
  homework: 'impHw', records: 'impRec', notes: 'impNote', mistakes: 'impMis',
  school: 'impSchool', knowledge: 'impKp', calendar: 'impCal', items: 'impItem', settings: 'impCfg'
};

function importBlockName(key) {
  return T[IMPORT_LABEL[key]] || key;
}

function itemLabel(key, o) {
  if (!o || typeof o !== 'object') return String(o == null ? '' : o);
  if (Array.isArray(o)) return String(o[0]);

  const s = o.name || o.text || o.subject || o.slot || '';
  const when = o.start ? ' ' + fmtHM(o.start) : '';
  const len = (typeof o.seconds === 'number' && o.seconds) ? ' ' + fmtDur(o.seconds) : '';
  const fallback = key === 'records' ? '一段学习' : '一条记录';
  return (s || fallback) + when + len;
}

/* 一条记录的关键字段，左右两栏各显示一份，不一样的字段标出来 */
function itemSummary(key, o) {
  const out = [];
  if (!o || typeof o !== 'object') return out;

  if (key === 'records') {
    if (typeof o.seconds === 'number') out.push(['时长', fmtDur(o.seconds)]);
    if (o.start) out.push(['时段', fmtHM(o.start) + (o.end ? '–' + fmtHM(o.end) : '')]);
    if (o.name) out.push(['任务', o.name]);
  } else if (key === 'homework') {
    out.push(['状态', o.done ? '已完成' : '在做']);
    if (o.subject) out.push(['科目', o.subject]);
  } else if (key === 'school') {
    if (o.slot) out.push(['时段', o.slot]);
    if (o.text) out.push(['内容', o.text]);
  } else if (key === 'notes') {
    const ty = o.type === 'exam' ? '考试'
      : (o.type === 'reward' ? (o.kind === 'bad' ? '犯错' : '奖励')
        : (o.type === 'paper' ? '卷子' : o.type || ''));
    if (ty) out.push(['类型', ty]);
    if (o.extra) out.push(['备注', o.type === 'exam' ? scoreText(o.extra) : o.extra]);
  } else if (key === 'mistakes') {
    if (o.subject) out.push(['科目', o.subject]);
    if (o.text) out.push(['内容', o.text]);
  } else if (key === 'knowledge') {
    out.push(['掌握', 'L' + safeNum(o.level, 0)]);
    if (typeof o.pass === 'number') out.push(['通过', o.pass + ' 次']);
  } else {
    const s = o.name || o.text || '';
    if (s) out.push(['内容', s]);
  }

  if (!out.length) {
    const raw = o.name || o.text || o.cat || o.day || '';
    if (raw) out.push(['内容', String(raw)]);
  }
  return out;
}

function cmpParts(key, oldItem, newItem) {
  const A = itemSummary(key, oldItem);
  const B = itemSummary(key, newItem);
  const mapA = {};
  const mapB = {};
  A.forEach(function (p) { mapA[p[0]] = p[1]; });
  B.forEach(function (p) { mapB[p[0]] = p[1]; });

  return {
    left: A.map(function (p) {
      return { label: p[0], text: p[1], diff: mapB[p[0]] !== undefined && String(mapB[p[0]]) !== String(p[1]) };
    }),
    right: B.map(function (p) {
      return { label: p[0], text: p[1], diff: mapA[p[0]] !== undefined && String(mapA[p[0]]) !== String(p[1]) };
    })
  };
}


/* 把备份文件算成一张「差异表」：每块新增几条、改几条、一样几条，冲突默认谁赢 */
function buildImportPlan(data) {
  const src = (data.state && typeof data.state === 'object') ? data.state : data;
  const inc = normalizeState(Object.assign({}, src));

  const plan = {
    day: data.day || '',
    at: data.exportedAt || '',
    storage: (data.storage && typeof data.storage === 'object') ? data.storage : null,
    blocks: [],
    pick: {}
  };

  if (data.calendar && typeof data.calendar === 'object') {
    inc.calendar = Object.assign({}, inc.calendar || {}, data.calendar);
  }

  importBlockDefs().forEach(function (def) {
    let d;
    if (def.kind === 'list') d = diffList(state[def.key], inc[def.key], def.stamp);
    else if (def.kind === 'map') d = diffMap(state[def.key], inc[def.key]);
    else if (def.kind === 'items') d = diffMap(itemsToMap(state.items), itemsToMap(inc.items));
    else d = diffSettings(plan.storage);

    d.upd.forEach(function (u) { plan.pick[u.key] = u.win; });
    plan.blocks.push({ def: def, diff: d, on: (d.add.length + d.upd.length) > 0 });
  });

  return plan;
}

function renderImportPlan(plan) {
  const box = document.getElementById('importBlocks');
  const cfBox = document.getElementById('importConflicts');
  const cfList = document.getElementById('importConflictList');
  const srcEl = document.getElementById('importSrc');
  if (!box) return;

  const parts = [];
  if (plan.day) parts.push(plan.day);
  if (plan.at) parts.push(String(plan.at).slice(0, 10));
  srcEl.textContent = parts.length ? parts.join(' · ') : '';

  box.innerHTML = plan.blocks.map(function (b) {
    const d = b.diff;
    const stat = [];
    if (d.add.length) stat.push('<i class="imp-add">+' + d.add.length + '</i>');
    if (d.upd.length) stat.push('<i class="imp-upd">~' + d.upd.length + '</i>');
    if (d.same) stat.push('<i class="imp-same">=' + d.same + '</i>');

    const samples = [];
    d.add.slice(0, 2).forEach(function (o) {
      samples.push('+ ' + itemLabel(b.def.key, o));
    });
    d.upd.slice(0, 2).forEach(function (u) {
      samples.push('~ ' + itemLabel(b.def.key, u.win === 'inc' ? u.inc : u.old));
    });

    const dim = (d.add.length + d.upd.length) ? '' : ' imp-row-dim';

    return '<label class="imp-row' + dim + '">' +
      '<input class="pick-box" type="checkbox" data-blk="' + b.def.key + '"' + (b.on ? ' checked' : '') + '>' +
      '<span class="imp-name">' + importBlockName(b.def.key) + '</span>' +
      '<span class="imp-stat">' + (stat.length ? stat.join('') : '<i class="imp-same">没变化</i>') + '</span>' +
      (samples.length ? '<span class="imp-samples">' + samples.map(function (s) {
        return '<span class="imp-sample">' + escHtml(s) + '</span>';
      }).join('') + '</span>' : '') +
    '</label>';
  }).join('');

  const conflicts = [];
  plan.blocks.forEach(function (b) {
    b.diff.upd.forEach(function (u) {
      conflicts.push({ blk: b.def.key, u: u });
    });
  });

  if (!conflicts.length) {
    cfBox.hidden = true;
    cfList.innerHTML = '';
    return;
  }

  cfBox.hidden = false;
  cfList.innerHTML = conflicts.slice(0, 12).map(function (c) {
    const win = plan.pick[c.u.key] || 'cur';
    const both = cmpParts(c.blk, c.u.old, c.u.inc);
    const name = importBlockName(c.blk) + ' · ' + itemLabel(c.blk, c.u.inc);

    const side = function (which, parts) {
      return '<button class="imp-side' + (win === which ? ' on' : '') + '" type="button" data-win="' + which + '">' +
        '<span class="imp-side-t">' + escHtml(name) + '</span>' +
        parts.map(function (p) {
          return '<span class="imp-side-d' + (p.diff ? ' d' : '') + '">' +
            escHtml(p.label) + ' ' + escHtml(p.text ? String(p.text) : '—') + '</span>';
        }).join('') +
      '</button>';
    };

    return '<div class="imp-cmp" data-key="' + escHtml(c.u.key) + '">' +
      side('cur', both.left) +
      side('inc', both.right) +
    '</div>';
  }).join('') + (conflicts.length > 12 ? '<div class="imp-more">还有 ' + (conflicts.length - 12) + ' 条差异，按上面选的规则处理</div>' : '');
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* 按勾选和冲突选择真正写入；正在计时的那一轮（focus/running）一律不碰 */
function applyImportPlan(plan) {
  plan.blocks.forEach(function (b) {
    if (!b.on) return;
    const def = b.def;
    const d = b.diff;

    if (def.kind === 'settings') {
      Object.keys(plan.storage || {}).forEach(function (k) {
        if (typeof plan.storage[k] !== 'string') return;
        try { localStorage.setItem(k, plan.storage[k]); } catch (e) { /* 写不进去就算了 */ }
      });
      return;
    }

    if (def.kind === 'items') {
      const map = itemsToMap(state.items);
      d.add.forEach(function (p) { map[p[0]] = p[1]; });
      d.upd.forEach(function (u) { map[u.key] = plan.pick[u.key] === 'cur' ? u.old : u.inc; });
      state.items = normalizeItems(Object.keys(map).map(function (k) { return map[k]; }));
      return;
    }

    if (def.kind === 'map') {
      const cur = state[def.key] || {};
      d.add.forEach(function (p) { cur[p[0]] = p[1]; });
      d.upd.forEach(function (u) { cur[u.key] = plan.pick[u.key] === 'cur' ? u.old : u.inc; });
      state[def.key] = cur;
      return;
    }

    const list = (state[def.key] || []).slice();
    d.upd.forEach(function (u) {
      const i = list.findIndex(function (o) { return o && itemKey(o) === u.key; });
      if (i >= 0) list[i] = plan.pick[u.key] === 'cur' ? u.old : u.inc;
    });
    d.add.forEach(function (o) { list.push(o); });
    state[def.key] = list;
  });

  Object.assign(state, normalizeState(state));
  saveState();
  renderAll();
  applyView();

  const n = plan.blocks.filter(function (b) { return b.on; }).length;
  toast(tpl(T.importPartOk, { n: state.records.length }) + '，动了 ' + n + ' 块');
}



let importPlan = null;

function importBackupText(text) {
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    toast(T.importFail);
    return false;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    toast(T.importFail);
    return false;
  }

  // 新格式是整包（state + storage），老格式就是 state 本体，两种都认
  const plan = buildImportPlan(data);
  if (!plan.blocks.some(function (b) { return b.on; })) {
    toast(T.importNothing);
    return false;
  }

  importPlan = plan;
  renderImportPlan(plan);
  document.getElementById('importDialog').classList.add('open');
  return true;
}

function initImport() {
  const btn = document.getElementById('importBtn');
  const input = document.getElementById('importFile');
  const dlg = document.getElementById('importDialog');
  if (!btn || !input || !dlg) return;

  // 点导入直接选文件，选完先看差异，不直接落盘
  btn.addEventListener('click', function () {
    input.value = '';
    input.click();
  });

  document.getElementById('importNo').addEventListener('click', function () {
    importPlan = null;
    dlg.classList.remove('open');
  });

  document.getElementById('importYes').addEventListener('click', function () {
    const plan = importPlan;
    importPlan = null;
    dlg.classList.remove('open');
    if (plan) applyImportPlan(plan);
  });

  // 每块要不要并
  document.getElementById('importBlocks').addEventListener('change', function (e) {
    const box = e.target.closest ? e.target.closest('input[data-blk]') : null;
    if (!box || !importPlan) return;
    const key = box.getAttribute('data-blk');
    importPlan.blocks.forEach(function (b) { if (b.def.key === key) b.on = !!box.checked; });
  });

  // 冲突逐条选：点左边留现有的，点右边留备份的
  document.getElementById('importConflictList').addEventListener('click', function (e) {
    const hit = e.target.closest ? e.target.closest('.imp-side') : null;
    if (!hit || !importPlan) return;
    const row = hit.closest('.imp-cmp');
    const key = row.getAttribute('data-key');
    importPlan.pick[key] = hit.getAttribute('data-win');
    row.querySelectorAll('.imp-side').forEach(function (b) { b.classList.toggle('on', b === hit); });
  });

  dlg.addEventListener('click', function (e) {
    if (e.target === dlg) { importPlan = null; dlg.classList.remove('open'); }
  });

  input.addEventListener('change', function () {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () { importBackupText(String(reader.result)); };
    reader.onerror = function () { toast(T.importFail); };
    reader.readAsText(file, 'utf-8');
  });
}

/* ===================== 浮窗 ===================== */
function initSplash() {
  const splash = document.getElementById('splash');

  if (sessionStorage.getItem(SPLASH_KEY)) {
    splash.classList.add('hide');
    return;
  }

  const dismiss = function () {
    splash.classList.add('hide');
    sessionStorage.setItem(SPLASH_KEY, '1');
    unlockAudio();                     // 这一下点击是浏览器认的「用户手势」，声音从这里开闸
  };
  splash.addEventListener('click', dismiss);
  document.addEventListener('keydown', dismiss, { once: true });
}

/* ===================== 启动 ===================== */
function init() {
  document.title = CFG.brand.full;
  applyTheme();
  applyStatics();

  document.getElementById('dateText').textContent =
    new Date().toLocaleDateString(CFG.locale.date, CFG.locale.dateParts);

  buildGrid();
  buildFun();
  initTabs();
  initAdmin();
  initSyncBar();
  // 开机就对一次：本机还攒着没传上去的，问一句要不要现在同步（主机没开时也能问）
  setTimeout(maybeAskSync, 1500);
  initToday();
  initWeatherPage();
  loadWeather();
  setInterval(loadWeather, CFG.weather.pollMs);
  if (settleCrossDayRuns()) saveState();   // 上次关页面时还挂着计时：先按昨天收尾
  if (ensureReviewHomework()) saveState();  // 每天一条默认作业「回顾」
  renderAll();
  initStudyForm();
  initHomework();
  initView();
  initPin();
  initHwTip();
  initCalendar();
  initDayView();
  initCalSettings();
  initMistakes();
  initDeduct();
  initRecDialog();
  initMail();
  ticker = setInterval(tick, CFG.timing.tickMs);
  initSplash();
  // 拍图识别（OCR）不再一进页面就预热：那要下十几 MB 的识别引擎和中文包，
  // 会把带宽占满、让打开页面变慢。改成第一次点「拍照识别」时才取，取过一次就一直复用。

  // 提示音开关 + 随时准备解锁声音（iOS 只认手势里的 resume，所以要一直挂到真解开为止）
  syncSoundBtn();
  const soundBtn = document.getElementById('soundBtn');
  if (soundBtn) soundBtn.addEventListener('click', toggleSound);
  armAudio();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    // 从后台回来，iOS 会把声音挂起，得重新用下一次点击解开
    if (!audioCtx || audioCtx.state !== 'running') { audioUnlocked = false; armAudio(); }
  });

  initExport();
  initImport();

  // 当前状态区的停止按钮：学习中结束这一轮（转成休息），休息中就是收掉这段休息
  document.getElementById('curStop').addEventListener('click', function () {
    if (state.focus) { endFocus(); renderAll(); return; }
    if (state.running) stopRunning();
  });

  // 上厕所：学习中才出现，点了就是把学习暂停、开始记这一趟
  document.getElementById('curToilet').addEventListener('click', function () {
    if (!state.focus || state.focus.phase !== 'work') return;
    onActClick(TOILET_KEY);
  });

  // 如厕洗手确认
  document.getElementById('washYes').addEventListener('click', function () { closeWash(true); });
  document.getElementById('washNo').addEventListener('click', function () { closeWash(false); });

  // 换任务时的「交卷 / 检查」询问
  document.getElementById('askYes').addEventListener('click', function () { closeAsk(true); });
  document.getElementById('askNo').addEventListener('click', function () { closeAsk(false); });

  // 学习日报
  document.getElementById('reportBtn').addEventListener('click', openReport);
  document.getElementById('reportClose').addEventListener('click', closeReport);
  document.getElementById('reportShare').addEventListener('click', shareReport);
  document.getElementById('report').addEventListener('click', function (e) {
    if (e.target === e.currentTarget) closeReport();
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tick();
  });

  initKp();
  initKpMiss();
  initKpSpeak();
  initGate();
  initOffline();

  // 先过登录闸门：有了会话，写上去的行才带 auth.uid()，RLS 才放行
  startGate();

  // 断网期间记的东西攒在本地，网一回来就补上去
  window.addEventListener('online', function () {
    if (cloudReady()) cloudSync();
  });
}

init();

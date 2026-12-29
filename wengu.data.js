/* 温故 WenGu · 数据与配置
 * 配置引用、全局常量、主题色、旧数据规范化、本地存档。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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
const SLOTS_KEY = CFG.storage.slots;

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
/* 一条记录/一条备注最多挂几张照片，normalizePhotos 要用 —— 同上，必须排在 loadState 前面，
   否则读存档时踩 TDZ，整份本地数据会被当成坏数据丢掉 */
const PHOTO_MAX = 6;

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
  // 处理办法：一条坏习惯一句手写的，空的当没写
  if (r.habitFix && typeof r.habitFix === 'object') rec.habitFix = normalizeHabitFix(r.habitFix);
  // 照片：只留文件路径，图本身在云端桶里
  if (Array.isArray(r.photos)) rec.photos = normalizePhotos(r.photos);
  return rec;
}

/* 处理办法：{ 习惯 key: 一句人话 }，空串不要 */
function normalizeHabitFix(fix) {
  const out = {};
  if (!fix || typeof fix !== 'object') return out;
  Object.keys(fix).forEach(function (k) {
    const s = safeStr(fix[k], '').trim();
    if (s) out[k] = s.slice(0, 200);
  });
  return out;
}

/* 照片：{ path, w, h, at }；没路径的丢掉，老数据里万一是字符串也认 */
function normalizePhotos(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  list.forEach(function (p) {
    if (typeof p === 'string' && p) {
      out.push({ path: p.slice(0, 300), w: 0, h: 0, at: 0 });
      return;
    }
    if (!p || typeof p !== 'object') return;
    const path = safeStr(p.path, '').trim();
    if (!path) return;
    out.push({
      path: path.slice(0, 300),
      w: Math.max(0, Math.floor(safeNum(p.w, 0))),
      h: Math.max(0, Math.floor(safeNum(p.h, 0))),
      at: Math.max(0, Math.floor(safeNum(p.at, 0)))
    });
  });
  return out.slice(0, PHOTO_MAX);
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
  const out = { key: safeStr(r.key, ''), start: safeNum(r.start, Date.now()) };
  // 上厕所打断学习这个标记必须留着：一刷新页面就丢的话，这趟厕所就记不成「打断」了
  if (r.interrupt) out.interrupt = true;
  return out;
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
  const out = {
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
  // 奖励与犯错那几条的后加字段：一行处理办法 + 几张照片
  const fix = safeStr(n.fix, '').trim();
  if (fix) out.fix = fix.slice(0, 200);
  if (Array.isArray(n.photos)) {
    const ps = normalizePhotos(n.photos);
    if (ps.length) out.photos = ps;
  }
  if (n.kind) out.kind = safeStr(n.kind, '').slice(0, 8);   // 奖励 / 犯错
  return out;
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
  // 今天拿到清单里在做的那条老作业：原日期不动，只记着「今天在用」，第二天自动失效
  const usedOn = /^\d{4}-\d{2}-\d{2}$/.test(safeStr(h.usedOn, '')) ? h.usedOn : '';
  // 每天自动塞的那两条「回顾」「讲题」带 auto 标记，靠它判断今天到底加过没有。
  // 白名单写死：认不出的标记一律清掉，免得脏数据被当成系统作业
  const autoRaw = safeStr(h.auto, '');
  const auto = (autoRaw === 'review' || autoRaw === 'talk') ? autoRaw : '';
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
    usedOn: usedOn,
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
    coach: data.coach === true,          // 陪读开关：默认关，家长自己打开
    coachAt: Number(data.coachAt) > 0 ? Number(data.coachAt) : 0,   // 上次拨它的时刻：多设备同步比先后用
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

/* 温故 WenGu · 基础渲染
 * 格式化工具、记录写入、按钮网格、学习卡、功能面板。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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
  // 陪读：开关开着时，这一段（不分工夫是学习还是休息、吃饭）都算「家长陪着」的，跟着记录一起存
  if (state.coach) rec.coach = true;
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
  if (!grid) return;
  grid.innerHTML = '';            // 重画时先清空，免得整块按钮叠两遍

  // 学习独占第一行（学习区）
  const ordered = ACTS.slice().sort(function (a, b) {
    return (b.wide ? 1 : 0) - (a.wide ? 1 : 0);
  });
  ordered.filter(function (a) { return a.wide; }).forEach(function (a) {
    grid.appendChild(buildStudyArea(a));
  });

  // 其余迷你按钮按 group 分成几段：每段一行小标题 + 一排按钮。
  // 一排十几个按钮太挤，分了生活 / 学习准备，找的时候不用一个个读
  const minis = ordered.filter(function (a) { return !a.wide; });
  const groups = (CFG.actGroups || []).slice();
  const known = groups.map(function (g) { return g.key; });
  // 配置里没写 group 的老活动：兜到「其他」，不许它们凭空消失
  if (minis.some(function (a) { return known.indexOf(a.group || 'other') < 0; }) &&
      known.indexOf('other') < 0) {
    groups.push({ key: 'other', label: T.actGroupOther || '其他' });
  }

  groups.forEach(function (g) {
    const list = minis.filter(function (a) { return (a.group || 'other') === g.key; });
    if (!list.length) return;

    const box = document.createElement('div');
    box.className = 'act-group';
    box.dataset.group = g.key;

    const head = document.createElement('div');
    head.className = 'act-group-head';
    head.textContent = g.label;
    box.appendChild(head);

    const row = document.createElement('div');
    row.className = 'act-row';
    list.forEach(function (a) { row.appendChild(makeActBtn(a)); });
    box.appendChild(row);

    grid.appendChild(box);
  });

  winSig = '';                    // 按钮都是新造的，可见集合的指纹得作废重算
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
    '</div>' +
    '<button class="study-review" id="studyReview" type="button" hidden></button>' +
    '<div class="study-form" id="studyForm">' +
      '<div class="chip-groups" id="chips"></div>' +
      '<div class="chips chips-line" id="ocrChips"></div>' +
      '<div class="est-row">' +
        '<span class="est-label" data-s="text.estLabel"></span>' +
        '<div class="est-opts" id="estOpts"></div>' +
      '</div>' +
      '<button class="hist-hw-fold" id="histHwFold" type="button" aria-expanded="false">' +
        '<span class="hist-hw-fold-title" data-s="text.hwHistTitle"></span>' +
        '<span class="hist-hw-fold-num" id="histHwNum"></span>' +
        '<span class="hist-hw-fold-arrow" aria-hidden="true">⌄</span>' +
      '</button>' +
      '<div class="hist-hw" id="histHw" hidden></div>' +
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

  // 迷你按钮排成一行：列数跟着"这一段里当前可见几个"走。
  // 两段的列数取同一个值（各段里最多的那个），不然生活那排五个、学习准备那排三个，
  // 按钮会被拉成两种宽度，上下对不齐
  const grid = document.getElementById('grid');
  if (grid) {
    const boxes = Array.prototype.slice.call(grid.querySelectorAll('.act-group'));
    const counts = boxes.map(function (box) {
      return { box: box, n: box.querySelectorAll('.act.mini:not([hidden])').length };
    });
    const maxCols = counts.reduce(function (m, c) { return Math.max(m, c.n); }, 1);
    counts.forEach(function (c) {
      const row = c.box.querySelector('.act-row');
      if (row && c.n > 0) row.style.setProperty('--act-cols', String(maxCols));
      // 这一段今天全被时段藏起来了（比如饭点那顿换走）：整段连标题一起收掉
      c.box.hidden = c.n === 0;
    });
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

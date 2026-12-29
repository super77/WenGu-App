/* 温故 WenGu · 计时与切换
 * 跨天收尾、开始/结束、每秒 tick、预计时长、家长记录面板。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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
  ensureDailyHomework();                 // 新的一天先摆上默认的「回顾」和「讲题」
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

/* 把正在跑的那趟活动（吃饭、上厕所、休整…）结算掉，返回一句「刚才那趟用了多久」。
 * 要去学习的时候必须先过这一关，否则两套状态打架：一边跑着「上厕所」，一边又开学习。 */
function settleRunning() {
  if (!state.running) return '';

  const ended = state.running;
  const prev = ALL[ended.key] || null;
  const dur = Math.max(0, Math.round((Date.now() - ended.start) / 1000));
  pushRecord(ended.key, ended.start, Date.now(), '', ended.interrupt ? { interrupt: true } : null);
  state.running = null;
  saveState();
  return prev ? tpl(T.toastActClosed, { act: prev.label, dur: fmtDur(dur) }) : '';
}

/* 开始一次学习：名字和预计时长由卡面上选好的带进来 */
function startFocus(name) {
  const nm = String(name || '').slice(0, CFG.ocr.nameMax);

  // 正在吃午饭、上厕所这些：点作业就是要开始学了，先把那趟活动结算掉，
  // 不然卡头还挂着「吃午饭」，一边跑吃饭一边跑学习，两套状态打架
  const closedNote = settleRunning();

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

/* 连着学太久：先喊一声「看窗外」；还不歇，就每隔几分钟报一次「用眼已经超时几分」 */
function checkEyes() {
  const f = state.focus;
  if (!f || f.phase !== 'work') return;

  const every = safeNum(CFG.timing.eyeEveryMin, 20);
  if (every <= 0) return;

  const name = f.name || '学习';

  // 第一声：连学满 eyeEveryMin，铃 + 一句「该歇眼睛了」
  if (!Number(f.eyeAt)) {
    if (Date.now() - f.start < every * 60000) return;
    f.eyeAt = Date.now();
    f.eyeNudgeAt = f.eyeAt;
    saveState();
    toast(T.toastEyes);
    chime('soft');
    speak(T.speakEyes);
    if (navigator.vibrate) { try { navigator.vibrate(CFG.timing.tickMs); } catch (e) {} }
    return;
  }

  // 之后每 eyeNudgeEveryMin 报一次超时几分钟，直到她真的去休息
  const gap = safeNum(CFG.timing.eyeNudgeEveryMin, 5) * 60000;
  if (gap <= 0) return;

  const at = Number(f.eyeNudgeAt) || Number(f.eyeAt);
  if (Date.now() - at < gap) return;

  const over = Math.max(1, Math.floor((Date.now() - Number(f.eyeAt)) / 60000));
  f.eyeNudgeAt = Date.now();
  saveState();
  toast(tpl(T.toastEyesOver, { min: over, name: name }));
  chime('soft');
  speak(tpl(T.speakEyesOver, { min: over, name: name }));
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

/* 预约（预计）的时间到点：先一记短提示音，再把「已经用了多少分钟、预约时间已过」说出来；
   还不收，之后每隔 nudgeEveryMin 报一次「已经超时几分钟」，说清才发现是真的超了多久 */
function checkEst() {
  const f = state.focus;
  if (!f || f.phase !== 'work' || !f.est) return;

  const passed = Math.floor((Date.now() - f.start) / 1000);
  const name = f.name || '学习';

  if (!f.estHit) {
    if (passed < f.est * 60) return;

    f.estHit = true;
    f.estNudge = 0;
    f.estNudgeAt = Date.now();
    saveState();
    toast(T.toastEst);
    chime('clock');
    speak(tpl(T.speakEst, { name: name, min: Math.max(1, Math.floor(passed / 60)) }));
    if (navigator.vibrate) { try { navigator.vibrate(CFG.timing.tickMs); } catch (e) {} }
    syncEstOpts();
    return;
  }

  // 到点了还在写：隔 nudgeEveryMin 说一次超时几分钟；nudgeMax 为 0（默认）就一直说，直到收掉这一轮
  const every = safeNum(CFG.timing.nudgeEveryMin, 5) * 60000;
  const max = safeNum(CFG.timing.nudgeMax, 0);
  const sent = safeNum(f.estNudge, 0);
  if (every <= 0 || (max > 0 && sent >= max)) return;

  const base = safeNum(f.estNudgeAt, 0) || (f.start + f.est * 60000);
  if (Date.now() - base < every) return;

  const over = Math.max(1, Math.floor(passed / 60) - f.est);
  f.estNudge = sent + 1;
  f.estNudgeAt = Date.now();
  saveState();
  toast(tpl(T.toastEstOver, { name: name, min: over }));
  chime('soft');
  speak(tpl(T.speakEstNudge, { name: name, min: over }));
}

/* ===================== 家长记录面板：坏习惯 + 时段截取 ===================== */
function parentUsable() {
  return !!state.focus && state.focus.phase === 'work';
}

function buildHabits() {
  const grid = document.getElementById('habitGrid');
  if (!grid) return;
  grid.innerHTML = '';                 // 重画时先清空，免得同一堆按钮叠两遍

  /* 好习惯在上（先夸） */
  const goodList = CFG.habits.filter(function (h) { return h.kind === 'good'; });
  if (goodList.length) {
    const head = document.createElement('div');
    head.className = 'habit-head is-good';
    head.textContent = T.habitGoodGroup;
    grid.appendChild(head);
    goodList.forEach(function (h) { grid.appendChild(makeHabitBtn(h, 'good')); });
  }

  /* 坏习惯按小类分开排：坐姿 / 书写 / 小动作 / 注意力 / 情绪 / 其他。
     一排十几个按钮太糊，分了类才知道该往哪儿看 */
  const groups = (CFG.habitGroups || []).slice();
  const known = groups.map(function (g) { return g.key; });
  const badAll = CFG.habits.filter(function (h) { return (h.kind || 'bad') === 'bad'; });
  // 老数据里有没写 group 的项：统一丢到「其他」，别让它们在面板上凭空消失
  if (badAll.some(function (h) { return known.indexOf(h.group || 'other') < 0; }) &&
      known.indexOf('other') < 0) {
    groups.push({ key: 'other', label: T.habitBadGroup });
  }

  groups.forEach(function (g) {
    const list = badAll.filter(function (h) { return (h.group || 'other') === g.key; });
    if (!list.length) return;

    const head = document.createElement('div');
    head.className = 'habit-head is-bad';
    head.textContent = g.label;
    grid.appendChild(head);
    list.forEach(function (h) { grid.appendChild(makeHabitBtn(h, 'bad')); });
  });

  // 面板开合的监听只挂一次：buildHabits 以后要是被重画多遍，别把开关绑成两下抵消
  if (!habitsBound) {
    habitsBound = true;
    document.getElementById('parentToggle').addEventListener('click', function () {
      const box = document.getElementById('parent');
      const body = document.getElementById('parentBody');
      const open = body.hidden;
      body.hidden = !open;
      box.classList.toggle('open', open);
      this.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
}

let habitsBound = false;

function makeHabitBtn(h, kind) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'habit habit-' + kind;
  btn.dataset.habit = h.key;
  btn.innerHTML = '<span>' + esc(h.label) + '</span><span class="habit-count" data-count></span>';
  bindHabitBtn(btn, h.key);
  return btn;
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
  // 夸的话撒一把小红花；减数（长按）不撒，免得撤一次还庆祝
  if (delta > 0) {
    if (isGoodHabit(key)) {
      praiseFx(key);
    } else {
      // 记一笔坏习惯＝这一次挑战没过：响一声「没过」的提示音，
      // 报清楚这是今天第几次，再跟一句鼓励 —— 只批评不给办法，孩子不知道该怎么改。
      // 孩子不看屏幕，这些话得念出来；排在队尾念，连点几下每一下都报得到
      chime('fail');
      const tip = encourageFor(key);
      toast(tpl(T.habitFail, { label: habitLabel(key), n: next, tip: tip }));
      speakLater(tpl(T.habitSay, { label: habitLabel(key), n: next, tip: tip }));
      cryFx(key);
    }
  }
}

/* 习惯名：面板、提示条都用这一份，找不到就退回 key，别显示成空白 */
function habitLabel(key) {
  const h = CFG.habits.filter(function (x) { return x.key === key; })[0];
  return (h && h.label) || key;
}

/* 同一个类目连着点，别老是同一句话；抽到跟上一次一样就往后挪一格 */
let encourageLast = {};

function encourageFor(key) {
  const h = CFG.habits.filter(function (x) { return x.key === key; })[0] || {};
  const g = h.group || 'other';
  const bank = CFG.habitEncourage || {};

  // 某一项自己有一套说法（比如「手不平」要连背一起提），就用它自己的，优先于所在那一组
  const own = (bank[key] && bank[key].length) ? bank[key] : null;
  const pool = own || ((bank[g] && bank[g].length) ? bank[g] : (bank.other || []));
  if (!pool.length) return '';

  // 防「连着两次说同一句」要按各自那一套记：单项自己一套就记单项，否则记组
  const slot = own ? key : g;

  let i = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && i === encourageLast[slot]) i = (i + 1) % pool.length;
  encourageLast[slot] = i;
  return pool[i];
}

/* 一朵五瓣小红花，花心是黄的。用内联 SVG 而不是 emoji：
   emoji 在 Windows / iPad 上长得不一样，红色也不一致 */
const FLOWER_SVG =
  '<svg viewBox="0 0 40 40" aria-hidden="true">' +
    '<g fill="#ff4d6d">' +
      '<ellipse cx="20" cy="10" rx="6.2" ry="9.2"/>' +
      '<ellipse cx="20" cy="10" rx="6.2" ry="9.2" transform="rotate(72 20 20)"/>' +
      '<ellipse cx="20" cy="10" rx="6.2" ry="9.2" transform="rotate(144 20 20)"/>' +
      '<ellipse cx="20" cy="10" rx="6.2" ry="9.2" transform="rotate(216 20 20)"/>' +
      '<ellipse cx="20" cy="10" rx="6.2" ry="9.2" transform="rotate(288 20 20)"/>' +
    '</g>' +
    '<circle cx="20" cy="20" r="5.2" fill="#ffd166"/>' +
    '<circle cx="20" cy="20" r="2.2" fill="#f4a300"/>' +
  '</svg>';

/* 夸一次：全屏撒花。从被点的那个按钮位置炸开一圈小花，中间再开一朵大的。
   pointer-events: none，不挡任何点击；1.6 秒后整层自己删掉 */
function praiseFx(key) {
  // 连点几下别叠成一坨：手上已经有两层在播就放过这一次
  if (document.querySelectorAll('.praise-fx').length >= 2) return;

  const from = document.querySelector('.habit[data-habit="' + key + '"]');
  const r = from ? from.getBoundingClientRect() : null;
  const cx = r ? r.left + r.width / 2 : window.innerWidth / 2;
  const cy = r ? r.top + r.height / 2 : window.innerHeight / 2;

  const layer = document.createElement('div');
  layer.className = 'praise-fx';

  const big = document.createElement('span');
  big.className = 'praise-big';
  big.style.left = cx + 'px';
  big.style.top = (cy - 78) + 'px';        // 飘在按钮上方，别糊住刚点的那个和它的计数
  big.innerHTML = FLOWER_SVG;
  layer.appendChild(big);

  // 撒满整屏：按屏幕对角线算半径，大屏也不会只挤在按钮周围
  const diag = Math.sqrt(window.innerWidth * window.innerWidth + window.innerHeight * window.innerHeight);
  const n = 26;
  for (let i = 0; i < n; i += 1) {
    const f = document.createElement('span');
    f.className = 'praise-flower';
    const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.5;
    const dist = diag * (0.16 + Math.random() * 0.32);
    const size = 0.55 + Math.random() * 1.0;
    f.style.left = cx + 'px';
    f.style.top = cy + 'px';
    f.style.setProperty('--x', Math.round(Math.cos(ang) * dist) + 'px');
    f.style.setProperty('--y', Math.round(Math.sin(ang) * dist) + 'px');
    f.style.setProperty('--s', size.toFixed(2));
    f.style.setProperty('--r', Math.round(Math.random() * 300 - 150) + 'deg');
    f.style.animationDelay = (Math.random() * 0.18).toFixed(2) + 's';
    f.innerHTML = FLOWER_SVG;
    layer.appendChild(f);
  }

  document.body.appendChild(layer);
  setTimeout(function () { layer.remove(); }, 2100);
}

/* 一张哭脸：淡蓝底、闭着眼、嘴往下撇，两道泪从眼角挂下来。
   跟小红花一样用内联 SVG，线条收细一点，别抢撒花的场面 */
const CRY_SVG =
  '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<circle cx="24" cy="24" r="20.5" fill="#dbe7ff" stroke="#7b9be0" stroke-width="2.6"/>' +
    // 两只眼睛闭成拱形，眉毛是塌的
    '<path d="M12.5 22.5q5.5-5.5 11 0" fill="none" stroke="#3b4a76" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M24.5 22.5q5.5-5.5 11 0" fill="none" stroke="#3b4a76" stroke-width="2.6" stroke-linecap="round"/>' +
    // 眼角垂下来的泪
    '<path d="M13.8 26.5q-1.8 6.2 0.4 9.4" fill="none" stroke="#7fb2f0" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M34.2 26.5q1.8 6.2-0.4 9.4" fill="none" stroke="#7fb2f0" stroke-width="2.6" stroke-linecap="round"/>' +
    // 撇下来的嘴
    '<path d="M18 37.5q6-5.6 12 0" fill="none" stroke="#3b4a76" stroke-width="2.6" stroke-linecap="round"/>' +
  '</svg>';

/* 一颗水珠，顶上尖、底下圆 */
const TEAR_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12 2.5S4.5 10.4 4.5 15a7.5 7.5 0 0 0 15 0C19.5 10.4 12 2.5 12 2.5Z" fill="#8fbcff"/>' +
    '<ellipse cx="9.3" cy="15.2" rx="1.9" ry="2.5" fill="#e4efff" opacity=".85"/>' +
  '</svg>';

/* 记一笔坏习惯：按钮上方冒出一张哭脸，左右抽两下再沉下去，旁边掉几滴眼泪。
   撒花是庆祝，这个要收着点，颜色和幅度都轻一些 */
function cryFx(key) {
  if (document.querySelectorAll('.cry-fx').length >= 2) return;

  const from = document.querySelector('.habit[data-habit="' + key + '"]');
  const r = from ? from.getBoundingClientRect() : null;
  const cx = r ? r.left + r.width / 2 : window.innerWidth / 2;
  const cy = r ? r.top + r.height / 2 : window.innerHeight / 2;

  const layer = document.createElement('div');
  layer.className = 'cry-fx';

  const face = document.createElement('span');
  face.className = 'cry-face';
  face.style.left = cx + 'px';
  face.style.top = (cy - 70) + 'px';        // 浮在按钮上方，别糊住刚点的那个
  face.innerHTML = CRY_SVG;
  layer.appendChild(face);

  // 眼泪要落满一屏：往下掉的距离按屏高算，横着也散开一点
  const W = window.innerWidth;
  const H = window.innerHeight;
  const n = 14;
  for (let i = 0; i < n; i += 1) {
    const t = document.createElement('span');
    t.className = 'cry-tear';
    // 从脸底下两侧冒出来往下掉，别从脸中间穿过去
    t.style.left = (cx + (i % 2 ? 32 : -32) + (Math.random() - 0.5) * 16) + 'px';
    t.style.top = (cy - 22) + 'px';
    t.style.setProperty('--x', Math.round((Math.random() - 0.5) * W * 0.22) + 'px');
    t.style.setProperty('--y', Math.round(H * (0.18 + Math.random() * 0.42)) + 'px');
    t.style.setProperty('--s', (0.7 + Math.random() * 0.65).toFixed(2));
    t.style.setProperty('--r', Math.round(Math.random() * 40 - 20) + 'deg');
    t.style.animationDelay = (Math.random() * 0.3).toFixed(2) + 's';
    t.innerHTML = TEAR_SVG;
    layer.appendChild(t);
  }

  document.body.appendChild(layer);
  setTimeout(function () { layer.remove(); }, 2100);
}

/* 计数为 0 时不显示数字；休息中、空闲时整块置灰 */
/* 这一条是「夸」还是「要改」；老数据里没有 kind，一律当坏习惯 */
function isGoodHabit(key) {
  const h = CFG.habits.filter(function (x) { return x.key === key; })[0];
  return !!h && h.kind === 'good';
}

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

  const lock = document.getElementById('parentLock');
  if (lock) lock.textContent = usable ? '' : T.parentLocked;
}

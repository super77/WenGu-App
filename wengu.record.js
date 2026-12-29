/* 温故 WenGu · 记录编辑
 * 改名字、改起止、拆两段、删掉的弹窗，以及活动点击。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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
  renderRecHabits(id);
  document.getElementById('recDialog').classList.add('open');
}

/* ===================== 这条记录里的奖励与犯错 =====================
 * 只读计数（记录时点出来的），坏习惯后面能补一句处理办法。
 * 计数不让在这儿改：改了就成「事后编」，不如重开一轮。
 */
let fixSaveTimer = null;

function renderRecHabits(id) {
  const box = document.getElementById('recHabits');
  const ul = document.getElementById('recHabitList');
  const sum = document.getElementById('recHabitSum');
  if (!box || !ul) return;

  const rec = findRecord(id);
  const habits = (rec && rec.habits) || {};
  const fix = (rec && rec.habitFix) || {};
  const rows = (CFG.habits || []).filter(function (h) { return safeNum(habits[h.key], 0) > 0; });

  ul.innerHTML = '';
  if (!rows.length) {
    box.hidden = false;
    sum.textContent = '';
    const li = document.createElement('li');
    li.className = 'rec-habit-empty';
    li.textContent = T.recHabitEmpty;
    ul.appendChild(li);
    return;
  }

  // 好习惯先（奖励），坏习惯后（犯错），和记录面板的顺序一致
  rows.sort(function (a, b) {
    const ka = (a.kind || 'bad') === 'good' ? 0 : 1;
    const kb = (b.kind || 'bad') === 'good' ? 0 : 1;
    return ka - kb;
  });

  let total = 0;
  rows.forEach(function (h) {
    const n = safeNum(habits[h.key], 0);
    total += n;
    const good = (h.kind || 'bad') === 'good';

    const li = document.createElement('li');
    li.className = 'rec-habit is-' + (good ? 'good' : 'bad');
    li.innerHTML =
      '<span class="rh-label">' + esc(h.label) + '</span>' +
      '<span class="rh-count">×' + n + '</span>' +
      (good ? '' : '<input class="rh-fix" type="text" maxlength="200" ' +
        'data-fix="' + esc(h.key) + '" data-rec="' + id + '" ' +
        'placeholder="' + esc(T.recFixPh) + '" value="' + esc(fix[h.key] || '') + '">');
    ul.appendChild(li);
  });

  box.hidden = false;
  sum.textContent = tpl(T.recHabitSum, { n: total });
}

/* 边写边存：停手 600ms 落盘一次，别每敲一个字就写一遍 localStorage */
function onFixInput(e) {
  const el = e.target;
  if (!el || !el.dataset || !el.dataset.fix) return;
  const rec = findRecord(Number(el.dataset.rec));   // dataset 里都是字符串，safeNum 只认数字，别用它
  if (!rec) return;

  const key = el.dataset.fix;
  const text = String(el.value || '').trim().slice(0, 200);
  if (!rec.habitFix) rec.habitFix = {};
  if (text) rec.habitFix[key] = text;
  else delete rec.habitFix[key];
  if (!Object.keys(rec.habitFix).length) delete rec.habitFix;

  if (fixSaveTimer) clearTimeout(fixSaveTimer);
  fixSaveTimer = setTimeout(function () {
    fixSaveTimer = null;
    saveState();          // 带 cloudTouch：改完自己排队上传
  }, 600);
}

function flushHabitFix() {
  if (!fixSaveTimer) return;
  clearTimeout(fixSaveTimer);
  fixSaveTimer = null;
  saveState();
}

function closeRecDialog() {
  flushHabitFix();
  recEditingId = 0;
  document.getElementById('recDialog').classList.remove('open');
}

function recDialogTip(msg) {
  document.getElementById('recTip').textContent = msg;
}

/* 改完的这段时间压住了哪几条别人的记录（正在跑的、自己这条不算） */
function recClashes(exceptId, start, end) {
  return (state.records || []).filter(function (r) {
    return r && r.id !== exceptId && !r.live && r.start < end && r.end > start;
  });
}

/* 把 [start, end) 这段让出来：压在里面的记录切掉重叠、只留头尾，太碎的渣直接丢掉。
   返回切了几条，界面上好说一句「切开了几段」 */
function splitRecordsAround(exceptId, start, end) {
  const MIN_MS = CFG.timing.minRecordSec * 1000;
  const used = state.records.map(function (r) { return r.id; });

  function nextId(ts) {
    let id = ts;
    while (used.indexOf(id) >= 0) id += 1;
    used.push(id);
    return id;
  }

  let cut = 0;
  const out = [];
  state.records.forEach(function (r) {
    if (r.id === exceptId || r.live || r.end <= start || r.start >= end) {
      out.push(r);
      return;
    }
    cut++;
    [
      { s: r.start, e: Math.min(r.end, start) },
      { s: Math.max(r.start, end), e: r.end }
    ].forEach(function (part) {
      if (part.e - part.s < MIN_MS) return;
      out.push(Object.assign({}, r, {
        id: nextId(part.e),
        start: part.s,
        end: part.e,
        seconds: Math.round((part.e - part.s) / 1000)
      }));
    });
  });

  state.records = out;
  return cut;
}

async function saveRecEdit() {
  const rec = findRecord(recEditingId);
  if (!rec) { closeRecDialog(); return; }

  const start = timeToTs(rec.start, document.getElementById('recStart').value);
  const end = timeToTs(rec.start, document.getElementById('recEnd').value);

  if (!start || !end || end <= start) {
    recDialogTip(T.recBadTime);
    return;
  }

  // 改完的这段时间如果压住了别的事，先拦下来：说清是哪几条、一共重叠几分钟，
  // 然后三选一 —— 覆盖（把重叠的部分切掉）、改改时间、放弃这次修改
  const clash = recClashes(rec.id, start, end);
  let cut = 0;
  if (clash.length) {
    const pick = await askBox(
      T.recClashTitle,
      tpl(T.recClashTip, { who: bfClashWho(clash), over: bfOverMin(clash, start, end) }),
      T.recClashYes,
      T.recClashAlt,
      T.recClashNo
    );
    if (pick === 'alt') {                        // 改改时间：弹窗留着，光标回到开始时间
      recDialogTip(T.recClashKeep);
      const el = document.getElementById('recStart');
      if (el) { el.focus(); el.select && el.select(); }
      return;
    }
    if (pick === 'no') {                         // 放弃修改：弹窗收掉，记录还是原来的
      closeRecDialog();
      toast(T.recClashDrop);
      return;
    }
    cut = splitRecordsAround(rec.id, start, end);   // 覆盖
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
  toast(cut ? tpl(T.bfDoneCut, { n: cut }) : T.recSaved);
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

  // 处理办法：一个输入框一个键，委托在列表上，重绘也不用重新挂
  const fixList = document.getElementById('recHabitList');
  if (fixList) fixList.addEventListener('input', onFixInput);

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

  initBackfill();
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
  renderCoach();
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

/* ---------- 通用询问弹窗 ----------
   两个按钮就是「是 / 否」；给了 altText 就多一个中间选项（三选一）。
   返回 'ok' | 'alt' | 'no' */
let askResolve = null;

function askBox(title, tip, okText, altText, noText) {
  return new Promise(function (resolve) {
    askResolve = resolve;
    document.getElementById('askTitle').textContent = title;
    document.getElementById('askTip').textContent = tip || '';
    document.getElementById('askYes').textContent = okText;
    document.getElementById('askNo').textContent = noText;
    const third = document.getElementById('askThird');
    const dlg = document.getElementById('askDialog');
    if (third) {
      third.textContent = altText || '';
      third.hidden = !altText;
    }
    if (dlg) dlg.classList.toggle('ask-three', !!altText);
    dlg.classList.add('open');
  });
}

/* 二选一的旧接口：resolve(true) 是「是」，false 是「否」 */
function ask(title, tip, yesText, noText) {
  return askBox(title, tip, yesText, '', noText).then(function (v) { return v === 'ok'; });
}

function closeAsk(v) {
  document.getElementById('askDialog').classList.remove('open');
  const resolve = askResolve;
  askResolve = null;
  if (!resolve) return;
  if (v === 'alt') resolve('alt');
  else resolve(v ? 'ok' : 'no');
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

/* ===================== 补登 =====================
 * 事后补一条「刚才干了什么」：比如学习中间 18:35 去上厕所待了 6 分钟，当时忘了点。
 *
 * 关键不是往列表里多塞一行。这段时间要是压在已经记下的学习段上，
 * 得把学习段切开、把这几分钟剥出去 —— 否则学习总时长虚高，
 * 时间轴也会显示成「从头到尾一直在学」，那这张表就没法看了。
 */
function backfillRecord(key, start, end, opts) {
  const seconds = Math.round((end - start) / 1000);
  if (!(seconds >= CFG.timing.minRecordSec)) return { ok: false, why: 'short' };

  // trimAll：除了学习段，别的活动压在补登区间里也一起切（用户在冲突弹窗里点头了才这么干）
  const trimAll = !!(opts && opts.trimAll);

  const MIN_MS = CFG.timing.minRecordSec * 1000;
  const used = state.records.map(function (r) { return r.id; });

  // id 就是这段结束的毫秒数：撞上了就往后挪，宁可差 1ms 也不能两条同 id
  function nextId(ts) {
    let id = ts;
    while (used.indexOf(id) >= 0) id += 1;
    used.push(id);
    return id;
  }

  let cut = 0;
  const out = [];

  state.records.forEach(function (r) {
    // 学习段一定要切：休息、吃饭这些不进「学习时长」，切了反而把时间轴弄碎（除非用户确认要切）
    // 正在跑的那一段（live）永远不动
    if ((r.key !== 'study' && !trimAll) || r.live || r.end <= start || r.start >= end) {
      out.push(r);
      return;
    }

    cut++;

    [
      { s: r.start, e: Math.min(r.end, start) },   // 补登之前那一截
      { s: Math.max(r.start, end), e: r.end }      // 补登之后那一截
    ].forEach(function (part) {
      if (part.e - part.s < MIN_MS) return;        // 太碎的头尾直接丢掉，不留 3 秒的渣
      out.push(Object.assign({}, r, {
        id: nextId(part.e),
        start: part.s,
        end: part.e,
        seconds: Math.round((part.e - part.s) / 1000)
      }));
    });
  });

  const rec = { id: nextId(end), key: key, start: start, end: end, seconds: seconds, manual: true };
  // 补到某一项作业上：记成学习段，名字带上，时间轴上才看得出补的是哪一项
  const name = (opts && opts.name) ? String(opts.name).slice(0, CFG.ocr.nameMax) : '';
  if (name) rec.name = name;

  /* 什么算「学习中间被打断」：
     ① 这段时间压在某个学习段里（上面切过段了）；
     ② 或者夹在两段学习中间 —— 前一段已经停了、后一段又接着开始。
        后者才是常见情形：当时点了结束去厕所，回来又点了学习，中间这段就成了空档。 */
  const studies = state.records.filter(function (r) {
    return r.key === 'study' && !r.live && dayKey(r.start) === dayKey(start);
  });
  const between = studies.some(function (r) { return r.end <= start; }) &&
    studies.some(function (r) { return r.start >= end; });

  if (cut || between) rec.interrupt = true;
  out.push(rec);

  state.records = out;
  saveState();
  return { ok: true, cut: cut, id: rec.id };
}

/* ---------- 补登表单 ---------- */
let bfKey = 'toilet';
let bfTipTimer = null;

/* 补登要落的那一段，跟已有的记录撞不撞。撞上了时间轴就会重叠、时长会重复算，
   落库之前得先问一句「按补登的算，把旧的切开？」 */
function bfClashes(start, end) {
  return (state.records || []).filter(function (r) {
    return r && r.start < end && r.end > start;
  });
}

/* 冲突那条说得清是哪件事、占了哪一段 */
function bfClashWho(list) {
  const parts = list.slice(0, 3).map(function (r) {
    const a = ALL[r.key];
    const label = (a && a.label) || r.name || (r.key === 'study' ? '学习' : r.key);
    return label + ' ' + fmtHM(r.start) + '–' + fmtHM(r.end);
  });
  if (list.length > 3) parts.push('等 ' + list.length + ' 条');
  return parts.join('、');
}

/* 一共重叠了多少分钟：几条加起来，不足一分钟按一分钟说 */
function bfOverMin(list, start, end) {
  const ms = list.reduce(function (n, r) {
    return n + Math.max(0, Math.min(r.end, end) - Math.max(r.start, start));
  }, 0);
  return Math.max(1, Math.round(ms / 60000));
}

/* 补登可选哪几类：
   ① 常态化的（上厕所、吃喝、休整、刷牙、睡觉）不管那天记没记过都摆着 ——
      补登本来就是补「当时忘了点」的，按记过什么筛反而补不上；
   ② 「学习准备」（预习 / 找作业 / 整理书包）看那天是不是上学日；
   ③ 作业单独列：只列那天这批作业（周五留的作业周末也算）和那天从历史里点上来的那几条，
      点它就往那项作业上补一段学习。 */
function bfKeys(day) {
  const k = (typeof day === 'string' && day) || (typeof dayPick === 'string' && dayPick) || todayKey();
  const school = isSchoolDay(k);

  const base = ACTS.filter(function (a) {
    if (a.pomodoro) return false;                 // 「学习」由下面的作业项代替
    if (a.group === 'prep' && !school) return false;
    return true;
  }).concat(FUN);

  // 那天的作业：今天这批（周末含周五）＋ 那天从历史里点到上面来的
  const d = parseDayKey(k);
  const keys = hwTodayKeys(d ? d.getTime() : Date.now());
  const seen = {};
  const jobs = [];
  state.homework.forEach(function (h) {
    if (!h || !h.title) return;
    if (keys.indexOf(dayKey(h.at)) < 0 && h.usedOn !== k) return;
    const t = String(h.title).trim();
    if (!t || seen[t]) return;
    seen[t] = true;
    jobs.push({
      key: 'hw:' + t,
      label: t,
      ico: '📘',
      main: '#7b5cff',
      tint: '#ece7ff',
    });
  });

  return base.concat(jobs);
}

/* 那排类型跟着选中的那天走：翻到别的日子得按那天的实际情况重画一遍 */
function renderBfKeys() {
  const box = document.getElementById('bfKeys');
  if (!box) return;

  const list = bfKeys();
  // 上次选的那类不在这天的列表里（那天没记过休息），就落到第一项
  if (!list.some(function (a) { return a.key === bfKey; })) {
    bfKey = (list[0] && list[0].key) || 'toilet';
  }

  box.innerHTML = list.map(function (a) {
    return '<button type="button" class="bf-chip' + (a.key === bfKey ? ' on' : '') + '"' +
      ' data-bf="' + esc(a.key) + '"' +
      ' style="--main:' + esc(a.main || '#888') + ';--tint:' + esc(a.tint || '#f4f4f4') + '">' +
      '<span class="bf-chip-ico" aria-hidden="true">' + esc(a.ico || '') + '</span>' +
      esc(a.label) +
      '</button>';
  }).join('');
}

function bfTip(msg) {
  const el = document.getElementById('bfTip');
  if (!el) return;
  el.textContent = msg;
  if (bfTipTimer) clearTimeout(bfTipTimer);
  bfTipTimer = setTimeout(function () { el.textContent = ''; bfTipTimer = null; }, CFG.timing.toastMs);
}

/* 默认给「刚刚」：开始时间取十分钟前，时长十分钟，改两个数字就能记上 */
function openBackfill() {
  const form = document.getElementById('bfForm');
  const startEl = document.getElementById('bfStart');
  const minEl = document.getElementById('bfMin');
  if (!form) return;

  const isToday = dayPick === todayKey();
  const base = isToday ? Date.now() - 10 * 60000 : new Date(dayPick + 'T18:00:00').getTime();
  if (startEl) startEl.value = fmtHM(base);
  if (minEl) minEl.value = String(isToday ? 10 : 10);

  renderBfKeys();
  form.hidden = false;
  bfTip('');
  if (startEl) startEl.focus();
}

function closeBackfill() {
  const form = document.getElementById('bfForm');
  if (form) form.hidden = true;
  bfTip('');
}

async function saveBackfill() {
  if (isKid()) { toast(T.modeLocked); return; }

  const dayTs = new Date(dayPick + 'T00:00:00').getTime();
  const start = timeToTs(dayTs, (document.getElementById('bfStart') || {}).value);
  // input 里拿到的永远是字符串，先转成数字再取整；safeNum 只认 number，不能直接套
  const mins = Math.round(Number((document.getElementById('bfMin') || {}).value));

  if (!start) { bfTip(T.bfBadTime); return; }
  if (!(mins > 0)) { bfTip(T.bfBadMin); return; }

  // 补登只能落在选中的那一天里，且不能补到未来
  const dayEnd = dayTs + 24 * 3600 * 1000;
  const end = Math.min(start + mins * 60000, dayEnd - 1000);
  if (end > Date.now()) { bfTip(T.bfFuture); return; }

  // 撞上已有记录了：先说清是哪几条占着、一共重叠多少分钟，
  // 再让用户定 —— 覆盖（把重叠的部分切掉、按这次补的算）、改补登时间、还是放弃
  const clash = bfClashes(start, end);
  let trimAll = false;
  if (clash.length) {
    const pick = await askBox(
      T.bfClashTitle,
      tpl(T.bfClashTip, { who: bfClashWho(clash), over: bfOverMin(clash, start, end) }),
      T.bfClashYes,
      T.bfClashAlt,
      T.bfClashNo
    );
    if (pick === 'alt') {                        // 改补登时间：表单留着，光标落到开始时间
      bfTip(T.bfClashKeep);
      const el = document.getElementById('bfStart');
      if (el) { el.focus(); el.select && el.select(); }
      return;
    }
    if (pick === 'no') {                         // 放弃补登：表单收掉，什么都不落
      closeBackfill();
      toast(T.bfClashDrop);
      return;
    }
    trimAll = true;                              // 覆盖
  }

  // 选的是某一项作业：记成学习段，名字带着；选的是活动就按活动记
  const isJob = bfKey.indexOf('hw:') === 0;
  const r = backfillRecord(isJob ? 'study' : bfKey, start, end, {
    trimAll: trimAll,
    name: isJob ? bfKey.slice(3) : ''
  });
  if (!r.ok) { bfTip(T.bfBadTime); return; }

  closeBackfill();

  // 补完顺手把这类活动摊开，刚记的那条立刻看得见
  tlFocusKey = isJob ? 'study' : bfKey;
  tlFocusDay = dayPick;
  renderAll();

  toast(r.cut ? tpl(T.bfDoneCut, { n: r.cut }) : T.bfDone);
}

function initBackfill() {
  const openBtn = document.getElementById('bfOpen');
  const form = document.getElementById('bfForm');
  if (!openBtn || !form) return;

  openBtn.textContent = T.bfOpen;
  openBtn.addEventListener('click', function () {
    if (form.hidden) openBackfill();
    else closeBackfill();
  });

  document.getElementById('bfSave').addEventListener('click', saveBackfill);
  document.getElementById('bfCancel').addEventListener('click', closeBackfill);

  const keys = document.getElementById('bfKeys');
  if (!keys) return;

  renderBfKeys();

  keys.addEventListener('click', function (e) {
    const btn = e.target.closest ? e.target.closest('[data-bf]') : null;
    if (!btn) return;
    bfKey = btn.getAttribute('data-bf');
    Array.prototype.forEach.call(keys.querySelectorAll('.bf-chip'), function (el) {
      el.classList.toggle('on', el.getAttribute('data-bf') === bfKey);
    });
  });
}

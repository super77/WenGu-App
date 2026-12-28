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

/* 温故 WenGu · 学习命名
 * 手动输入、语音识别、项目库、换任务、拍照 OCR。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 学习命名：语音识别 + 手动兜底 ===================== */
const CHIPS = CFG.chips;

/* 备选任务：只摆今天这一批 —— 今天的作业（做完的也留着，灰一点）加上今天起过的项目；
   昨天、上周五用过的名字不再占着位置（作业没做完想去接着做，走「历史作业」那张清单）。
   两边都空才用默认那几项。重名只留第一个，顺序即优先级 */
function chipPool() {
  const keys = hwTodayKeys();           // 周末把周五那批也带上，跟「今天的作业」用同一套口径
  const hw = state.homework
    .filter(function (h) { return keys.indexOf(dayKey(h.at)) >= 0; })
    .map(function (h) { return h.title; })
    .filter(Boolean);

  const today = dayKey(Date.now());
  const mine = (state.items || [])
    .filter(function (it) { return dayKey(it.at) === today; })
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
/* 这个任务名属于哪天：同名作业取最新那条；没有作业记录就退回任务库的最后使用时间。
   今天的不标，周五~周日标「周五」，其余标日期。 */
function chipDayTag(name) {
  const t = String(name || '').trim();
  if (!t) return '';

  let best = null;
  state.homework.forEach(function (h) {
    if (String(h.title || '').trim() !== t) return;
    if (!best || (h.at || 0) > (best.at || 0)) best = h;
  });

  let dk = best ? dayKey(best.at) : '';
  if (!dk) {
    const it = (state.items || []).filter(function (x) { return x.name === t; })[0];
    if (it && it.at) dk = dayKey(it.at);
  }
  return dayTagOf(dk);
}

function syncChips() {
  const box = document.getElementById('chips');
  if (!box) return;
  const f = state.focus;
  const on = (f && f.phase === 'work' ? f.name : '') ||
    (state.paused ? state.paused.name : '') || draftName;
  Array.prototype.forEach.call(box.querySelectorAll('.chip'), function (b) {
    const nm = b.querySelector('.chip-name');
    b.classList.toggle('on', String((nm ? nm.textContent : b.textContent) || '').trim() === on);
  });
}

/* 任务认科目：先按配置里的关键词匹配，一个都不中就落到「其他」 */
function chipCatOf(name) {
  const s = String(name || '').toLowerCase();
  // U6 / u8 这种单元编号是英语教辅的叫法，先认它，省得被「作文」抢去算语文
  if (/(^|[^a-z])u\d/.test(s)) return 'eng';
  const cats = CFG.chipCats || [];
  // 第一轮只认整词：命中率高，英语卷不会因为有个「语」被算成语文
  for (let i = 0; i < cats.length; i += 1) {
    const words = cats[i].words || [];
    for (let j = 0; j < words.length; j += 1) {
      if (s.indexOf(String(words[j]).toLowerCase()) >= 0) return cats[i].key;
    }
  }
  // 第二轮才用兜底单字：改英卷 / 改数本 / 语卷 这类缩写靠它归位
  for (let i = 0; i < cats.length; i += 1) {
    const chars = cats[i].chars || [];
    for (let j = 0; j < chars.length; j += 1) {
      if (s.indexOf(String(chars[j]).toLowerCase()) >= 0) return cats[i].key;
    }
  }
  return 'other';
}

/* 一条作业最终算哪一科：家长挑过语文/数学/英语就听家长的；
   停在「其他」的多半是当初没猜出来，按名字再猜一次，免得一堆老作业全挂在其他 */
function resolveCat(cat, title) {
  const c = CAT_KEYS.indexOf(cat) >= 0 ? cat : '';
  if (c && c !== 'other') return c;
  return chipCatOf(title) || 'other';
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

  syncHwHistFold();                      // 历史作业那行折叠头跟着状态走

  const done = submittedNames();
  const doneHw = {};
  const todayKeys = hwTodayKeys();
  const todayK = dayKey(Date.now());
  state.homework.forEach(function (h) {
    if (!h.title || h.status !== 'done') return;
    // 今天记的、或者从历史里拿到今天在做的，都算今天的作业
    if (todayKeys.indexOf(dayKey(h.at)) >= 0 || h.usedOn === todayK) doneHw[h.title] = true;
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

      const nm = document.createElement('span');
      nm.className = 'chip-name';
      nm.textContent = t;
      b.appendChild(nm);

      // 不是今天记的，后面缀上「（周五）」或「（12/20）」，免得和今天的同名作业看混
      const tag = chipDayTag(t);
      if (tag) {
        const tg = document.createElement('span');
        tg.className = 'chip-day';
        tg.textContent = '（' + tag + '）';
        b.appendChild(tg);
      }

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
function startByName(raw, skipWash) {
  const nm = String(raw || '').replace(/\s*\n+\s*/g, '、').trim().slice(0, CFG.ocr.nameMax);
  if (!nm) { toast(T.nameHintPick); return; }

  // 还在厕所（点完「上厕所」没按停止）就点了作业：先把洗手确认补上，
  // 和点别的按钮一个规矩 —— 确认完再开始，别让厕所一直挂着
  if (washGuard(skipWash, function () { startByName(nm, true); })) return;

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

  // 卡头还挂着「上厕所」「吃午饭」的时候点作业，也是要回来学了：
  // 那趟活动得先结算，不然一边跑厕所一边跑学习，卡头永远停在「上厕所」
  const closedNote = settleRunning();

  const fresh = backToWork();
  renderAll();
  renderHomework();
  const startNote = fresh
    ? tpl(T.toastRoundNew, { round: studyTimesToday() })
    : tpl(T.toastStudyStart, { round: studyTimesToday() });
  toast(closedNote ? (closedNote + ' · ' + startNote) : startNote);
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

  // 历史作业那行折叠头（跟家长记录一个样子）：点一下展开没做完的老作业
  const histBtn = document.getElementById('histHwFold');
  if (histBtn) histBtn.addEventListener('click', function () {
    hwHistOn = !hwHistOn;
    hwHistSave();
    renderChips();                       // 箭头、条数和清单一起刷
  });

  // 点清单里的历史作业：搬成今天的作业，接着就能直接点名字开计时；
  // 点在状态标签上弹三选一（只改状态，不搬），点在学科上只换学科
  const studyForm = document.getElementById('studyForm');
  if (studyForm) studyForm.addEventListener('click', function (e) {
    const pick = e.target.closest('[data-hist-set]');
    if (pick) {
      const prow = pick.closest('[data-hist-hw]');
      setHistHwStatus(Number(prow ? prow.dataset.histHw : 0), pick.dataset.histSet);
      return;
    }
    const st = e.target.closest('[data-hist-status]');
    if (st) {
      const srow = st.closest('[data-hist-hw]');
      openHistStatusMenu(Number(srow ? srow.dataset.histHw : 0));
      return;
    }
    if (!e.target.closest('#histStatusMenu')) closeHistStatusMenu();   // 点别处收起来
    const cat = e.target.closest('[data-hist-cat]');
    if (cat) { cycleHomeworkCat(Number(cat.dataset.histCat)); return; }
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

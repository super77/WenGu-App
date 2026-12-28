/* 温故 WenGu · 在校
 * 上课/自习/午休/课后辅导的编辑与展示。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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

/* 五个时段收成一块：默认展开，收起来只留一行标题，状态记在本机 */
let slotsOpen = true;
try { slotsOpen = localStorage.getItem(SLOTS_KEY) !== '0'; } catch (e) {}

function applySlotsOpen() {
  const box = document.getElementById('slotList');
  const btn = document.getElementById('slotFold');
  const sum = document.getElementById('slotFoldSum');
  if (box) box.hidden = !slotsOpen;
  if (btn) btn.setAttribute('aria-expanded', slotsOpen ? 'true' : 'false');
  if (sum) {
    const n = schoolOfDay(todayKey()).length;
    sum.textContent = tpl(T.schoolSlotLine, { n: n, t: SCHOOL_SLOTS.length });
  }
}

function setSlotsOpen(v) {
  slotsOpen = !!v;
  try { localStorage.setItem(SLOTS_KEY, slotsOpen ? '1' : '0'); } catch (e) {}
  applySlotsOpen();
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

  const dg = document.getElementById('todayDigest');
  if (dg) dg.textContent = schoolLine(todayKey());
  applySlotsOpen();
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

  const fold = document.getElementById('slotFold');
  if (fold) fold.addEventListener('click', function () { setSlotsOpen(!slotsOpen); });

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
      // 奖励与犯错：照片的加/删/看大图，先拦一道，别落进下面的删除和切换
      if (onNotePhotoClick(e)) return;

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

  // 处理办法：边写边存，列表重绘也不会丢焦点
  const rewardList = document.getElementById('rewardList');
  if (rewardList) rewardList.addEventListener('input', onNoteFixInput);

  initSchool();
}

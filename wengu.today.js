/* 温故 WenGu · 今日
 * 在校内容、考试、练习册和卷子、家长密码、视图。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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

    // 奖励与犯错：还能贴几张照片、写一句处理办法（照片在云端桶里，这里只放路径）
    // 照片紧跟在「奖励 / 犯错」后面：这条是怎么处理的，先看图，再写话
    let photoRow = '';
    let fixRow = '';
    if (type === 'reward') {
      const photos = Array.isArray(n.photos) ? n.photos : [];
      photoRow =
        '<div class="note-photo-strip">' +
          photos.map(function (p) {
            return '<span class="note-thumb">' +
              '<img data-photo="' + esc(p.path) + '" alt="" loading="lazy">' +
              '<button class="note-thumb-x" type="button" data-photo-del="' + esc(p.path) + '" ' +
                'data-note="' + n.id + '" aria-label="' + esc(T.recPhotoDel) + '">×</button>' +
            '</span>';
          }).join('') +
          (photos.length < 3
            ? '<button class="note-photo-add" type="button" data-photo-add="' + n.id + '">' +
                esc(T.recPhotoAdd) + '</button>'
            : '') +
        '</div>';
      fixRow =
        '<input class="note-fix" type="text" maxlength="200" data-fix="' + n.id + '" ' +
          'placeholder="' + esc(T.recFixPh) + '" value="' + esc(n.fix || '') + '">';
    }

    return '<li class="note">' +
      '<div class="note-row">' +
      '<span class="note-name">' + esc(n.name) + '</span>' + extra + deduct +
      '<button class="note-del" type="button" data-del="' + n.id + '" aria-label="' + esc(T.noteDel) + '">×</button>' +
      '</div>' + memo + photoRow + fixRow + '</li>';
  }).join('');

  // 缩略图是私有桶里的文件，要现签地址；签好一张填一张
  fillNotePhotos(ul);
}

/* ===================== 奖励与犯错的照片 =====================
 * 私有桶 + 签名地址：桶里文件名只有本家读得到，地址 1 小时过期，
 * 所以每次渲染都要（带缓存地）重新签一遍。
 */
const photoCache = {};
const PHOTO_MAX_SIDE = 1280;
const PHOTO_QUALITY = 0.82;

async function notePhotoSrc(path) {
  const c = photoCache[path];
  if (c && c.exp > Date.now() + 60000) return c.url;
  const url = await cloud.photoUrl(path, 3600);
  photoCache[path] = { url: url, exp: Date.now() + 3600 * 1000 };
  return url;
}

function fillNotePhotos(root) {
  if (!root || !cloud || !cloud.hasSession()) return;
  Array.prototype.forEach.call(root.querySelectorAll('img[data-photo]'), function (img) {
    const path = img.getAttribute('data-photo');
    if (!path || img.dataset.done === '1') return;
    img.dataset.done = '1';
    notePhotoSrc(path).then(function (url) {
      img.src = url;
    }).catch(function () {
      img.classList.add('photo-fail');
      delete img.dataset.done;      // 下次渲染再试
    });
  });
}

/* 压到长边 1280、JPEG 0.82：手机原图四五兆，压完一百多 KB，够看清作业本 */
function shrinkImageBlob(file, maxSide, quality) {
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
      cv.toBlob(function (blob) {
        if (!blob) { reject(new Error('压不出图')); return; }
        resolve({ blob: blob, w: w, h: h });
      }, 'image/jpeg', quality || PHOTO_QUALITY);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('这张图打不开'));
    };
    img.src = url;
  });
}

let photoInput = null;

function noteById(id) {
  return state.notes.filter(function (n) { return n.id === id; })[0] || null;
}

/* 一个隐藏的 file input 反复用：手机上点它直接进相机 */
function pickNotePhoto(noteId) {
  if (isKid()) { toast(T.modeLocked); return; }
  if (!photoInput) {
    photoInput = document.createElement('input');
    photoInput.type = 'file';
    photoInput.accept = 'image/*';
    photoInput.setAttribute('capture', 'environment');
    photoInput.hidden = true;
    document.body.appendChild(photoInput);
  }
  photoInput.value = '';
  photoInput.onchange = function () {
    const file = photoInput.files && photoInput.files[0];
    if (file) addNotePhoto(noteId, file);
  };
  photoInput.click();
}

async function addNotePhoto(noteId, file) {
  const note = noteById(noteId);
  if (!note) return;
  const photos = Array.isArray(note.photos) ? note.photos : [];
  if (photos.length >= 3) { toast(T.recPhotoTip); return; }
  if (!cloud || !cloud.hasSession()) { toast(T.recPhotoFail); return; }

  toast(T.recPhotoUp);
  try {
    const shrunk = await shrinkImageBlob(file, PHOTO_MAX_SIDE, PHOTO_QUALITY);
    const fid = await cloud.ensureFamily();
    const name = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    const path = fid + '/' + noteId + '/' + name + '.jpg';
    await cloud.uploadPhoto(path, shrunk.blob);

    note.photos = photos.concat([{ path: path, w: shrunk.w, h: shrunk.h, at: Date.now() }]);
    saveState();
    renderToday();
    toast(T.recPhotoDone);
  } catch (e) {
    toast(T.recPhotoFail);
  }
}

async function delNotePhoto(noteId, path) {
  if (isKid()) { toast(T.modeLocked); return; }
  const note = noteById(noteId);
  if (!note) return;

  note.photos = (note.photos || []).filter(function (p) { return p.path !== path; });
  if (!note.photos.length) delete note.photos;
  saveState();
  renderToday();
  delete photoCache[path];
  toast(T.recPhotoDel);

  if (cloud && cloud.hasSession()) {
    cloud.removePhoto(path).catch(function () { /* 文件留着也不影响记录 */ });
  }
}

/* 点缩略图看大图：手机上直接开新窗容易被拦，自己在页面里铺一层 */
function openPhotoViewer(url) {
  const box = document.createElement('div');
  box.className = 'photo-viewer';
  box.innerHTML = '<img alt="">';
  box.querySelector('img').src = url;
  box.addEventListener('click', function () { box.remove(); });
  document.body.appendChild(box);
}

function onNotePhotoClick(e) {
  const add = e.target.closest('[data-photo-add]');
  if (add) {
    e.preventDefault();
    pickNotePhoto(Number(add.getAttribute('data-photo-add')));
    return true;
  }

  const del = e.target.closest('[data-photo-del]');
  if (del) {
    e.preventDefault();
    delNotePhoto(Number(del.getAttribute('data-note')), del.getAttribute('data-photo-del'));
    return true;
  }

  const thumb = e.target.closest('img[data-photo]');
  if (thumb && thumb.src) {
    e.preventDefault();
    openPhotoViewer(thumb.src);
    return true;
  }
  return false;
}

/* 处理办法：停手 600ms 存一次，和记录弹窗里那套一个节奏 */
let noteFixTimer = null;

function onNoteFixInput(e) {
  const el = e.target;
  if (!el || !el.dataset || !el.dataset.fix) return;
  const note = noteById(Number(el.dataset.fix));
  if (!note) return;

  const text = String(el.value || '').trim().slice(0, 200);
  if (text) note.fix = text;
  else delete note.fix;

  if (noteFixTimer) clearTimeout(noteFixTimer);
  noteFixTimer = setTimeout(function () {
    noteFixTimer = null;
    saveState();
  }, 600);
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

/** 云端那份装回本机。传空或 null 就是把这台的密码清掉 */
function setPinRecord(rec) {
  try {
    if (!rec || !rec.hash || !rec.salt) {
      localStorage.removeItem(PIN_KEY);
      return true;
    }
    localStorage.setItem(PIN_KEY, JSON.stringify({ v: 1, salt: rec.salt, hash: rec.hash }));
    return true;
  } catch (e) { return false; }
}

function savePin(pin) {
  const salt = pinSalt();
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify({ v: 1, salt: salt, hash: pinHash(pin, salt) }));
    cloudTouch();       // 密码全家共用一份：设好就往上推，别的设备刷新后也认这个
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

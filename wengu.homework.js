/* 温故 WenGu · 作业
 * 扣分表、今日作业清单、历史作业、回顾作业。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ---------- 作业：今天的清单，状态一路往右推 ---------- */
/* 周五留的作业，整个周末都算：周六周日都算进「当天的作业」，照常打勾、改分类、删掉。
   注意要一路退到底，不能只挑"周五"那一天 —— 有人周五当晚就记，有人周六才补记，
   只取周五那天，周六补的那批到了周日就凭空消失了。 */
function hwTodayKeys(now) {
  const d = now ? new Date(now) : new Date();
  const keys = [dayKey(d.getTime())];
  const wd = d.getDay();
  if (wd === 0 || wd === 6) {
    const back = wd === 0 ? 2 : 1;          // 周日退到周五，周六退到周五
    for (let i = 1; i <= back; i += 1) {
      const t = new Date(d.getTime());
      t.setDate(d.getDate() - i);
      const k = dayKey(t.getTime());
      if (keys.indexOf(k) < 0) keys.push(k);
    }
  }
  return keys;
}

/* 清单跟着记录页所选日期走：选今天 = 今天（周末把那批周五作业也带上），
   选了别的日子就只看那天，不把今天的作业混进来 */
function hwShownKeys() {
  const today = dayKey(Date.now());
  const k = (typeof dayPick === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dayPick)) ? dayPick : today;
  return k === today ? hwTodayKeys() : [k];
}

function todayHomework() {
  const keys = hwShownKeys();
  const today = dayKey(Date.now());
  const showToday = keys.indexOf(today) >= 0;
  return state.homework.filter(function (h) {
    if (keys.indexOf(dayKey(h.at)) >= 0) return true;
    // 从历史里点到上面来的：原日期不动，靠 usedOn 记住「今天在用」
    return showToday && h.usedOn === today;
  }).sort(function (a, b) { return a.at - b.at });
}

/* 历史作业开关就挂在学习卡头上：开着才把没做完的老作业翻出来 */
const HW_HIST_KEY = 'wengu_hw_hist_v1';
let hwHistOn = false;
try { hwHistOn = localStorage.getItem(HW_HIST_KEY) === '1'; } catch (e) {}

function hwHistSave() {
  try { localStorage.setItem(HW_HIST_KEY, hwHistOn ? '1' : '0'); } catch (e) {}
}

/* 历史作业现在是一行折叠头（跟「家长记录」一个样子）：标题 + 条数 + 箭头，
   点整行展开/收起，不再占学习卡右上角那颗小胶囊 */
function syncHwHistFold() {
  const btn = document.getElementById('histHwFold');
  if (!btn) return;
  btn.dataset.on = hwHistOn ? '1' : '0';
  btn.setAttribute('aria-expanded', hwHistOn ? 'true' : 'false');

  const num = document.getElementById('histHwNum');
  if (num) {
    const n = histHomework().length;
    num.textContent = n ? String(n) : '';
    num.hidden = n === 0;
  }

  const box = document.getElementById('histHw');
  if (box) box.hidden = !hwHistOn;
}

const HW_WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* 点历史作业 = 把它拿到今天的清单里开工：原日期和状态里的那条都留着，
   只多记一个「今天在用」，所以下面那张历史清单不会少一行。
   状态顺手推到「在做」—— 点了就是要现在做它 */
function promoteHomework(id) {
  // 长按已经弹过操作条，这一下别再顺手搬走
  if (hwPressFired && Date.now() - hwPressFired < 700) { hwPressFired = 0; return; }

  const h = findHomework(id);
  if (!h) return;

  const now = Date.now();
  const today = dayKey(now);
  h.usedOn = today;
  if (h.status === 'todo') h.status = 'doing';   // 已经完成的不往回拽
  h.updated = now;
  saveState();
  renderHomework();                  // 上面多一行，带（12/24）这样的日期标记
  renderChips();                     // 名字进今日候选；历史清单里这一项仍在
  renderToday();                     // 记录页的「今天的作业」也跟着出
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

/* 不是今天记的作业，标一下是哪天的：周五到周日都算「周五留的作业」，
   其余标具体日期。今天的不标。 */
function dayTagOf(dk) {
  const today = dayKey(Date.now());
  if (!dk || dk === today) return '';
  const d = parseDayKey(dk);
  if (!d) return '';
  const wd = d.getDay();
  if (wd === 5 || wd === 6 || wd === 0) return T.hwFriTag;
  return shortDayKey(dk);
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

  const items = todayHomework();
  const missing = items.filter(function (h) { return h.missing && h.status !== 'done'; });

  // 标题跟着所选日期走：看今天叫「今天的作业」，翻到别的日子叫「那天的作业」
  const sel = (typeof dayPick === 'string' && dayPick) || dayKey(Date.now());
  const titleEl = document.getElementById('hwSecTitle');
  if (titleEl) titleEl.textContent = (sel === dayKey(Date.now())) ? T.todayHomework : T.daySecHw;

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
    const cat = resolveCat(h.cat, h.title);
    const dk = dayKey(h.at);
    // 从历史里补上来的，标题后面用括号标出原来那天，免得和今天的同名作业混一起
    const fromTag = (h.fromDay && h.fromDay !== dk)
      ? '<span class="hw-from">（' + esc(shortDayKey(h.fromDay)) + '）</span>' : '';
    // 不是今天的作业，后面标出是哪天的：周五~周日记的标「周五」，其余标日期
    const tag = dayTagOf(dk);
    const friTag = tag ? '<span class="hw-flag">（' + esc(tag) + '）</span>' : '';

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

/* 某天算不算上学日：跟学习日历同一套判据 —— 周末、法定假日、手动放假不算，
   串休和手动补课算。日历配置没覆盖到的学年（比如还没填的那一年）退回周一到周五，
   免得配置缺一段就把回顾作业整个掐掉。 */
function isSchoolDay(k) {
  const y = Number(String(k).slice(0, 4));
  const m = Number(String(k).slice(5, 7)) || 1;
  const ay = m >= 9 ? y : y - 1;                 // 学年按秋季开学那年算
  const days = schoolDaysOf(ay, calSettings());
  if (!days.length) {
    const wd = parseDayKey(k).getDay();
    return wd >= 1 && wd <= 5;
  }
  return days.indexOf(k) >= 0;
}

/* 每天自动摆的默认作业：回顾 + 讲题。一天只各加一次，家长自己删了当天也不再补；
   周末和假期不加。讲题是让孩子把今天会的题讲一遍，比再做十道题更能看出懂没懂。 */
const HW_DAILY_DEFS = [
  { auto: 'review', title: 'hwReview', markKey: 'wengu_review_day_v1' },
  { auto: 'talk',   title: 'hwTalk',   markKey: 'wengu_talk_day_v1' }
];
let hwDailyDay = '';

function ensureDailyHomework(now) {
  const ts = now || Date.now();
  const k = dayKey(ts);
  if (k === hwDailyDay) return false;
  hwDailyDay = k;
  if (!isSchoolDay(k)) return false;

  let added = false;
  HW_DAILY_DEFS.forEach(function (d, i) {
    // 别的设备可能已经加过：今天已经有这一条就不再添第二条
    const has = state.homework.some(function (h) {
      return h.auto === d.auto && dayKey(h.at) === k;
    });
    let marked = '';
    try { marked = localStorage.getItem(d.markKey) || ''; } catch (e) {}
    if (has || marked === k) {
      try { localStorage.setItem(d.markKey, k); } catch (e) {}
      return;
    }

    state.homework.push({
      id: ts + i,
      title: T[d.title],
      subject: '',
      status: 'todo',
      missing: false,
      cat: '',
      at: ts,
      updated: ts,
      auto: d.auto
    });
    try { localStorage.setItem(d.markKey, k); } catch (e) {}
    added = true;
  });

  return added;
}

/* 老名字：调用点和测试还在用，指向同一件事 */
function ensureReviewHomework(now) {
  return ensureDailyHomework(now);
}

/* 历史作业：不是今天的、还没做完的，按日期从近到远；做过的就不翻出来了。
   同名的也一条一条列全 —— 名字一样不代表是同一张卷子（「改英卷」可能是 A4、U8 好几张），
   折叠掉会让家长以为那份活儿没了。想少几行，录入时把卷名带上（改英卷·A4）。 */
function histHomework() {
  const keys = hwTodayKeys();
  const today = dayKey(Date.now());
  return state.homework.filter(function (h) {
    if (h.status === 'done') return false;
    // 「回顾」「讲题」是每天自动加一条的，昨天那条留着没意义，别占历史清单
    // （数据本身不删，用得上还能从云端拉回来）
    if (h.auto && dayKey(h.at) !== today) return false;
    // 今天在做的老作业：原日期还留在过去，这里照样列着
    if (h.usedOn === today) return true;
    return keys.indexOf(dayKey(h.at)) < 0;
  }).sort(function (a, b) { return b.at - a.at; });
}

/* 每天都是新的一批：昨天没做完的不往今天接，它就留在「历史作业」里带着原日期。
   今天录同名作业 = 今天这份新活，另开一条；历史里那条要接着做，家长自己去点它。 */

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

  // 按「隔了多久」分段：一天前 / 一周前 / 一个月前 / 更早
  // 段里的条数不多，段头就顺手带上数，免得家长以为漏了
  const groups = {};
  items.forEach(function (h) {
    const k = histBucket(h);
    (groups[k] = groups[k] || []).push(h);
  });

  box.innerHTML = HIST_BUCKETS.filter(function (b) { return groups[b.key]; })
    .map(function (b) {
      const list = groups[b.key];
      return '<div class="hist-hw-group' + (b.key === 'older' ? ' is-older' : '') + '">' +
        '<span class="hist-hw-group-name">' + esc(T[b.label]) + '</span>' +
        '<span class="hist-hw-group-n">' + list.length + '</span>' +
      '</div>' + list.map(histRowHtml).join('');
    }).join('');
}

/* 历史作业按「隔了几天」分档：跨了自然日来算，不是按毫秒 */
const HIST_BUCKETS = [
  { key: 'day', label: 'histDay' },
  { key: 'week', label: 'histWeek' },
  { key: 'month', label: 'histMonth' },
  { key: 'older', label: 'histOlder' }
];

function histBucket(h) {
  const d = parseDayKey(dayKey(h.at));
  const t = parseDayKey(dayKey(Date.now()));
  if (!d || !t) return 'older';
  const diff = Math.round((t.getTime() - d.getTime()) / 86400000);
  if (diff <= 1) return 'day';         // 昨天（含今天，接管回来的老条目也在这档）
  if (diff <= 7) return 'week';
  if (diff <= 30) return 'month';
  return 'older';
}

function histRowHtml(h) {
  const d = new Date(h.at);
  const hue = (d.getDate() * 37) % 360;      // 同一天一个颜色，扫一眼就知道是哪天的
  const cat = resolveCat(h.cat, h.title);
  // 一项历史作业 = 状态 + 作业内容 + 学科 + 那天的日期；
  // 状态和学科都能点，点状态推进进度，点学科换科目，都不算「拿到今天」
  return '<div class="hist-hw-item" role="button" tabindex="0" data-hist-hw="' + h.id + '">' +
    '<button class="hist-hw-status s-' + h.status + '" type="button" data-hist-status="' + h.id + '">' +
      esc(hwStatusText(h.status)) +
    '</button>' +
    '<span class="hist-hw-name">' + esc(h.title) + '</span>' +
    '<button class="hw-cat" type="button" data-hist-cat="' + h.id + '" data-cat="' + esc(cat) + '" ' +
      'aria-label="' + esc(T.hwCatTip) + '">' + esc(catLabel(cat)) + '</button>' +
    '<span class="hist-hw-when">' +
      '<span class="hist-hw-dot" aria-hidden="true" style="--dot:hsl(' + hue + ' 68% 58%)"></span>' +
      '<span class="hist-hw-day">' + esc(hwShortDay(h.at)) + '</span>' +
    '</span>' +
  '</div>';
}

/* 历史清单里的状态标签：点一下就地弹三个选项，点哪个就是哪个。
   历史里改状态多半是事后修正（这条其实还没开始、那条其实做完了），
   目标不固定，一下一下循环很容易点过头，点到「已完成」还直接从清单里消失了。 */
function openHistStatusMenu(id) {
  closeHistStatusMenu();
  const row = document.querySelector('#histHw .hist-hw-item[data-hist-hw="' + id + '"]');
  const h = findHomework(id);
  if (!row || !h) return;

  const menu = document.createElement('div');
  menu.className = 'hist-status-menu';
  menu.id = 'histStatusMenu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = HW_STATUS.map(function (s) {
    return '<button type="button" role="menuitem" data-hist-set="' + s + '"' +
      (s === h.status ? ' class="on" aria-current="true"' : '') + '>' +
      esc(hwStatusText(s)) + '</button>';
  }).join('');
  row.classList.add('is-menu');
  row.appendChild(menu);
}

function closeHistStatusMenu() {
  const menu = document.getElementById('histStatusMenu');
  if (!menu) return;
  const row = menu.parentNode;
  if (row && row.classList) row.classList.remove('is-menu');
  menu.remove();
}

/* 直接把这条改成某个状态（不是往前推一格） */
function setHistHwStatus(id, status) {
  const h = findHomework(id);
  closeHistStatusMenu();
  if (!h || HW_STATUS.indexOf(status) < 0) return;
  if (h.status === status) { toast(hwStatusText(status)); return; }

  h.status = status;
  h.updated = Date.now();
  saveState();
  renderChips();                     // 历史清单跟着刷
  renderHomework();
  renderToday();
  if (status === 'done') {
    toast(T.hwDoneToast);
    kpHwRecite(h.title);             // 背诵类作业做完，顺手把今天的抽背打开
  } else {
    toast(hwStatusText(status));
  }
}

function findHomework(id) {
  return state.homework.filter(function (h) { return h.id === id; })[0] || null;
}

/* 科目分类：显示名 + 手动改（点一下轮换语文→数学→英语→其他） */
function catLabel(key) {
  const hit = (CFG.chipCats || []).filter(function (c) { return c.key === key; })[0];
  return hit ? hit.label : '';
}

/* 这条算不算「今天的作业」：今天记的，或者从历史里拿到今天在做的。
   计时、分类、补记都靠它认人，免得同一条被当成两条 */
function isTodayHomework(h) {
  if (!h) return false;
  return dayKey(h.at) === todayKey() || h.usedOn === todayKey();
}

/* 这项作业今天手动设过分类就用它，没设过交给关键词去猜 */
function hwCatOf(title) {
  const t = String(title || '').trim();
  if (!t) return '';
  const hit = state.homework.filter(function (h) {
    return isTodayHomework(h) && String(h.title || '').trim() === t;
  })[0];
  return hit ? resolveCat(hit.cat, hit.title) : '';
}

function cycleHomeworkCat(id) {
  if (isKid()) { toast(T.modeLocked); return; }
  const h = findHomework(id);
  if (!h) return;

  const cur = CAT_KEYS.indexOf(resolveCat(h.cat, h.title));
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

  const hit = state.homework.filter(function (h) {
    return isTodayHomework(h) && String(h.title || '').trim() === t;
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

  let hit = null;
  state.homework.forEach(function (h) {
    if (hit) return;
    if (isTodayHomework(h) && String(h.title || '').trim() === t) hit = h;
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
  renderChips();                     // 从历史拿上来的那条，两边状态得一起变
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
  renderChips();                     // 从历史拿上来的那条删了，历史清单里也要少一行
}

/* ===== 长按一条作业：改内容 / 标完成 =====
 * 行内按钮是「点一下推一格」，长按是另一套路子：不动状态机，直接给两个动作。
 */
let hwEditId = 0;
let hwSheetId = 0;
let hwPress = null;
let hwPressFired = 0;

function closeHwSheet() {
  const sheet = document.getElementById('hwSheet');
  if (sheet) sheet.hidden = true;
  hwSheetId = 0;
}

function openHwSheet(id) {
  const h = findHomework(id);
  const sheet = document.getElementById('hwSheet');
  if (!h || !sheet) return;
  hwSheetId = id;
  sheet.hidden = false;
}

/* 长按 480ms 触发：手指移动超过 10px 就当滑动，取消。
   今天清单长按直接进编辑；历史清单那条的表单在记录页，先弹一层问一句 */
function hwBindPress(box, sel, idOf, fire) {
  if (!box) return;

  box.addEventListener('pointerdown', function (e) {
    const row = e.target.closest(sel);
    if (!row) return;
    const id = idOf(row);
    if (!id) return;
    if (hwPress) clearTimeout(hwPress.timer);
    hwPress = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(function () {
        hwPressFired = Date.now();
        (fire || openHwSheet)(id);
      }, 480)
    };
  });

  function endPress() {
    if (!hwPress) return;
    clearTimeout(hwPress.timer);
    hwPress = null;
  }
  box.addEventListener('pointermove', function (e) {
    if (!hwPress) return;
    if (Math.abs(e.clientX - hwPress.x) > 10 || Math.abs(e.clientY - hwPress.y) > 10) endPress();
  });
  box.addEventListener('pointerup', endPress);
  box.addEventListener('pointercancel', endPress);
  box.addEventListener('pointerleave', endPress);
}

/* 拿这一条的标题和科目填进表单，保存时改它而不是新增。
   历史作业的表单在记录页，先把人带过去，别让人对着首页干等 */
function editHomework(id) {
  const h = findHomework(id);
  const form = document.getElementById('hwForm');
  if (!h || !form) return;

  if (typeof setTab === 'function') setTab('records');   // 表单在记录页，先把人带过去

  hwEditId = id;
  hwMarkEditing(id);                  // 被改的那一行亮着，滚下去也认得出
  form.hidden = false;
  document.getElementById('hwFormTip').textContent = T.hwEditTip;
  document.getElementById('hwTitle').value = h.title || '';
  document.getElementById('hwSubject').value = h.subject || '';
  if (form.scrollIntoView) form.scrollIntoView({ block: 'center' });
  document.getElementById('hwTitle').focus();
}

/* 编辑态标记：全清单只亮一行，换人改或者收表单就灭掉 */
function hwMarkEditing(id) {
  document.querySelectorAll('#hwList .hw-editing').forEach(function (el) {
    el.classList.remove('hw-editing');
  });
  if (!id) return;
  const row = document.querySelector('#hwList .hw[data-hw="' + id + '"]');
  if (row) row.classList.add('hw-editing');
}

function openHwForm() {
  const form = document.getElementById('hwForm');
  if (!form) return;
  hwEditId = 0;                       // 点「＋」永远是新增，别残留上一条的编辑态
  hwMarkEditing(0);
  form.hidden = false;
  document.getElementById('hwFormTip').textContent = T.hwTip;
  document.getElementById('hwTitle').value = '';
  document.getElementById('hwSubject').value = '';
  document.getElementById('hwTitle').focus();
}

function closeHwForm() {
  const form = document.getElementById('hwForm');
  if (form) form.hidden = true;
  hwMarkEditing(0);
  hwEditId = 0;
}

/* 正在看某一天时补记作业，就记在那天 —— 否则记完立刻从当前视图里消失，
   像是没存上 */
function onDayAt(dk, base) {
  const d = parseDayKey(dk);
  if (!d) return base;
  const b = new Date(base);
  d.setHours(b.getHours(), b.getMinutes(), b.getSeconds(), b.getMilliseconds());
  return d.getTime();
}

async function saveHw() {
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
  const sel = (typeof dayPick === 'string' && dayPick) ? dayPick : '';
  const atBase = (sel && sel !== dayKey(now)) ? onDayAt(sel, now) : now;

  // 长按进来的编辑：只改那一条，日期不动，也不新增
  if (hwEditId) {
    const h = findHomework(hwEditId);
    const t = lines[0].slice(0, 40);
    hwEditId = 0;
    if (h) {
      h.title = t;
      h.subject = subject;
      h.cat = chipCatOf(t);
      h.updated = now;
      rememberItem(t, chipCatOf(t));
      saveState();
    }
    closeHwForm();
    renderToday();
    renderChips();
    renderHomework();
    toast(T.hwSaved);
    return;
  }

  /* 今天已经有同名的：先说一声，让人决定是合成一条（补一下科目、刷新「最近改过」），
     还是确实要再开一条（同一项分两次做、或者上次记重了要分开跟）。 */
  const dupes = [];
  lines.forEach(function (title) {
    const t = title.slice(0, 40);
    const hit = todayHomework().filter(function (h) {
      return String(h.title || '').trim() === t;
    })[0];
    if (hit) dupes.push({ title: t, hit: hit });
  });

  let merge = false;
  if (dupes.length) {
    merge = await ask(
      T.hwDupTitle,
      tpl(T.hwDupTip, {
        who: dupes.map(function (d) { return '「' + d.title + '」'; }).join('、')
      }),
      T.hwDupMerge,
      T.hwDupNew
    );
  }

  // 一行一项：每条各自成一条作业，顺序按输入的顺序排
  let added = 0;
  lines.forEach(function (title, i) {
    const t = title.slice(0, 40);
    rememberItem(t, chipCatOf(t));   // 同时进学习项目库：明天、下周还是可选

    const hit = dupes.filter(function (d) { return d.title === t; })[0];
    if (hit && merge) {
      if (subject) hit.hit.subject = subject;
      hit.hit.updated = now;
      return;
    }

    state.homework.push({
      id: now + i + added,
      title: t,
      subject: subject,
      cat: chipCatOf(t),
      status: 'todo',
      missing: false,
      at: atBase + added,
      updated: now
    });
    added += 1;
  });

  saveState();
  closeHwForm();
  renderHomework();
  renderHistHw();                    // 接过的那条，历史里就别再重复列了
  syncHwHistFold();
  renderToday();
  if (added > 1) toast(tpl(T.hwAddedN, { n: added }));
  else if (added === 1) toast(T.hwAdded);
  else toast((dupes.length && merge) ? T.hwDupMerged : T.hwAlready);
}

function initHomework() {
  const add = document.getElementById('hwAdd');
  const form = document.getElementById('hwForm');
  if (!add || !form) return;

  add.addEventListener('click', openHwForm);

  // 历史作业的折叠头在学习卡里，这里只管今天的清单
  syncHwHistFold();
  document.getElementById('hwCancel').addEventListener('click', closeHwForm);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    saveHw();
  });

  const list = document.getElementById('hwList');

  // 今天的一条作业：长按直接进编辑，不弹中间那层；改状态还是点左边那颗标签
  hwBindPress(list, '.hw', function (row) { return Number(row.dataset.hw); }, editHomework);
  // 历史作业：那条没有行内状态按钮，还得留一个操作条
  hwBindPress(document.getElementById('histHw'), '.hist-hw-item', function (row) {
    return Number(row.dataset.histHw);
  });

  const sheet = document.getElementById('hwSheet');
  if (sheet) {
    sheet.addEventListener('click', function (e) {
      const act = e.target.closest('[data-hw-act]');
      const id = hwSheetId;
      const kind = act ? act.getAttribute('data-hw-act') : '';   // 点遮罩就是关掉
      closeHwSheet();
      if (kind === 'edit') editHomework(id);
    });
  }

  list.addEventListener('click', function (e) {
    // 长按已经处理过这一下，别再顺手触发一次行内按钮
    if (hwPressFired && Date.now() - hwPressFired < 700) { hwPressFired = 0; return; }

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
    // 固定按「今天」算，跟记录页翻到哪天没关系
    const keys = hwTodayKeys();
    const n = state.homework.filter(function (h) { return keys.indexOf(dayKey(h.at)) >= 0; }).length;
    show = new Date().getHours() >= from && n === 0;
  }
  box.hidden = !show;
}

function initHwTip() {
  const box = document.getElementById('hwTip');
  if (!box) return;
  box.addEventListener('click', function () { setTab('records'); });
}

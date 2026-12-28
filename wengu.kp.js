/* 温故 WenGu · 学习进度
 * 知识点清单、复习节奏、掌握度、错字、语音抽背。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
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
  { key: '课文', labelKey: 'kpGroupText' },
  { key: '古诗', labelKey: 'kpGroupPoem' },
  { key: '名言', labelKey: 'kpGroupQuote' }
];

const KP_GROUP_LABEL = {
  '课文': 'kpGroupText',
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

/* 课次：unit 写成「第5课 铺满金色巴掌的水泥道」这种，取里面的数字用来排序。
   同一个单元里有两篇要背的（第5课、第6课），不按课次排就会把第6课顶到前面 */
function kpLessonNo(p) {
  const m = String((p && p.unit) || '').match(/第(\d+)课/);
  return m ? Number(m[1]) : 0;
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

/* 拆成可点的句子：有整首原文（lines）的就按原文半句切，抽背才抽得到中间那几句；
 * 没有原文的再看名字里有没有句子，名字只是「背诵《山行》」这种就从 keys 里挑长句 */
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

  const full = String((p && p.lines) || '').trim();

  // 「然而」这种单独成句只剩两三个字的，并进前一句，别拿它当一道题
  const merge = function (parts) {
    const out = [];
    parts.forEach(function (s) {
      s = String(s || '').trim();
      if (!s) return;
      if (out.length && s.length < 4) out[out.length - 1] += '，' + s;
      else out.push(s);
    });
    return out;
  };

  if (full) {
    merge(full.split(/[，；。？！\n]/)).forEach(push);
  } else if (/[，；。？！]/.test(bare)) {
    merge(bare.split(/[，；。？！]/)).forEach(push);
  } else {
    (p.keys || []).forEach(function (k) {
      if (String(k).length >= 5) merge(String(k).split(/[，；。？！]/)).forEach(push);
    });
    if (segs.length < 2) (p.keys || []).forEach(function (k) {
      if (String(k).length >= 4) push(k);
    });
  }
  if (!segs.length) push(bare);
  return segs.slice(0, 40);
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
  if (isText(p)) return false;          // 课文名字里也带《》，别认成古诗
  return /《[^》]+》/.test(String(p.name || ''));
}

/* 课文：整篇或整段背，练法跟古诗不一样 —— 只有「背诵」一项，
   默写/注释/翻译对整段课文没意义 */
function isText(p) {
  return !!p && p.type === '课文';
}

function kpDrillHtml(p, m) {
  if (isKid()) return '';
  if (!isPoem(p) && !isText(p)) return '';
  const d = (m && m.drill && typeof m.drill === 'object') ? m.drill : {};

  if (isText(p)) {
    const s0 = Number(d.recite) || 0;
    return '<span class="kp-drill">' +
      '<button class="dr s' + s0 + '" type="button" data-drill="' + esc(p.id) + ':recite"' +
        ' aria-label="' + esc(T.drillRecite) + '" title="' + esc(T.drillRecite) + '">' + esc(T.drillRecite) + '</button>' +
    '</span>';
  }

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
    // 组内排序：今天到期的顶到最前（复习优先），其余一律按书的单元顺序，同单元再按课次
    const rows = bucket[key].slice().sort(function (a, b) {
      const da = kpIsDue(kpMastery(a.id)) ? 0 : 1;
      const db = kpIsDue(kpMastery(b.id)) ? 0 : 1;
      return da - db || a.unitNo - b.unitNo || kpLessonNo(a) - kpLessonNo(b) || kpLevel(a.id) - kpLevel(b.id);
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

/* 抽背的对照：古诗先给题目和朝代作者（念的时候不报题目，孩子得自己认出是哪首），
   再给该接的那一句；名言谚语本身就是要背的那句，不另加题目 */
function kpPickAnswer(p, pk) {
  if (!pk || pk.single) return kpSpeakAnswer(p);
  if (!kpSpeakIsPoem(p)) return pk.answer;
  const head = kpTitleLine(p);
  const norm = function (s) { return String(s || '').replace(/[《》（）()\s，。、；：？！]/g, ''); };
  if (norm(head) === norm(pk.answer)) return head;
  return head + '\n' + pk.answer;
}

/* 释义：知识点里带 meaning 才有；没有就退回抽背，别硬问 */
function kpMean(p) {
  return String((p && p.meaning) || '').trim();
}

/* 题头：「《题》　朝代·作者」，课文和名言没有朝代作者，就只留题目 */
function kpTitleLine(p) {
  const title = String((p && p.name) || '').replace(/^背诵/, '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  const who = [String((p && p.dynasty) || '').trim(), String((p && p.author) || '').trim()]
    .filter(Boolean).join('·');
  return title + (who ? '　' + who : '');
}

/* 背整首的对照：第一行放题头，第二行才是正文。
 * 正文优先用条目里的 lines（整首/整段原文），没写退回 keys 拼出来的句子 */
function kpWholeAnswer(p) {
  const title = String((p && p.name) || '').replace(/^背诵/, '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  const head = kpTitleLine(p);
  const body = String((p && p.lines) || '').trim() || kpSpeakAnswer(p);
  const flat = function (s) { return String(s || '').replace(/\s/g, ''); };
  // 名言这种「正文就是名字」的，别上下写两遍
  if (!body || flat(body) === flat(title)) return head;
  return head + '\n' + body;
}

/* 抽背抽哪半句：同一条只抽一次（「再念一遍」得念同一句），换了条目才重新抽。
 * 方向也随机：一半问上句答下句，一半反过来问下句答上句。 */
let kpPick = { id: '', j: 0, rev: false };

function kpPickOf(p) {
  const segs = kpSegs(p);
  const id = String((p && p.id) || '');
  if (kpPick.id !== id) {
    kpPick = {
      id: id,
      j: segs.length > 1 ? Math.floor(Math.random() * (segs.length - 1)) : 0,
      rev: segs.length > 1 && Math.random() < 0.5
    };
  }
  // 只有一句的（单个谚语、单词），没法问上句答下句，退回整句
  if (segs.length < 2) {
    return { given: segs[0] || kpSpeakBare(p), answer: '', rev: false, single: true };
  }
  const j = Math.min(kpPick.j, segs.length - 2);
  return {
    given: kpPick.rev ? segs[j + 1] : segs[j],
    answer: kpPick.rev ? segs[j] : segs[j + 1],
    rev: kpPick.rev,
    single: false
  };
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
    // 背整首：只报题目，别的都不说 —— 孩子听到题目就该自己从头背
    line = name;
  } else if (kpSpeakMode === 'bymean') {
    if (!mean) { kpSpeakMode = 'pick'; syncKpModes(); toast(T.kpMeanNone); return; }
    line = tpl(T.kpSpeakByMean, { n: n, mean: mean });
  } else if (kpSpeakMode === 'mean') {
    line = tpl(T.kpSpeakMean, { n: n, name: name, seg: seg });
  } else {
    const pk = kpPickOf(p);
    if (pk.single) {
      // 名字本身就是全部内容（英语单词这种），别再把它念两遍
      if (pk.given === name) line = tpl(T.kpSpeakWhole, { n: n, name: name });
      else line = kpSpeakIsPoem(p)
        ? tpl(T.kpSpeakPoem, { n: n, name: name, seg: pk.given })
        : tpl(T.kpSpeakLine, { n: n, seg: pk.given });
    } else {
      // 抽背不报题目：只念那半句，孩子自己认出是哪首、该接哪句
      line = tpl(pk.rev ? T.kpSpeakAskPrev : T.kpSpeakAskNext, { n: n, name: '', seg: pk.given });
    }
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
    q.textContent = name;
  } else if (kpSpeakMode === 'bymean') {
    q.textContent = '释义：' + (kpMean(p) || '（这条还没写释义）');
  } else if (kpSpeakMode === 'mean') {
    q.textContent = name + ' · ' + seg + ' → 说说意思';
  } else {
    const pk = kpPickOf(p);
    if (pk.single) {
      q.textContent = pk.given === name ? name : (kpSpeakIsPoem(p) ? name + ' · ' + pk.given : pk.given);
    } else {
      // 抽背：只亮那半句，问它后面 / 前面那句（题目留到答案里对）
      q.textContent = pk.given + ' · ' + (pk.rev ? '上一句' : '下一句');
    }
  }

  // 答案对照：家长照着这段看孩子接得对不对
  const aBox = document.getElementById('kpSpeakA');
  const aVal = document.getElementById('kpSpeakAV');
  const aKey = aBox ? aBox.querySelector('.kp-speak-a-k') : null;
  if (aBox && aVal) {
    // 抽背只问半句，对照给「题头 + 该接的那一句」，别把整首摊开让孩子照着念
    const pk = kpSpeakMode === 'pick' ? kpPickOf(p) : null;
    let ans;
    if (kpSpeakMode === 'mean') ans = kpMean(p);
    else if (kpSpeakMode === 'whole') ans = kpWholeAnswer(p);
    else if (pk) ans = kpPickAnswer(p, pk);
    else ans = kpSpeakAnswer(p);
    aVal.textContent = ans;
    if (aKey) aKey.textContent = kpSpeakMode === 'mean' ? T.kpMeanTitle : T.kpSpeakAnswerTitle;
    aBox.hidden = !ans;
  }

  syncKpModes();
  syncVoiceBtn();

  // 底部那句提示跟着背法走：整首只念题目，半句才是「孩子接着背」
  const tipEl = document.getElementById('kpSpeakTip');
  if (tipEl) tipEl.textContent = kpSpeakMode === 'whole' ? T.kpSpeakTipWhole : T.kpSpeakTip;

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
  kpPick = { id: '', j: 0, rev: false };   // 每次开抽都重新抽一次半句，别老同一个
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

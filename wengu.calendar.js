/* 温故 WenGu · 学习日历
 * 上学日推算、日历热力格、单日回看、日历设置。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 学习日历：一至六年级的每个上学日 ===================== */
function calSettings() {
  const base = CFG.calendar;
  const mine = (state.calendar && typeof state.calendar === 'object') ? state.calendar : {};
  return {
    firstYear: safeNum(mine.firstYear, base.firstYear),
    grades: safeNum(mine.grades, safeNum(base.grades, 6)),
    cols: safeNum(mine.cols, base.cols),
    maxMonthCells: safeNum(mine.maxMonthCells, base.maxMonthCells),
    cellSize: safeNum(mine.cellSize, base.cellSize),
    gradeColors: Array.isArray(mine.gradeColors) && mine.gradeColors.length
      ? mine.gradeColors
      : (base.gradeColors || []),
    view: safeStr(mine.view, base.view) === 'month' ? 'month' : 'all',
    terms: {
      autumn: Object.assign({}, base.terms.autumn, (mine.terms && mine.terms.autumn) || {}),
      spring: Object.assign({}, base.terms.spring, (mine.terms && mine.terms.spring) || {})
    },
    years: Object.assign({}, base.years, mine.years || {}),
    holidays: Object.assign({}, base.holidays, mine.holidays || {}),
    makeup: Object.assign({}, base.makeup, mine.makeup || {}),
    offdays: Array.isArray(mine.offdays) ? mine.offdays : (base.offdays || []),
    schooldays: Array.isArray(mine.schooldays) ? mine.schooldays : (base.schooldays || []),
    scores: (mine.scores && typeof mine.scores === 'object') ? mine.scores : {}
  };
}

function parseDayKey(s) {
  const p = String(s).split('-').map(Number);
  return new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
}

/* 一个学年两段：秋季（跨年）+ 次年春季 */
function termRanges(cfg, year) {
  const y = cfg.years[String(year)] || {};
  const next = year + 1;
  return [
    [y.autumnStart || (year + '-' + cfg.terms.autumn.start), y.autumnEnd || (next + '-' + cfg.terms.autumn.end)],
    [y.springStart || (next + '-' + cfg.terms.spring.start), y.springEnd || (next + '-' + cfg.terms.spring.end)]
  ];
}

/* 这一年到底哪些天要上学：周末、法定假日不算；串休和手动补课算；手动放假不算 */
function schoolDaysOf(year, cfg) {
  const off = cfg.offdays.reduce(function (m, d) { m[d] = true; return m; }, {});
  const add = cfg.schooldays.reduce(function (m, d) { m[d] = true; return m; }, {});
  const makeup = {};
  Object.keys(cfg.makeup).forEach(function (k) {
    (cfg.makeup[k] || []).forEach(function (d) { makeup[d] = true; });
  });
  const hols = [];
  Object.keys(cfg.holidays).forEach(function (k) {
    (cfg.holidays[k] || []).forEach(function (p) { hols.push(p); });
  });

  const out = [];
  termRanges(cfg, year).forEach(function (seg) {
    const from = parseDayKey(seg[0]);
    const to = parseDayKey(seg[1]);
    for (let t = from.getTime(); t <= to.getTime(); t += 86400000) {
      const d = new Date(t);
      const k = dayKey(t);
      const wd = d.getDay();
      let school;

      if (add[k]) school = true;
      else if (off[k]) school = false;
      else if (makeup[k]) school = true;
      else if (hols.some(function (p) { return k >= p[0] && k <= p[1]; })) school = false;
      else if (wd === 0 || wd === 6) school = false;
      else school = true;

      if (school) out.push(k);
    }
  });
  return out;
}

/* 已过那天要不要跟着学年色走，由配置 calendar.doneColor === 'grade' 决定 */
var calDoneGrade = false;

/* 学年色兑淡：keep 是保留多少色量，越小越淡 */
function calTint(hex, keep) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return 'transparent';
  const k = typeof keep === 'number' ? keep : 0.24;
  const n = parseInt(m[1], 16);
  const mix = function (c) { return Math.round(255 - (255 - c) * k); };
  return 'rgb(' + mix((n >> 16) & 255) + ',' + mix((n >> 8) & 255) + ',' + mix(n & 255) + ')';
}

function calCellClass(k, today, scores, g) {
  let cls = 'cal-cell';
  const grade = safeNum(g, 0);
  if (grade >= 1 && grade <= 6) cls += ' cal-g' + grade;
  if (k === today) cls += ' today';
  else if (k < today) cls += calDoneGrade ? ' done cal-done-grade' : ' done';
  // 预留：以后按「家庭 + 学校」综合评分上色，1~5 对应多巴胺色阶
  const score = safeNum(scores[k], 0);
  if (score >= 1 && score <= 6) cls += ' cal-score-' + score;
  return cls;
}

/* 一天一格；学年决定底色，已过/今天/评分各自覆盖底色 */
function calCell(k, today, scores, g) {
  return '<button class="' + calCellClass(k, today, scores, g) + '" type="button" data-cal-day="' + k +
    '" aria-label="' + k + '"></button>';
}

/* 一个月一行：同月的上学日排在一起，行内列数固定，格子才不会被撑大 */
function calMonthRow(month, ks, today, scores, cols, g) {
  return '<div class="cal-month">' +
      '<span class="cal-month-name">' +
        esc(tpl(T.calMonthLabel, { y: month.slice(2, 4), m: month.slice(5, 7) })) +
      '</span>' +
      '<div class="cal-month-row" style="--cols:' + cols + '">' +
        ks.map(function (k) { return calCell(k, today, scores, g); }).join('') +
      '</div>' +
    '</div>';
}

function renderCalendar() {
  const wrap = document.getElementById('calGrades');
  if (!wrap) return;

  const cfg = calSettings();
  const today = todayKey();
  const dot = Math.max(5, Math.min(20, safeNum(cfg.cellSize, 10)));
  const palette = (cfg.gradeColors && cfg.gradeColors.length) ? cfg.gradeColors : ['#e2dcee'];
  // 已过那天的颜色：默认统一绿；配置成 'grade' 就跟着学年色走
  const doneCfg = safeStr(cfg.doneColor, '#2fbe6e');
  calDoneGrade = doneCfg === 'grade';
  const doneColor = calDoneGrade ? '#2fbe6e' : doneCfg;
  let total = 0;
  let passed = 0;
  let terms = '';
  let key = '';
  let vars = '';
  vars += '--done:' + doneColor + ';';

  for (let g = 1; g <= cfg.grades; g += 1) {
    const year = cfg.firstYear + g - 1;
    const days = schoolDaysOf(year, cfg);
    if (!days.length) continue;

    const color = palette[(g - 1) % palette.length];
    const name = tpl(T.calGradeLabel, { g: g });

    total += days.length;
    days.forEach(function (k) { if (k < today) passed += 1; });

    // 一个学年一行：上学期在左、下学期在右，两块底色深浅不同
    const ranges = termRanges(cfg, year);
    const buckets = [[], []];
    days.forEach(function (k) { buckets[k <= ranges[0][1] ? 0 : 1].push(k); });
    terms += '<div class="cal-term-row">' + buckets.map(function (ks, i) {
      if (!ks.length) return '<div class="cal-term"></div>';
      return '<div class="cal-term" style="--tb:' + calTint(color, i ? 0.26 : 0.11) + '">' +
          '<div class="cal-term-strip">' +
            ks.map(function (k) { return calCell(k, today, cfg.scores, g); }).join('') +
          '</div>' +
        '</div>';
    }).join('') + '</div>';

    key += '<span title="' + esc(name + ' ' + tpl(T.calYearRange, { a: year, b: year + 1 })) + '">' +
      '<i style="--cc:' + esc(color) + ';--cb:' + esc(calTint(color)) + '"></i>' + esc(name) + '</span>';

    vars += '--gy' + g + ':' + color + ';';
  }

  const body = '<div class="cal-terms">' + terms + '</div>';
  const hasAny = total > 0;

  // 年级图例并进顶部那一行，不再单独占一行
  const gkey = document.getElementById('calGkey');
  if (gkey) gkey.innerHTML = hasAny ? key : '';

  wrap.innerHTML = hasAny
    ? '<div class="cal-all" style="--cal-dot-base:' + dot + 'px;' + vars + '">' + body + '</div>'
    : '<span class="empty">' + esc(T.calEmpty) + '</span>';

  const digest = document.getElementById('calDigest');
  if (digest) {
    digest.textContent = total ? tpl(T.calDigest, { p: passed, t: total }) : '';
  }
}

/* 点一个格子：这天学了多久、作业做到哪、留了几条记录 */
/* ===================== 回看：挑一天看那天做了什么 ===================== */
let dayPick = todayKey();

/* 正在计时的那一段也当成一条记录交出去：记录页要能看见「现在正在学什么」。
   它不带 id、不进 state，只在渲染时临时插一条。 */
function liveRecord() {
  const now = Date.now();
  const f = state.focus;
  if (f) {
    const rest = f.phase === 'break';
    return {
      live: true,
      key: rest ? 'break' : 'study',
      name: rest ? '' : (f.name || ''),
      start: f.start,
      end: now,
      seconds: Math.max(0, Math.round((now - f.start) / 1000))
    };
  }
  if (state.running) {
    return {
      live: true,
      key: state.running.key,
      start: state.running.start,
      end: now,
      seconds: Math.max(0, Math.round((now - state.running.start) / 1000))
    };
  }
  return null;
}

function recordsOfDay(k) {
  const list = state.records.filter(function (r) { return dayKey(r.start) === k; })
    .sort(function (a, b) { return a.start - b.start; });

  // 只有看今天才接上「正在进行」那一段
  if (k === todayKey()) {
    const live = liveRecord();
    if (live && dayKey(live.start) === k) list.push(live);
  }
  return list;
}

function dayCell(value, label) {
  return '<div class="day-cell">' +
      '<span class="day-cell-v">' + esc(value) + '</span>' +
      '<span class="day-cell-k">' + esc(label) + '</span>' +
    '</div>';
}

/* 一行明细：左色点 + 标题/副标题 + 右侧小标签 */
function dayRow(title, sub, tag) {
  const color = CFG.palette.fallback;
  return '<li class="rec">' +
    '<span class="rec-dot" style="background:' + esc(color) + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + esc(title) + '</span>' +
      (sub ? '<span class="rec-time">' + esc(sub) + '</span>' : '') +
    '</span>' +
    (tag
      ? '<span class="rec-dur" style="color:' + esc(color) + ';background:' + esc(CFG.palette.track) + '">' + esc(tag) + '</span>'
      : '') +
  '</li>';
}

function renderDayView() {
  const k = dayPick;

  const inp = document.getElementById('dayInput');
  if (inp && inp.value !== k) inp.value = k;

  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const notes = state.notes.filter(function (n) { return dayKey(n.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const miss = state.mistakes.filter(function (m) { return dayKey(m.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });
  const school = state.school.filter(function (s) { return dayKey(s.at) === k; })
    .sort(function (a, b) { return a.at - b.at; });

  // 顶部合计 / 四格统计 / 明细列表都按所选这天来
  renderSummary();
  renderStats();
  renderList();

  // 在校内容：先列「上课/自习/午休/课后辅导」，再列学习内容、考试、试卷
  const noteBox = document.getElementById('dayNoteList');
  if (noteBox) {
    const schoolRows = school.map(function (s) {
      const main = [s.subject, s.what].filter(Boolean).join(' · ');
      return dayRow(main || slotLabel(s.slot), fmtHM(s.at), slotLabel(s.slot));
    });
    const noteRows = notes.map(function (n) {
      const typeLabel = n.type === 'exam' ? T.todayExams
        : (n.type === 'paper' ? T.todayPapers : T.todayStudy);
      const sub = [n.extra, n.memo].filter(Boolean).join(' · ') || fmtHM(n.at);
      return dayRow(n.name, sub, typeLabel);
    });
    const rows = schoolRows.concat(noteRows);
    noteBox.innerHTML = rows.length ? rows.join('') : dayRow(T.dayNoNotes, '', '');
  }

  // 作业
  const hwBox = document.getElementById('dayHwList');
  if (hwBox) {
    hwBox.innerHTML = hw.length ? hw.map(function (h) {
      const st = h.status === 'done' ? T.hwStatusDone
        : (h.status === 'doing' ? T.hwStatusDoing : T.hwStatusTodo);
      return dayRow(h.title, h.subject || '', h.missing ? T.dayMissingTag : st);
    }).join('') : dayRow(T.dayNoHw, '', '');
  }

  // 错题
  const missBox = document.getElementById('dayMissList');
  if (missBox) {
    missBox.innerHTML = miss.length ? miss.map(function (m) {
      return dayRow(m.title, [m.subject, m.why].filter(Boolean).join(' · '),
        m.fixed ? T.mistakeFixed : T.mistakeTodo);
    }).join('') : dayRow(T.dayNoMiss, '', '');
  }
}

function dayShift(n) {
  const d = parseDayKey(dayPick) || new Date();
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + n);
  dayPick = dayKey(next.getTime());
  renderDayView();
}

function initDayView() {
  const inp = document.getElementById('dayInput');
  if (!inp) return;

  dayPick = todayKey();
  inp.value = dayPick;

  inp.addEventListener('change', function () {
    const v = String(inp.value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { inp.value = dayPick; return; }
    dayPick = v;
    renderDayView();
  });

  document.getElementById('dayPrev').addEventListener('click', function () { dayShift(-1); });
  document.getElementById('dayNext').addEventListener('click', function () { dayShift(1); });
  document.getElementById('dayTodayBtn').addEventListener('click', function () {
    dayPick = todayKey();
    renderDayView();
  });

  // 再点一次那一类活动就收起来（时间轴上的色块或图例都行）
  initTimeline();
  renderDayView();
}

function showCalDay(k) {
  const box = document.getElementById('calDay');
  if (!box) return;

  const recs = state.records.filter(function (r) { return dayKey(r.start) === k; });
  const studySec = sumBy(recs, 'study');
  const segs = recs.filter(function (r) { return r.key === 'study'; }).length;
  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; });
  const hwDone = hw.filter(function (h) { return h.status === 'done'; }).length;
  const notes = state.notes.filter(function (n) { return dayKey(n.at) === k; });

  const lines = [];
  if (studySec > 0) lines.push(tpl(T.calDayStudy, { dur: fmtDur(studySec) }));
  if (segs > 0) lines.push(tpl(T.calDaySegs, { n: segs }));
  if (hw.length) lines.push(tpl(T.calDayHw, { a: hwDone, b: hw.length }));
  if (notes.length) lines.push(tpl(T.calDayNotes, { n: notes.length }));
  if (!lines.length) lines.push(T.calDayNone);

  box.hidden = false;
  box.innerHTML =
    '<div class="cal-day-head">' +
      '<span class="cal-day-title">' + esc(tpl(T.calDayTitle, { date: k })) + '</span>' +
      '<button class="cal-day-close" id="calDayClose" type="button">' + esc(T.calClose) + '</button>' +
    '</div>' +
    lines.map(function (s) { return '<span class="cal-day-line">' + esc(s) + '</span>'; }).join('');

  document.getElementById('calDayClose').addEventListener('click', function () {
    box.hidden = true;
  });
}

/* ===================== 日历设置：入学年份、学期、按学年自定义、手动放假 ===================== */
let calDraft = null;
let calTab = 'common';

function calYearRows(year, one) {
  const v = function (k) { return esc(one[k] || ''); };
  return '<div class="cal-year-row">' +
      '<span class="cal-year-name">' + year + '–' + (year + 1) + '</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="autumnStart" value="' + v('autumnStart') + '">' +
      '<span class="cal-dash">–</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="autumnEnd" value="' + v('autumnEnd') + '">' +
    '</div>' +
    '<div class="cal-year-row">' +
      '<span class="cal-year-name">' + esc(T.calSetSpring) + '</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="springStart" value="' + v('springStart') + '">' +
      '<span class="cal-dash">–</span>' +
      '<input type="date" data-cal-year="' + year + '" data-cal-k="springEnd" value="' + v('springEnd') + '">' +
    '</div>';
}

function renderCalTags() {
  if (!calDraft) return;
  [['off', calDraft.offdays], ['school', calDraft.schooldays]].forEach(function (pair) {
    const box = document.getElementById(pair[0] === 'off' ? 'calOffList' : 'calSchoolList');
    if (!box) return;
    const list = pair[1].slice().sort();
    box.innerHTML = list.length
      ? list.map(function (d) {
          return calTagHtml(pair[0], d);
        }).join('')
      : '<span class="cal-form-note">' + esc(T.calSetEmpty) + '</span>';
  });
  renderCalGradeTags();
  renderCalSummary();
}

function calTagHtml(kind, d) {
  return '<span class="cal-tag">' + esc(d) +
    '<button class="cal-tag-x" type="button" data-cal-tag="' + kind + '" data-cal-date="' + esc(d) +
    '" aria-label="' + esc(T.calSetDel) + '">×</button></span>';
}

/* 当前年级这一学年从开学到放假的区间 */
function calGradeRange() {
  if (!calDraft) return ['', ''];
  const y = calFirstYearOf() + Math.max(1, safeNum(Number(calTab), 1)) - 1;
  const seg = termRanges(calDraftCfg(), y);
  return [seg[0][0], seg[1][1]];
}

/* 用草稿状态临时拼一份配置，让预览和上学日计算跟手改的一致 */
function calDraftCfg() {
  const base = calSettings();
  const md = function (id) {
    const el = document.getElementById(id);
    const v = el ? String(el.value || '').trim() : '';
    return /^\d{2}-\d{2}$/.test(v) ? v : '';
  };

  return Object.assign({}, base, {
    firstYear: calFirstYearOf(),
    terms: {
      autumn: {
        start: md('calAutumnStart') || base.terms.autumn.start,
        end: md('calAutumnEnd') || base.terms.autumn.end
      },
      spring: {
        start: md('calSpringStart') || base.terms.spring.start,
        end: md('calSpringEnd') || base.terms.spring.end
      }
    },
    years: calDraft ? calDraft.years : base.years,
    offdays: calDraft ? calDraft.offdays : base.offdays,
    schooldays: calDraft ? calDraft.schooldays : base.schooldays
  });
}

/* 六年级一共多少上学日，顺手给个区间：改一处立刻能看见结果 */
function renderCalSummary() {
  const box = document.getElementById('calSummary');
  if (!box || !calDraft) return;

  const cfg = calDraftCfg();
  const grades = CFG.calendar.grades;
  let total = 0;
  let rows = '';

  for (let i = 1; i <= grades; i += 1) {
    const y = cfg.firstYear + i - 1;
    const days = schoolDaysOf(y, cfg);
    const seg = termRanges(cfg, y);
    total += days.length;

    rows += '<span class="cal-sum-row">' +
        '<span>' + esc(tpl(T.calGradeLabel, { g: i })) + ' ' +
          esc(tpl(T.calSumRange, { from: seg[0][0], to: seg[1][1] })) + '</span>' +
        '<b>' + esc(tpl(T.calSumDays, { n: days.length })) + '</b>' +
      '</span>';
  }

  box.innerHTML = '<span class="cal-sum-head">' +
      '<span class="cal-sum-title">' + esc(T.calSumTitle) + '</span>' +
      '<span class="cal-sum-grand">' + esc(tpl(T.calSumTotal, { n: total })) + '</span>' +
    '</span>' + rows;
}

/* 年级页只列这一学年里的放假和补课，别把六年的都堆过来 */
function renderCalGradeTags() {
  const box = document.getElementById('calGradeTags');
  if (!box || !calDraft) return;

  const range = calGradeRange();
  const inRange = function (d) { return d >= range[0] && d <= range[1]; };
  const rows = [];

  calDraft.offdays.slice().sort().forEach(function (d) {
    if (inRange(d)) rows.push(calTagHtml('off', d));
  });
  calDraft.schooldays.slice().sort().forEach(function (d) {
    if (inRange(d)) rows.push(calTagHtml('school', d));
  });

  box.innerHTML = rows.length
    ? rows.join('')
    : '<span class="cal-form-note">' + esc(T.calSetEmpty) + '</span>';

  const inp = document.getElementById('calGradeDate');
  if (inp && range[0]) {
    inp.min = range[0];
    inp.max = range[1];
  }
}

function renderCalDraft() {
  if (!calDraft) return;
  const box = document.getElementById('calYears');
  if (!box) return;

  const first = calFirstYearOf();
  const grades = CFG.calendar.grades;
  const g = Math.min(grades, Math.max(1, safeNum(Number(calTab), 1)));
  const y = first + g - 1;

  const now = document.getElementById('calGradeNow');
  if (now) {
    now.textContent = tpl(T.calGradeLabel, { g: g }) + ' · ' +
      tpl(T.calYearRange, { a: y, b: y + 1 });
  }

  box.innerHTML = calYearRows(y, calDraft.years[String(y)] || {});
  renderCalTags();
}

/* 一年级入学年份：以输入框当前值为准，改了年份不用先保存也能看到对应年级 */
function calFirstYearOf() {
  const inp = document.getElementById('calFirstYear');
  const v = Number(inp && inp.value);
  return isFinite(v) && v ? Math.min(2060, Math.max(2010, v)) : CFG.calendar.firstYear;
}

function calTabList() {
  const list = [{ key: 'common', label: T.calSetTabCommon, name: T.calSetTabCommon }];
  const shorts = CFG.calendar.gradeTabLabels || [];

  for (let i = 1; i <= CFG.calendar.grades; i += 1) {
    const name = tpl(T.calGradeLabel, { g: i });
    list.push({ key: String(i), label: safeStr(shorts[i - 1], String(i)), name: name });
  }
  return list;
}

function renderCalTabs() {
  const box = document.getElementById('calTabs');
  if (!box) return;

  box.innerHTML = calTabList().map(function (it) {
    const on = it.key === calTab;
    return '<button class="cal-tab' + (on ? ' on' : '') + '" type="button" role="tab" ' +
      'data-cal-tab="' + it.key + '" aria-selected="' + (on ? 'true' : 'false') + '" ' +
      'aria-label="' + esc(it.name) + '" title="' + esc(it.name) + '">' +
      esc(it.label) + '</button>';
  }).join('');
}

function showCalPane() {
  const common = calTab === 'common';
  const paneC = document.getElementById('calPaneCommon');
  const paneG = document.getElementById('calPaneGrade');
  if (paneC) paneC.hidden = !common;
  if (paneG) paneG.hidden = common;
  if (!common) renderCalDraft();
  renderCalTabs();
  renderCalSummary();
}

function openCalSettings() {
  const cfg = calSettings();
  calDraft = {
    years: Object.assign({}, cfg.years),
    offdays: cfg.offdays.slice(),
    schooldays: cfg.schooldays.slice()
  };

  document.getElementById('calFirstYear').value = cfg.firstYear;
  document.getElementById('calAutumnStart').value = cfg.terms.autumn.start;
  document.getElementById('calAutumnEnd').value = cfg.terms.autumn.end;
  document.getElementById('calSpringStart').value = cfg.terms.spring.start;
  document.getElementById('calSpringEnd').value = cfg.terms.spring.end;
  document.getElementById('calOffDate').value = '';
  document.getElementById('calSchoolDate').value = '';

  calTab = 'common';
  renderCalTags();
  showCalPane();
  document.getElementById('calDialog').classList.add('open');
}

function closeCalSettings() {
  const dlg = document.getElementById('calDialog');
  if (dlg) dlg.classList.remove('open');
  calDraft = null;
}

function saveCalSettings() {
  const md = function (id) {
    const v = document.getElementById(id).value.trim();
    return /^\d{2}-\d{2}$/.test(v) ? v : '';
  };
  const aS = md('calAutumnStart');
  const aE = md('calAutumnEnd');
  const sS = md('calSpringStart');
  const sE = md('calSpringEnd');
  if (!aS || !aE || !sS || !sE) {
    toast(T.calSetBadDate);
    return;
  }

  const firstYear = calFirstYearOf();

  // 只渲染了当前年级的输入框，其余年级的改动都在 calDraft 里，合并着保存
  const years = Object.assign({}, calDraft ? calDraft.years : {});
  document.querySelectorAll('#calYears [data-cal-year]').forEach(function (inp) {
    const y = inp.dataset.calYear;
    const k = inp.dataset.calK;
    const v = inp.value;
    if (!v) return;
    years[y] = years[y] || {};
    years[y][k] = v;
  });

  // 改了入学年份后，超出这六个学年的旧年份数据就没用了，别留在存档里
  const keep = {};
  for (let i = 0; i < CFG.calendar.grades; i += 1) {
    const key = String(firstYear + i);
    if (years[key]) keep[key] = years[key];
  }

  state.calendar = Object.assign({}, state.calendar, {
    firstYear: firstYear,
    terms: { autumn: { start: aS, end: aE }, spring: { start: sS, end: sE } },
    years: keep,
    offdays: calDraft ? calDraft.offdays.slice() : [],
    schooldays: calDraft ? calDraft.schooldays.slice() : []
  });
  saveState();
  closeCalSettings();
  renderCalendar();
  toast(T.calSetSaved);
}

function initCalSettings() {
  const btn = document.getElementById('calSetBtn');
  const dlg = document.getElementById('calDialog');
  if (!btn || !dlg) return;

  btn.hidden = false;
  btn.addEventListener('click', openCalSettings);
  document.getElementById('calCancel').addEventListener('click', closeCalSettings);
  document.getElementById('calApply').addEventListener('click', saveCalSettings);

  document.getElementById('calFirstYear').addEventListener('change', showCalPane);

  // 改学期模板、加放学日，底下的预览要立刻跟着变
  ['calAutumnStart', 'calAutumnEnd', 'calSpringStart', 'calSpringEnd'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', renderCalSummary);
  });

  document.getElementById('calTabs').addEventListener('click', function (e) {
    const b = e.target.closest('[data-cal-tab]');
    if (!b || !calDraft) return;
    calTab = b.dataset.calTab;
    showCalPane();
  });

  document.getElementById('calYears').addEventListener('change', function (e) {
    const inp = e.target.closest('[data-cal-year]');
    if (!inp || !calDraft) return;
    const y = inp.dataset.calYear;
    calDraft.years[y] = calDraft.years[y] || {};
    if (inp.value) calDraft.years[y][inp.dataset.calK] = inp.value;
    else delete calDraft.years[y][inp.dataset.calK];
    renderCalSummary();
  });

  const addDay = function (kind) {
    const input = document.getElementById(kind === 'off' ? 'calOffDate' : 'calSchoolDate');
    const v = input.value;
    if (!v || !calDraft) return;
    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    if (list.indexOf(v) < 0) list.push(v);
    input.value = '';
    renderCalTags();
  };

  document.getElementById('calOffAdd').addEventListener('click', function () { addDay('off'); });
  document.getElementById('calSchoolAdd').addEventListener('click', function () { addDay('school'); });

  // 年级页：只加进本学年，保存时仍然是同一份放假/补课清单
  const addGradeDay = function (kind) {
    const input = document.getElementById('calGradeDate');
    const v = input.value;
    if (!v || !calDraft) return;

    const range = calGradeRange();
    if (range[0] && (v < range[0] || v > range[1])) {
      toast(T.calSetOutOfTerm);
      return;
    }

    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    if (list.indexOf(v) < 0) list.push(v);
    input.value = '';
    renderCalTags();
  };

  document.getElementById('calGradeOffAdd').addEventListener('click', function () { addGradeDay('off'); });
  document.getElementById('calGradeSchoolAdd').addEventListener('click', function () { addGradeDay('school'); });

  dlg.addEventListener('click', function (e) {
    const x = e.target.closest('[data-cal-tag]');
    if (!x || !calDraft) return;
    const kind = x.dataset.calTag;
    const date = x.dataset.calDate;
    const list = kind === 'off' ? calDraft.offdays : calDraft.schooldays;
    const i = list.indexOf(date);
    if (i >= 0) list.splice(i, 1);
    renderCalTags();
  });
}

function initCalendar() {
  const wrap = document.getElementById('calGrades');
  if (!wrap) return;
  wrap.addEventListener('click', function (e) {
    const cell = e.target.closest('[data-cal-day]');
    if (cell) showCalDay(cell.dataset.calDay);
  });

  renderCalendar();
}

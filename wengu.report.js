/* 温故 WenGu · 学习日报
 * 一天的统计、时间轴、圆环、生成图片与分享。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 学习日报：画成一张图片 ===================== */
const R = CFG.report;
let reportCanvas = null;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/* ---------- 某一天的汇总：学习 / 段数 / 打断 / 提醒 / 作业 / 玩耍 ---------- */
function statsOfDay(k) {
  // 正在进行的那段没结束，先不算进总账，单独一行显示
  const list = recordsOfDay(k).filter(function (r) { return !r.live; });
  const study = list.filter(function (r) { return r.key === 'study'; });

  let habits = 0;
  let praise = 0;
  study.forEach(function (r) {
    if (!r.habits) return;
    Object.keys(r.habits).forEach(function (key) {
      const n = safeNum(r.habits[key], 0);
      // 好习惯算「夸」，坏习惯算「提醒」，分开记
      if (isGoodHabit(key)) praise += n;
      else habits += n;
    });
  });

  const hw = state.homework.filter(function (h) { return dayKey(h.at) === k; });

  return {
    studySec: sumBy(list, 'study'),
    coachSec: list.filter(function (r) { return r.coach; })
      .reduce(function (sum, r) { return sum + r.seconds; }, 0),
    segs: study.length,
    interrupts: list.filter(function (r) { return r.key === TOILET_KEY && r.interrupt === true; }).length,
    habits: habits,
    praise: praise,
    hwDone: hw.filter(function (h) { return h.status === 'done'; }).length,
    hwAll: hw.length,
    playSec: sumBy(list, 'play')
  };
}

function todayStats() { return statsOfDay(todayKey()); }

function renderStats() {
  const box = document.getElementById('stats');
  if (!box) return;

  const s = statsOfDay(dayPick);
  const cells = [
    { label: T.statsStudy, value: s.studySec > 0 ? fmtDur(s.studySec) : T.statsNone },
    { label: T.statsSegs, value: s.segs > 0 ? tpl(T.statsSegUnit, { n: s.segs }) : T.statsNone },
    { label: T.statsPlay, value: s.playSec > 0 ? fmtDur(s.playSec) : T.statsNone },
    { label: T.statsCoach, value: s.coachSec > 0 ? fmtDur(s.coachSec) : T.statsNone },
    { label: T.statsBreak, value: s.interrupts > 0 ? tpl(T.statsTimes, { n: s.interrupts }) : T.statsNone, hot: s.interrupts > 0 },
    { label: T.statsHabit, value: s.habits > 0 ? tpl(T.statsTimes, { n: s.habits }) : T.statsNone, hot: s.habits > 0 },
    { label: T.statsPraise, value: s.praise > 0 ? tpl(T.statsTimes, { n: s.praise }) : T.statsNone, good: s.praise > 0 },
    { label: T.statsHw, value: s.hwAll > 0 ? s.hwDone + '/' + s.hwAll : T.statsNone, good: s.hwAll > 0 && s.hwDone === s.hwAll }
  ];

  box.innerHTML = cells.map(function (c) {
    const cls = 'stat' + (c.hot ? ' hot' : '') + (c.good ? ' good' : '');
    return '<div class="' + cls + '">' +
      '<span class="stat-label">' + esc(c.label) + '</span>' +
      '<span class="stat-value">' + esc(c.value) + '</span>' +
    '</div>';
  }).join('');

  renderTimeline();
}

/* 时间轴上点了哪一类活动就只看哪一类；换一天自动复位 */
let tlFocusKey = '';
let tlFocusDay = '';

function tlFocusOf() {
  return tlFocusDay === dayPick ? tlFocusKey : '';
}

function setTlFocus(key) {
  const cur = tlFocusOf();
  tlFocusKey = cur === key ? '' : key;
  tlFocusDay = dayPick;
  renderStats();   // 里面会重画时间轴，高亮跟着变
  renderList();
}

function initTimeline() {
  const bar = document.getElementById('tlBar');
  const legend = document.getElementById('tlLegend');

  const pick = function (e) {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const k = el.dataset.act;
    if (k === 'study') return;   // 学习本来就一直显示，点了没意义
    setTlFocus(k);
  };

  if (bar) bar.addEventListener('click', pick);
  if (legend) legend.addEventListener('click', pick);
}

/* 时间轴：把当天的记录按时间铺在一条横杠上，色块 = 一段，图例 = 各活动 */
function renderTimeline() {
  const wrap = document.getElementById('tlWrap');
  const bar = document.getElementById('tlBar');
  const axis = document.getElementById('tlAxis');
  const legend = document.getElementById('tlLegend');
  if (!wrap || !bar || !axis || !legend) return;

  const list = recordsOfDay(dayPick);
  if (!list.length) { wrap.hidden = true; bar.innerHTML = ''; axis.innerHTML = ''; legend.innerHTML = ''; return; }
  wrap.hidden = false;

  // 轴范围：当天最早一段到最晚一段，整点向外取整，至少撑开 2 小时
  let a = list[0].start;
  let b = list[0].end || list[0].start;
  list.forEach(function (r) { if (r.start < a) a = r.start; if (r.end > b) b = r.end; });
  const h0 = new Date(a); h0.setMinutes(0, 0, 0);
  let t0 = h0.getTime();
  const h1 = new Date(b); h1.setMinutes(0, 0, 0);
  let t1 = h1.getTime() + 3600000;
  if (t1 - t0 < 7200000) { t1 = t0 + 7200000; }
  const span = t1 - t0;

  const pct = function (v) { return Math.max(0, Math.min(100, (v - t0) / span * 100)); };

  // 色块：按活动色，学习块用渐变紫粉，和日报一致；点一下只看这一类
  const focus = tlFocusOf();
  const segs = list.map(function (r) {
    const meta = ALL[r.key] || null;
    const color = meta ? meta.main : CFG.palette.fallback;
    const left = pct(r.start);
    const right = pct(r.end > r.start ? r.end : r.start + 1000);
    const w = Math.max(0.5, right - left);
    const label = (meta ? meta.label : r.key) + (r.name ? '·' + r.name : '');
    const tip = label + ' ' + fmtHM(r.start) + '–' + fmtHM(r.end) + ' ' + fmtDur(r.seconds);
    return '<span class="tl-seg" data-act="' + esc(r.key) + '"' + (focus === r.key ? ' data-on="1"' : '') +
      ' style="left:' + left.toFixed(2) + '%;width:' + w.toFixed(2) + '%;background:' + color + '" title="' + esc(tip) + '"></span>';
  });
  bar.innerHTML = segs.join('');

  // 刻度：跨度大就每 2 小时一格，小就每小时
  const stepH = span > 6 * 3600000 ? 2 : 1;
  const ticks = [];
  const d = new Date(t0);
  while (d.getTime() <= t1) {
    const hh = d.getHours();
    if (hh % stepH === 0) {
      const p = pct(d.getTime());
      if (p >= 0 && p <= 100) ticks.push('<span class="tl-tick" style="left:' + p.toFixed(2) + '%">' + (hh < 10 ? '0' + hh : hh) + '</span>');
    }
    d.setHours(d.getHours() + 1);
  }
  axis.innerHTML = ticks.join('');

  // 图例：当天出现过的活动，按时长从多到少取前 4 个；点一个就只看它
  const acc = {};
  list.forEach(function (r) {
    const meta = ALL[r.key] || null;
    const k = r.key;
    if (!acc[k]) acc[k] = { key: k, label: meta ? meta.label : k, color: meta ? meta.main : CFG.palette.fallback, sec: 0 };
    acc[k].sec += r.seconds;
  });
  legend.innerHTML = Object.keys(acc).map(function (k) { return acc[k]; })
    .sort(function (x, y) { return y.sec - x.sec; })
    .slice(0, 4)
    .map(function (x) {
      return '<button type="button" class="tl-lg" data-act="' + esc(x.key) + '"' +
        (focus === x.key ? ' data-on="1"' : '') + '>' +
        '<i style="background:' + x.color + '"></i>' + esc(x.label) + ' ' + esc(fmtDur(x.sec)) + '</button>';
    }).join('');
}

/* 把某一天的记录按「活动 / 学习名称」合并成条目，再从长到短排 */
function groupDay(k) {
  const groups = {};
  let total = 0;

  recordsOfDay(k).filter(function (r) { return !r.live; }).forEach(function (r) {
    const isStudy = r.key === 'study' && !!r.name;
    const key = isStudy ? 'study:' + r.name : r.key;

    if (!groups[key]) {
      const meta = isStudy ? null : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback });
      groups[key] = {
        label: isStudy ? r.name : meta.label,
        color: isStudy ? CFG.palette.study[0] : meta.main,
        sec: 0,
        study: isStudy
      };
    }
    groups[key].sec += r.seconds;
    total += r.seconds;
  });

  const items = Object.keys(groups).map(function (k) { return groups[k]; })
    .sort(function (a, b) { return b.sec - a.sec; });

  // 不同的学习内容用不同的蓝色系，避免混成一片
  let si = 0;
  items.forEach(function (it) {
    if (it.study) { it.color = CFG.palette.study[si % CFG.palette.study.length]; si++; }
  });

  return { items: items, total: total };
}

/* ---------- 日报用的圆环：slices = [{sec, color}]，占比按秒算 ---------- */
function drawDonut(ctx, cx, cy, r, hole, slices) {
  const total = slices.reduce(function (s, x) { return s + x.sec; }, 0);

  if (total <= 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = CFG.palette.empty;
    ctx.fill();
  } else {
    let a0 = -Math.PI / 2;
    slices.forEach(function (s) {
      if (s.sec <= 0) return;
      const a1 = a0 + (s.sec / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.fill();
      a0 = a1;
    });
  }

  if (hole > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, hole, 0, Math.PI * 2);
    ctx.fillStyle = CFG.palette.white;
    ctx.fill();
  }

  return total;
}

/* 当天第一条几点开始、到几点收工：记了睡觉就用睡觉那一刻，否则用最后一条的结束 */
function daySpan(k) {
  const list = recordsOfDay(k);
  if (!list.length) return null;

  let start = Infinity;
  let end = -Infinity;
  let sleep = 0;

  list.forEach(function (r) {
    start = Math.min(start, r.start);
    end = Math.max(end, r.end);
    if (r.key === 'sleep') sleep = sleep ? Math.min(sleep, r.start) : r.start;
  });

  return { start: start, end: sleep || end };
}

/** 把「奖励与惩罚」拆成两组：kind 是 bad 的算惩罚，其余算奖励（老数据没有 kind，按新增默认值算奖励） */
function splitRewardNotes(notes) {
  const good = [];
  const bad = [];
  (notes || []).forEach(function (n) {
    if (!n) return;
    if (n.kind === 'bad') bad.push(n);
    else good.push(n);
  });
  return { good: good, bad: bad };
}

/* 日报看的是哪一天：默认今天，弹窗里可以往前翻到任意一天 */
let reportDay = '';

/** k 往前 / 往后挪 n 天，返回 YYYY-MM-DD */
function shiftDayKey(k, n) {
  const d = new Date(k + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dayKey(d.getTime());
}

function buildReport(day) {
  const k = day || todayKey();
  const grouped = groupDay(k);
  const items = grouped.items;
  const total = grouped.total;

  if (!items.length) {
    items.push({ label: T.reportEmpty, color: CFG.palette.empty, sec: 0 });
  }

  const P = R.pie;
  const D = P.donut;
  const L = P.legend;
  const cols = Math.max(1, safeNum(L.cols, 2));
  const keep = Math.max(2, safeNum(L.maxRows, 6));

  const studyItems = items.filter(function (it) { return it.study && it.sec > 0; });
  const studySec = studyItems.reduce(function (s, it) { return s + it.sec; }, 0);
  const others = items.filter(function (it) { return !it.study && it.sec > 0; });

  // 一张饼放不下太多块，尾巴并成「其他 N 项」
  const cap = function (list, n) {
    if (list.length <= n) return list.slice();
    const rest = list.slice(n - 1);
    return list.slice(0, n - 1).concat([{
      label: tpl(T.reportMore, { n: rest.length }),
      color: CFG.palette.empty,
      sec: rest.reduce(function (s, it) { return s + it.sec; }, 0)
    }]);
  };

  // 左饼：学习算一整块，其他活动一项一项列出来；右饼：学习拆到每个任务
  const listA = [{ label: T.reportLearn, color: CFG.palette.study[0], sec: studySec }]
    .concat(cap(others, keep - 1));
  const listB = cap(studyItems, keep);

  const W = R.width;
  const gap = safeNum(P.gap, 28);
  const inner = W - R.padX * 2;
  const cardW = (inner - gap) / 2;

  const pieBlock = safeNum(D.top, 30) + D.r * 2;
  const rowsA = Math.ceil(listA.length / cols);
  const rowsB = Math.max(1, Math.ceil(listB.length / cols));

  // 最上面一条：这一天的考试 + 奖励与惩罚（两栏并排），饼图整体往下让位
  const NR = R.notes;
  const examNotes = state.notes.filter(function (n) {
    return n.type === 'exam' && dayKey(n.at) === k;
  }).sort(function (a, b) { return a.at - b.at; });
  const rewardNotes = state.notes.filter(function (n) {
    return n.type === 'reward' && dayKey(n.at) === k;
  }).sort(function (a, b) { return a.at - b.at; });

  const noteRows = Math.min(
    safeNum(NR.maxRows, 3),
    Math.max(1, examNotes.length, rewardNotes.length)
  );
  const noteCard = {
    top: R.cardTop,
    h: safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26) + safeNum(NR.titleGap, 22)
      + noteRows * safeNum(NR.rowH, 46) + safeNum(NR.padBottom, 32)
  };

  const pieCard = {
    top: noteCard.top + noteCard.h + gap,
    h: pieBlock + safeNum(L.top, 22) + Math.max(rowsA, rowsB) * L.rowH + safeNum(P.cardPadBottom, 24)
  };

  // 明细：学习当一个整体块参与排序，块里再列出各项任务
  const SROW = R.subRow;
  const blocks = [];
  if (studySec > 0) {
    const rows = [{ kind: 'main', label: T.reportLearn, color: CFG.palette.study[0], sec: studySec }];
    studyItems.forEach(function (it) {
      rows.push({ kind: 'sub', label: it.label, color: it.color, sec: it.sec });
    });
    blocks.push({ sec: studySec, rows: rows });
  }
  others.forEach(function (it) {
    blocks.push({ sec: it.sec, rows: [{ kind: 'main', label: it.label, color: it.color, sec: it.sec }] });
  });
  blocks.sort(function (a, b) { return b.sec - a.sec; });

  let detailH = 0;
  const detailRows = [];
  if (!blocks.length) {
    detailRows.push({ kind: 'main', label: T.reportEmpty, color: CFG.palette.empty, sec: 0 });
    detailH += R.rowH;
  }
  blocks.forEach(function (b, bi) {
    b.rows.forEach(function (row) {
      detailRows.push(row);
      detailH += row.kind === 'sub' ? safeNum(SROW.h, 62) : R.rowH;
    });
    // 块之间空一点，学习那一组和下面的活动不会糊在一起
    if (bi < blocks.length - 1) {
      const bh = safeNum(P.blockGap, 26);
      detailRows.push({ kind: 'gap', h: bh });
      detailH += bh;
    }
  });

  // 第三块：明细
  const cardC = {
    top: pieCard.top + pieCard.h + gap,
    h: safeNum(P.detailTop, 24) + R.row.top + detailH + safeNum(P.detailBottom, 24)
  };

  const H = cardC.top + cardC.h + R.footerSpace;

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  // 背景：品牌渐变
  const bg = ctx.createLinearGradient(0, 0, W * R.gradientFromX, H);
  CFG.palette.gradient.forEach(function (color, i) {
    bg.addColorStop(CFG.palette.gradientStops[i], color);
  });
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = CFG.palette.white;
  ctx.font = '800 ' + R.logo.size + 'px ' + R.font;
  ctx.fillText(CFG.brand.name, R.logo.x, R.logo.y);

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.brand + ')';
  ctx.font = '600 ' + R.brand.size + 'px ' + R.font;
  ctx.fillText(T.reportTitle, R.brand.x, R.brand.y);

  // 日期行写的是这张日报统计的那一天，不是生成图片的那一天
  const dayDate = new Date(k + 'T00:00:00');
  const dateLine = tpl(T.reportDateLine, {
    y: dayDate.getFullYear(),
    m: dayDate.getMonth() + 1,
    d: dayDate.getDate(),
    week: CFG.locale.weekShort[dayDate.getDay()]
  });
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.date + ')';
  ctx.font = '400 ' + R.date.size + 'px ' + R.font;
  ctx.fillText(dateLine, R.padX, R.date.y);

  // 顶部：这一天第一条几点开始、到几点收工（记了睡觉就写睡觉那一刻），不再写「今日累计」
  const sp = daySpan(k);
  const spanStr = sp ? fmtHM(sp.start) + ' – ' + fmtHM(sp.end) : T.dash;

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.today + ')';
  ctx.font = '400 ' + R.today.size + 'px ' + R.font;
  ctx.fillText(T.reportSpanLabel, R.padX, R.today.y);

  ctx.fillStyle = CFG.palette.white;
  ctx.font = '800 ' + R.total.size + 'px ' + R.font;
  ctx.fillText(spanStr, R.padX, R.total.y);

  // 一行小字：这一天几段、几次打断、几次提醒、作业完成情况
  const st = statsOfDay(k);
  const brief = tpl(T.reportBrief, {
    segs: st.segs,
    brk: st.interrupts,
    habit: st.habits,
    praise: st.praise,
    hw: st.hwAll > 0 ? st.hwDone + '/' + st.hwAll : T.statsNone
  });
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.date + ')';
  ctx.font = '400 ' + R.brief.size + 'px ' + R.font;
  ctx.fillText(fitText(ctx, brief, W - R.padX * 2), R.padX, R.brief.y);

  // 白卡片
  const drawCard = function (x, top, w, h) {
    ctx.save();
    ctx.shadowColor = R.shadow.color;
    ctx.shadowBlur = R.shadow.blur;
    ctx.shadowOffsetY = R.shadow.offsetY;
    ctx.fillStyle = CFG.palette.white;
    roundRect(ctx, x, top, w, h, R.cardRadius);
    ctx.fill();
    ctx.restore();
  };

  // 左边一张饼：上面圆环，下面两列图例（色点 + 名字 + 时长）
  const drawPieCard = function (x, list, emptyText) {
    drawCard(x, pieCard.top, cardW, pieCard.h);

    const cx = x + cardW / 2;
    const cy = pieCard.top + safeNum(D.top, 30) + D.r;

    if (!list.length) {
      ctx.beginPath();
      ctx.arc(cx, cy, D.r, 0, Math.PI * 2);
      ctx.fillStyle = CFG.palette.empty;
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '600 ' + safeNum(P.center.sub, 22) + 'px ' + R.font;
      ctx.fillText(emptyText, cx, cy + 8);
      ctx.textAlign = 'left';
      return;
    }

    drawDonut(ctx, cx, cy, D.r, D.hole, list.map(function (it) {
      return { sec: it.sec, color: it.color };
    }));

    const rows = Math.ceil(list.length / cols);
    const colGap = safeNum(L.colGap, 26);
    const colW = (cardW - safeNum(L.padX, 26) * 2 - colGap * (cols - 1)) / cols;

    list.forEach(function (it, i) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const lx = x + safeNum(L.padX, 26) + c * (colW + colGap);
      const ly = pieCard.top + pieBlock + safeNum(L.top, 22) + r * L.rowH;

      ctx.beginPath();
      ctx.arc(lx + L.dotR, ly - L.dotR - 1, L.dotR, 0, Math.PI * 2);
      ctx.fillStyle = it.color;
      ctx.fill();

      ctx.fillStyle = CFG.palette.ink;
      ctx.font = '600 ' + L.size + 'px ' + R.font;
      ctx.fillText(fitText(ctx, it.label, colW - L.dotR * 2 - L.dotGap - safeNum(L.valW, 74)),
        lx + L.dotR * 2 + L.dotGap, ly);

      ctx.textAlign = 'right';
      ctx.font = '700 ' + L.valSize + 'px ' + R.font;
      ctx.fillText(it.sec > 0 ? fmtDur(it.sec) : T.dash, lx + colW - 4, ly);
      ctx.textAlign = 'left';
    });
  };

  /* 奖励和惩罚分开：奖励写在前面用绿勾，惩罚排在后面用红叉加一条淡红底。
 * 没标过 kind 的老记录按奖励算（这正是新增时的默认值）。 */
  const sp14 = splitRewardNotes(rewardNotes);
  const goodNotes = sp14.good;
  const badNotes = sp14.bad;
  const rewardRows = goodNotes.map(function (n) { return { n: n, bad: false }; })
    .concat(badNotes.map(function (n) { return { n: n, bad: true }; }));

  // 最上面一条：左边这天的考试，右边这天的奖励与惩罚
  const drawNoteCard = function () {
    drawCard(R.padX, noteCard.top, inner, noteCard.h);

    const padX = safeNum(NR.padX, 44);
    const colGapN = safeNum(NR.colGap, 56);
    const colW = (inner - padX * 2 - colGapN) / 2;
    const titleY = noteCard.top + safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26);
    const listTop = noteCard.top + safeNum(NR.padTop, 36) + safeNum(NR.titleSize, 26) + safeNum(NR.titleGap, 22);
    const rowH = safeNum(NR.rowH, 46);
    const maxRows = safeNum(NR.maxRows, 3);

    const colsData = [{
      x: R.padX + padX,
      title: T.reportNotesExam,
      empty: T.reportNotesExamNone,
      rows: examNotes.map(function (n) {
        const sc = scoreText(n.extra);
        return { text: (n.name || T.dash) + (sc ? ' · ' + sc : ''), color: CFG.palette.study[0] };
      })
    }, {
      x: R.padX + padX + colW + colGapN,
      title: T.reportNotesReward,
      empty: T.reportNotesRewardNone,
      counts: { good: goodNotes.length, bad: badNotes.length },
      rows: rewardRows.map(function (r) {
        return {
          text: (r.bad ? '✗ ' : '✓ ') + (r.n.name || T.dash),
          color: r.bad ? CFG.palette.punish : CFG.palette.reward,
          bad: r.bad
        };
      })
    }];

    colsData.forEach(function (col) {
      ctx.fillStyle = 'rgba(43,35,80,0.55)';
      ctx.font = '700 ' + safeNum(NR.titleSize, 26) + 'px ' + R.font;
      ctx.fillText(col.title, col.x, titleY);

      // 标题右边挂一句「✓ 奖励几条 · ✗ 惩罚几条」，不用数就知道这天怎么样
      if (col.counts && (col.counts.good + col.counts.bad) > 0) {
        const small = Math.max(16, Math.round(safeNum(NR.titleSize, 26) * 0.72));
        let cx = col.x + ctx.measureText(col.title).width + 16;
        ctx.font = '700 ' + small + 'px ' + R.font;
        [['✓ ' + col.counts.good, CFG.palette.reward], ['✗ ' + col.counts.bad, CFG.palette.punish]]
          .forEach(function (pair) {
            const w = ctx.measureText(pair[0]).width;
            if (cx + w > col.x + colW) return;      // 放不下就不硬塞，宁可少写一句
            ctx.fillStyle = pair[1];
            ctx.fillText(pair[0], cx, titleY);
            cx += w + 12;
          });
        ctx.font = '700 ' + safeNum(NR.titleSize, 26) + 'px ' + R.font;
      }

      const list = col.rows.slice(0, maxRows);
      const rest = col.rows.length - list.length;

      if (!list.length) {
        ctx.fillStyle = 'rgba(43,35,80,0.42)';
        ctx.font = '400 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(col.empty, col.x, listTop + rowH * 0.5);
        return;
      }

      list.forEach(function (row, i) {
        const y = listTop + i * rowH + 24;

        // 惩罚整行垫一条淡红底：不用看符号，扫一眼就知道哪几条是挨说的
        if (row.bad) {
          ctx.fillStyle = CFG.palette.punishTint;
          roundRect(ctx, col.x - 12, y - rowH + 16, colW + 12, rowH - 6, 10);
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(col.x + safeNum(NR.dotR, 7), y - safeNum(NR.dotR, 7) - 2, safeNum(NR.dotR, 7), 0, Math.PI * 2);
        ctx.fillStyle = row.color;
        ctx.fill();

        ctx.fillStyle = CFG.palette.ink;
        ctx.font = '600 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(fitText(ctx, row.text, colW - 30), col.x + 26, y);
      });

      if (rest > 0) {
        ctx.fillStyle = 'rgba(43,35,80,0.42)';
        ctx.font = '400 ' + safeNum(NR.size, 26) + 'px ' + R.font;
        ctx.fillText(tpl(T.reportNotesMore, { n: rest }), col.x + 26, listTop + list.length * rowH + 24);
      }
    });
  };

  drawNoteCard();

  // 第一排：左「学习 + 各项活动」，右「学习内容」
  drawPieCard(R.padX, listA, T.reportEmpty);
  drawPieCard(R.padX + cardW + gap, listB, T.reportNoStudy);

  // 第三块：明细
  drawCard(R.padX, cardC.top, inner, cardC.h);

  const baseX = R.padX + R.detail.inset;
  const barX = baseX + R.bar.x;
  const barMaxW = inner - R.bar.x - R.bar.rightReserve;
  const maxSec = Math.max.apply(null, blocks.map(function (b) { return b.sec; }).concat([1]));

  let rowY = cardC.top + safeNum(P.detailTop, 24) + R.row.top;

  detailRows.forEach(function (it) {
    const y = rowY;
    const isSub = it.kind === 'sub';

    if (it.kind === 'gap') {
      rowY += safeNum(it.h, 26);
      return;
    }

    if (isSub) {
      // 学习下面拆出来的那几项：缩进、字小一号、细条，一眼看出是子项
      const sx = baseX + safeNum(SROW.inset, 30);

      ctx.beginPath();
      ctx.arc(sx, y + R.dot.dy, safeNum(SROW.dot, 6), 0, Math.PI * 2);
      ctx.fillStyle = it.color;
      ctx.fill();

      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '600 ' + safeNum(SROW.size, 26) + 'px ' + R.font;
      ctx.fillText(fitText(ctx, it.label, R.label.maxW), sx + safeNum(SROW.inset, 30), y);

      ctx.fillStyle = CFG.palette.track;
      roundRect(ctx, barX, y + safeNum(SROW.barTop, -18), barMaxW, safeNum(SROW.barH, 8), 4);
      ctx.fill();

      ctx.fillStyle = it.color;
      roundRect(ctx, barX, y + safeNum(SROW.barTop, -18),
        Math.max(R.bar.minW, barMaxW * (it.sec / maxSec)), safeNum(SROW.barH, 8), 4);
      ctx.fill();

      ctx.fillStyle = CFG.palette.fallback;
      ctx.font = '700 ' + safeNum(SROW.valSize, 26) + 'px ' + R.font;
      ctx.textAlign = 'right';
      ctx.fillText(fmtDur(it.sec), W - R.padX - R.value.rightPad, y);
      ctx.textAlign = 'left';

      rowY += safeNum(SROW.h, 62);
      return;
    }

    ctx.beginPath();
    ctx.arc(baseX + R.dot.dx, y + R.dot.dy, R.dot.r, 0, Math.PI * 2);
    ctx.fillStyle = it.color;
    ctx.fill();

    ctx.fillStyle = CFG.palette.ink;
    ctx.font = '600 ' + R.label.size + 'px ' + R.font;
    ctx.fillText(fitText(ctx, it.label, R.label.maxW), baseX + R.label.x, y);

    ctx.fillStyle = CFG.palette.track;
    roundRect(ctx, barX, y + R.bar.top, barMaxW, R.bar.h, R.bar.r);
    ctx.fill();

    if (it.sec > 0) {
      ctx.fillStyle = it.color;
      roundRect(ctx, barX, y + R.bar.top, Math.max(R.bar.minW, barMaxW * (it.sec / maxSec)), R.bar.h, R.bar.r);
      ctx.fill();
    }

    ctx.fillStyle = CFG.palette.ink;
    ctx.font = '700 ' + R.value.size + 'px ' + R.font;
    ctx.textAlign = 'right';
    ctx.fillText(it.sec > 0 ? fmtDur(it.sec) : T.dash, W - R.padX - R.value.rightPad, y);
    ctx.textAlign = 'left';

    rowY += R.rowH;
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.slogan + ')';
  ctx.font = '400 ' + R.slogan.size + 'px ' + R.font;
  ctx.fillText(T.reportSlogan, W / 2, H - R.slogan.bottom);

  ctx.fillStyle = 'rgba(255,255,255,' + R.alpha.footer + ')';
  ctx.font = '400 ' + R.footer.size + 'px ' + R.font;
  ctx.fillText(tpl(T.reportFooter, { time: fmtHM(Date.now()) }), W / 2, H - R.footer.bottom);
  ctx.textAlign = 'left';

  return cv;
}

/** 打开日报：不传日期就看今天；传了就按那一天画（历史日报） */
function openReport(day) {
  const want = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
  reportDay = want || todayKey();
  if (reportDay > todayKey()) reportDay = todayKey();   // 不能看未来

  syncReportDateUI();
  drawReport();
  document.getElementById('report').classList.add('open');
}

/** 按 reportDay 重画那张图 */
function drawReport() {
  const cv = buildReport(reportDay);
  if (!cv) {
    toast(T.reportNoCanvas);
    return false;
  }
  reportCanvas = cv;
  document.getElementById('reportImg').src = cv.toDataURL(R.mime);
  return true;
}

function setReportDay(day) {
  reportDay = day || todayKey();
  if (reportDay > todayKey()) reportDay = todayKey();
  syncReportDateUI();
  drawReport();
}

/** 把日期控件对齐到 reportDay：今天之后的「后一天」点不动 */
function syncReportDateUI() {
  const inp = document.getElementById('reportDate');
  if (inp && inp.value !== reportDay) inp.value = reportDay;
  const nx = document.getElementById('reportNext');
  if (nx) nx.disabled = reportDay >= todayKey();
  const td = document.getElementById('reportToday');
  if (td) td.disabled = reportDay === todayKey();
}

function initReportDate() {
  const inp = document.getElementById('reportDate');
  if (inp) {
    inp.addEventListener('change', function () {
      setReportDay(inp.value || todayKey());
    });
  }
  const prev = document.getElementById('reportPrev');
  if (prev) prev.addEventListener('click', function () { setReportDay(shiftDayKey(reportDay || todayKey(), -1)); });
  const next = document.getElementById('reportNext');
  if (next) next.addEventListener('click', function () {
    if (reportDay >= todayKey()) return;
    setReportDay(shiftDayKey(reportDay, 1));
  });
  const td = document.getElementById('reportToday');
  if (td) td.addEventListener('click', function () { setReportDay(todayKey()); });
}

function closeReport() {
  document.getElementById('report').classList.remove('open');
}

/* 统一出口：能弹系统分享面板就走面板（里面就有隔空投送 / 微信 / 邮件 / 存到文件），
 * 弹不出来就老老实实下载到本地。手机上要 https 才有分享面板，本机 127.0.0.1 也算。
 */
function canShareFiles() {
  return !!(navigator.canShare && typeof navigator.share === 'function');
}

async function shareBlob(blob, name, title) {
  if (!canShareFiles()) return false;
  let file = null;
  try {
    file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  } catch (e) { return false; }
  if (!navigator.canShare({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file], title: title || name });
    return true;
  } catch (e) {
    return !!(e && e.name === 'AbortError');   // 自己按了取消，也算走通了
  }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function saveReport() {
  if (!reportCanvas) return;
  downloadBlob(dataUrlToBlob(reportCanvas.toDataURL(R.mime)), T.reportPrefix + (reportDay || todayKey()) + T.imageExt);
}

function dataUrlToBlob(url) {
  const parts = String(url).split(',');
  const head = parts[0] || '';
  const bin = atob(parts[1] || '');
  const mime = (head.match(/:(.*?);/) || [])[1] || R.mime;
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: mime });
}

async function shareReport() {
  if (!reportCanvas) return;
  try {
    const blob = dataUrlToBlob(reportCanvas.toDataURL(R.mime));
    if (await shareBlob(blob, T.reportFile, T.reportShareTitle)) return;
  } catch (e) { /* 走下载 */ }
  saveReport();
}

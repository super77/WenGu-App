/* 温故 WenGu · 学习记录
 * 按轮分段的计时、当前状态卡、今日汇总、记录列表。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
const ROUND_GAP_MS = 5 * 60 * 1000;

function studyRounds(k, now) {
  const at = now || Date.now();
  const all = recordsOfDay(k).slice().sort(function (a, b) { return a.start - b.start; });
  const rounds = [];
  let cur = null;
  let lastStudyEnd = 0;

  function pushRound() {
    cur = { items: [], sec: 0, byName: {} };
    rounds.push(cur);
  }

  function addPart(name, sec, running) {
    cur.sec += sec;
    const hit = cur.byName[name];
    if (hit) {
      hit.sec += sec;
      hit.running = hit.running || running;
      return;
    }
    const one = { name: name, sec: sec, running: running };
    cur.byName[name] = one;
    cur.items.push(one);
  }

  function newRound(startAt) {
    // 上一段学完之后空出来的时间：够 5 分钟就是新的一轮（歇得久，空出来的时间自然就长）
    const gap = lastStudyEnd ? startAt - lastStudyEnd : 0;
    return !cur || gap > ROUND_GAP_MS;
  }

  all.forEach(function (r) {
    // 休息、吃饭、上厕所都只有一件事：把时间空出来
    if (r.key !== 'study') return;
    // recordsOfDay 会把「正在学的那一段」接在末尾，下面单独并一次，这里跳过免得算两遍
    if (r.live) return;

    if (newRound(r.start)) pushRound();
    addPart(r.name || '', r.seconds, false);
    lastStudyEnd = r.end;
  });

  // 正在学的这一段并进去；休息中就不加，只留已经学完的
  const f = state.focus;
  if (f && f.phase === 'work') {
    if (newRound(f.start)) pushRound();
    addPart(f.name || '', Math.max(0, Math.floor((at - f.start) / 1000)), true);
  }

  return rounds;
}

/* 本轮都发生了什么：各段学习 + 中间那些短暂的休息，按时间从近到远排。
   两段学习之间空了 5 分钟以上就算上一轮，所以能进来的休息一定是短歇 */
function roundRows(now) {
  const at = now || Date.now();
  const all = recordsOfDay(todayKey());
  const study = all.filter(function (r) { return r.key === 'study'; });
  if (!study.length) return [];

  // 从最近一段往回走，碰上 5 分钟以上的空档就停：那就是本轮的起点
  let first = study.length - 1;
  for (let i = study.length - 1; i > 0; i--) {
    if (study[i].start - study[i - 1].end > ROUND_GAP_MS) break;
    first = i - 1;
  }
  const from = study[first].start;

  const rows = [];
  study.slice(first).forEach(function (r) {
    rows.push({
      kind: 'study',
      start: r.start,
      name: r.name || '',
      sec: r.seconds,
      est: r.live ? safeNum(state.focus && state.focus.est, 0) : safeNum(r.est, 0),
      live: !!r.live
    });
  });

  all.forEach(function (r) {
    if (r.key !== 'break' && r.key !== TOILET_KEY) return;
    if (r.start < from || r.start > at) return;
    const act = r.key === 'break' ? null : ALL[r.key];
    rows.push({
      kind: 'rest',
      start: r.start,
      sec: r.seconds,
      ico: r.key === 'break' ? '🛋️' : ((act && act.ico) || '🚻'),
      label: r.key === 'break' ? T.restLabel : ((act && act.label) || T.curToilet)
    });
  });

  rows.sort(function (a, b) { return b.start - a.start; });
  return rows;
}

/* 今天学了几轮（正在学的这轮也算） */
function roundCountToday(now) {
  return studyRounds(todayKey(), now).length;
}

/* 明细表格展开 / 收起 */
function setPartsOpen(v) {
  partsOpen = !!v;
  try { localStorage.setItem(PARTS_KEY, partsOpen ? '1' : '0'); } catch (e) {}
  renderParts();
}

/* 清单：第一轮的内容放一起、第二轮放一起，正在学的那项跟着秒走 */
function renderParts(rounds) {
  const box = document.getElementById('partList');
  const wrap = document.getElementById('partsBox');
  if (!box || !wrap) return;

  const list = rounds || studyRounds(todayKey());
  const btn = document.getElementById('partsToggle');

  // 明细是回看用的，跟此刻在学还是在吃晚饭没关系，一直摆在这儿
  if (!list.length) {
    wrap.hidden = true;
    box.hidden = true;
    if (box.innerHTML) box.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  box.hidden = !partsOpen;
  if (btn) btn.setAttribute('aria-expanded', partsOpen ? 'true' : 'false');

  if (!partsOpen) return;    // 收着的时候不用重画表格

  box.innerHTML =
    '<div class="parts-head">' +
      '<span>' + esc(T.partColTask) + '</span>' +
      '<span>' + esc(T.partColTime) + '</span>' +
    '</div>' +
    list.map(function (rd, ri) {
      const rows = rd.items.map(function (p, i) {
        const est = p.running && state.focus ? safeNum(state.focus.est, 0) : 0;
        const times = p.running && state.focus ? safeNum(state.focus.part, 1) : 0;
        return '<div class="part-row' + (p.running ? ' on' : '') + '">' +
          '<span class="part-name">' + esc(p.name || T.partNoName) +
            (p.running ? '<span class="part-live">' + esc(T.partLive) + '</span>' : '') +
            (times > 1 ? '<span class="part-times">' + esc(tpl(T.partTimes, { n: times })) + '</span>' : '') +
            (est ? '<span class="part-est">' + esc(tpl(T.partEst, { n: est })) + '</span>' : '') +
          '</span>' +
          '<span class="part-dur">' + esc(fmtClock(p.sec)) + '</span>' +
        '</div>';
      }).join('');

      return '<div class="round">' +
        '<div class="round-head">' +
          '<span class="round-title">' + esc(tpl(T.roundHead, { n: ri + 1 })) + '</span>' +
          '<span class="round-sum">' + esc(fmtDur(rd.sec)) + '</span>' +
        '</div>' + rows +
      '</div>';
    }).join('');
}

/* 当前状态区：一层是学习整体（第几次、这一轮多久、今日学习），二层是在学哪一项 */
/* 今天休息了多少：除了学习，其余时间都算休息——做事、休息、发呆、什么都没干都算
   算法：从今天第一件事发生到现在，减掉学习的那部分 */
function restSecToday(now) {
  const at = now || Date.now();
  const list = todayRecords();

  let first = 0;
  const spans = [];

  list.forEach(function (r) {
    if (!first || r.start < first) first = r.start;
    if (r.key !== 'study') return;
    const a = r.start;
    const b = Math.min(r.start + (r.seconds || 0) * 1000, at);
    if (b > a) spans.push([a, b]);
  });

  const f = state.focus;
  if (f) {
    if (!first || f.start < first) first = f.start;
    if (f.phase === 'work' && at > f.start) spans.push([f.start, at]);
  }
  if (state.running && (!first || state.running.start < first)) first = state.running.start;

  if (!first) return 0;

  /* 学习段可能重叠（比如两个标签页同时计时）：取并集，别重复扣 */
  spans.sort(function (x, y) { return x[0] - y[0]; });
  let studied = 0;
  let s = 0;
  let e = 0;
  spans.forEach(function (p) {
    if (!e) { s = p[0]; e = p[1]; return; }
    if (p[0] > e) { studied += e - s; s = p[0]; e = p[1]; }
    else if (p[1] > e) e = p[1];
  });
  if (e) studied += e - s;

  return Math.max(0, (at - first - studied) / 1000);
}

/* 今天最后一件事什么时候结束的：空闲的休息钟从这里开始走 */
function lastRecordEnd() {
  let end = 0;
  todayRecords().forEach(function (r) { if (r.end > end) end = r.end; });
  return end;
}

function renderCurStatus(rounds, todaySec) {
  const box = document.getElementById('curStatus');
  if (!box) return;

  // 跟学习卡同一套渐变：从学习卡的 grad 取色，只设一次
  if (!box.dataset.grad) {
    const st = BTNS.filter(function (a) { return a.pomodoro && a.grad; })[0];
    if (st) {
      box.style.setProperty('--ga', st.grad[0]);
      box.style.setProperty('--gb', st.grad[1]);
    }
    box.dataset.grad = '1';
  }

  const f = state.focus;
  const list = rounds || studyRounds(todayKey());
  const act = state.running
    ? BTNS.filter(function (a) { return a.key === state.running.key; })[0]
    : null;
  const studyAct = BTNS.filter(function (a) { return a.pomodoro; })[0];

  if (!list.length && !f && !act) {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  /* 第一层：现在在做的事 + 右边一句关键数字（离歇眼睛几分 / 已歇多久 / 已用多久） */
  const lv1 = document.getElementById('curLv1');
  const hasStudy = list.length > 0 || !!f;
  const runningAct = state.running ? (ALL[state.running.key] || null) : null;

  if (lv1) lv1.hidden = !hasStudy && !runningAct;

  const icoEl = document.getElementById('curIco');
  const nameEl = document.getElementById('curStudy');
  const restEl = document.getElementById('curRest');
  const segNowEl = document.getElementById('curSegNow');
  // 右边这块平时是白字，只有「本轮学习时间」会带颜色（正常绿、超 25 分红），先清掉
  restEl.classList.remove('ok', 'over');
  // 本段计时只在真在学的时候出现，其余状态先收起来
  if (segNowEl) { segNowEl.hidden = true; segNowEl.textContent = ''; }

  if (runningAct) {
    // 吃晚饭、上厕所这些：只写活动名 + 这一趟已经多久
    const elapsed = Math.max(0, Math.floor((Date.now() - state.running.start) / 1000));
    icoEl.textContent = runningAct.ico;
    nameEl.textContent = runningAct.label;
    restEl.textContent = tpl(T.curActUsed, { clock: fmtClock(elapsed) });
  } else if (f && f.phase === 'break') {
    // 停下学习在休息：右边写已经歇了多久
    const elapsed = Math.max(0, Math.floor((Date.now() - f.start) / 1000));
    const cap = safeNum(CFG.timing.restMaxMin, 30) * 60;
    icoEl.textContent = '🛋️';
    nameEl.textContent = T.restLabel;
    restEl.textContent = tpl(T.curRestGo, { clock: fmtClock(Math.min(elapsed, cap)) }) +
      (elapsed >= cap ? ' · ' + T.curRestOver : '');
  } else if (!f && !state.running && hasStudy) {
    // 手上没有任何在跑的事：也是在休息，从上一件事结束起算
    const from = lastRecordEnd() || Date.now();
    const elapsed = Math.max(0, Math.floor((Date.now() - from) / 1000));
    icoEl.textContent = '🛋️';
    nameEl.textContent = T.restLabel;
    restEl.textContent = tpl(T.curRestGo, { clock: fmtClock(elapsed) });
  } else if (studyAct) {
    // 学习中：左边「学习 · 作业名」，右边「本轮已学 N 分」——正常绿字，超过 25 分钟红字
    icoEl.textContent = studyAct.ico;
    nameEl.textContent = (f && f.name) ? tpl(T.curLearnHead, { name: f.name }) : studyAct.label;
    const roundSec = roundStudySec();
    restEl.textContent = tpl(T.curRoundTime, { dur: fmtClock(roundSec) });
    restEl.classList.add(roundSec > EYE_RED_SEC ? 'over' : 'ok');
  }

  /* 第二层：本轮做的各段 + 中间的短歇（每段自己用时 + 比预计快还是慢），正在进行的排最前 */
  const lv2 = document.getElementById('curLv2');
  const tasksBox = document.getElementById('curTasks');
  const studying = !!f && f.phase === 'work';

  if (lv2 && tasksBox && studying) {
    const at = Date.now();

    // 只列「本轮」发生过的事：正在学的排最前，其余按时间从近到远（昨天上午学的不混进来）
    const runs = roundRows(at);
    const rows = runs.slice(0, 6);         // 行数太多只留最近 6 行，不滚动
    const todayStat = todayStatByName(at); // 每项今天几次、一共多久，都塞在时长后面那颗胶囊里

    // 段号只给学习行：本轮最早的算第 1 段，休息行不编号
    const noOf = new Map();
    runs.filter(function (r) { return r.kind === 'study'; })
      .slice().reverse()
      .forEach(function (r, i) { noOf.set(r, i + 1); });

    lv2.hidden = false;
    const html = rows.map(function (r) {
      // 短歇那几行：一个图标 + 休息/上厕所 + 歇了多久，不带段号和今天胶囊
      if (r.kind === 'rest') {
        return '<div class="cur-task-row rest">' +
          '<span class="cur-seg-no">' + esc(r.ico) + '</span>' +
          '<span class="cur-seg-name">' + esc(r.label) + '</span>' +
          '<span class="cur-seg-dur">' + esc(fmtClock(r.sec)) + '</span>' +
        '</div>';
      }

      // 设过预计就算「还剩多少」，超了就报超时多久，一律 mm:ss
      const leftSec = r.est > 0 ? Math.round(r.est * 60) - r.sec : 0;
      let tag = '';
      if (r.est > 0 && leftSec > 0) {
        tag = '<span class="cur-seg-tag fast">' + esc(tpl(T.curSegLeft, { dur: fmtClock(leftSec) })) + '</span>';
      } else if (r.est > 0 && leftSec < 0) {
        tag = '<span class="cur-seg-tag slow">' + esc(tpl(T.curSegOver, { dur: fmtClock(-leftSec) })) + '</span>';
      }
      const nameKey = (r.name || '').trim();
      const stat = todayStat[nameKey] || { sec: r.sec, times: 1 };
      return '<div class="cur-task-row' + (r.live ? ' on' : '') + '">' +
        '<span class="cur-seg-no">' + esc(tpl(T.curSegNo, { n: noOf.get(r) || 1 })) + '</span>' +
        '<span class="cur-seg-name">' + esc(nameKey || T.partNoName) + '</span>' +
        '<span class="cur-seg-dur">' + esc(fmtClock(r.sec)) + '</span>' +
        '<span class="cur-seg-today">' + esc(tpl(T.curSegToday, { n: stat.times, dur: fmtClock(stat.sec) })) + '</span>' +
        tag +
      '</div>';
    }).join('');

    // 秒针每 0.5 秒跑一次，内容没变就别重排 DOM
    if (tasksBox.__html !== html) {
      tasksBox.innerHTML = html;
      tasksBox.__html = html;
    }

    // 右上角：这一段正在走的钟（「本轮已学」是整轮加起来，两个一起看才对得上）
    if (segNowEl) {
      const liveRow = runs.filter(function (r) { return r.live; })[0];
      const liveSec = liveRow ? liveRow.sec : 0;
      segNowEl.hidden = !(liveSec > 0);
      const txt = liveSec > 0 ? fmtClock(liveSec) : '';
      if (segNowEl.textContent !== txt) segNowEl.textContent = txt;
    }

  } else if (lv2) {
    lv2.hidden = true;
  }

  const stop = document.getElementById('curStop');
  // 学习用「完成」，休息用「结束休息」，这颗只留给别的活动
  if (stop) stop.hidden = !state.running;
}

/* 今天每一项花了多久、学了几次（各轮都算，正在学的这段也算一次） */
function todayStatByName(now) {
  const out = {};
  recordsOfDay(todayKey()).forEach(function (r) {
    if (r.key !== 'study') return;
    const k = (r.name || '').trim();
    if (!k) return;
    const one = out[k] || (out[k] = { sec: 0, times: 0 });
    // recordsOfDay 把正在学的那段接在末尾，秒数是现算的
    one.sec += Math.max(0, r.seconds || 0);
    one.times += 1;
  });
  return out;
}

/* 这一轮已经学了多久（秒，含正在学的这一段）；轮次和明细里的段号是同一套规则，歇够 5 分钟才归零 */
function roundStudySec(now) {
  const list = studyRounds(todayKey(), now);
  const last = list.length ? list[list.length - 1] : null;
  return last ? Math.max(0, last.sec) : 0;
}

/* 离该歇眼睛还有几分钟：按连续坐着的时间往下跌，中间真休息过才重算 */
function sitLeftMin(now) {
  const at = now || Date.now();
  const capMin = safeNum(CFG.timing.restMaxMin, 30);
  let start = (state.focus && state.focus.phase === 'work') ? state.focus.start : at;

  const today = recordsOfDay(todayKey()).slice().sort(function (a, b) { return a.start - b.start; });
  for (let i = today.length - 1; i >= 0; i--) {
    if (today[i].key !== 'study') break;   // 中间歇过（休息、吃饭），链子断在这儿
    start = today[i].start;
  }

  const used = Math.max(0, Math.floor((at - start) / 1000));
  return Math.max(0, Math.ceil((capMin * 60 - used) / 60));
}

/* 卡头下面那一条：今天到期该复习的几条，家长一眼看见，点一下直接去抽背 */
function syncStudyReview() {
  const b = document.getElementById('studyReview');
  if (!b) return;

  const n = kpAll().filter(function (p) { return kpIsDue(kpMastery(p.id)); }).length;
  b.hidden = n <= 0;
  if (n <= 0) return;

  const txt = tpl(T.studyReview, { n: n });
  if (b.textContent !== txt) b.textContent = txt;
}

function renderButtons() {
  const list = todayRecords();
  const now = Date.now();

  BTNS.forEach(function (a) {
    const btn = document.querySelector('.act[data-key="' + a.key + '"]');
    if (!btn) return;
    const sub = btn.querySelector('[data-sub]');
    const total = sumBy(list, a.key);

    if (a.pomodoro) {
      const rounds = studyRounds(todayKey(), now);

      // 今日学习综合时间：已结算的 + 这一段已经跑掉的（休息不算）
      let studySec = total;
      if (state.focus && state.focus.phase === 'work') {
        studySec += Math.max(0, Math.floor((now - state.focus.start) / 1000));
      }

      // 卡头这一行（第几次、这一轮多久、今日学习）都搬到「当前状态」区去了，
      // 这里只留卡片的选中态和预计时长回填
      btn.classList.toggle('active', !!state.focus);
      btn.classList.toggle('breaking', !!(state.focus && state.focus.phase === 'break'));
      syncStudyBtns();                  // 卡头按钮：没学「确定」，在学「完成」
      syncStudyReview();                // 卡头下面：今天该复习几条
      if (state.focus && typeof state.focus.est === 'number' && state.focus.est !== estDraft) {
        estDraft = state.focus.est;
      }
      syncEstOpts();

      renderParts(rounds);
      renderCurStatus(rounds, studySec);
      return;
    }

    const isRunning = state.running && state.running.key === a.key;
    let sec = total;

    if (isRunning) {
      sec += Math.floor((now - state.running.start) / 1000);
      btn.classList.add('active');
      sub.textContent = tpl(T.subMiniRunning, { clock: fmtClock(sec) });
    } else {
      btn.classList.remove('active');
      // 迷你按钮位置窄：没记录时就空着，不写「0 分」占地方
      sub.textContent = sec > 0 ? tpl(T.subMini, { dur: fmtDur(sec) }) : '';
    }
  });

  renderHabits();
}

/* 今日累计：放在记录卡标题下面，跟着记录一起看 */
function isTodayKey(k) { return k === todayKey(); }

function renderSummary() {
  const k = dayPick;
  const list = recordsOfDay(k);
  const now = Date.now();
  let total = 0;
  list.forEach(function (r) { total += r.seconds; });

  // 只有看今天时，正在进行的活动/专注才算进合计
  if (isTodayKey(k)) {
    if (state.running) {
      total += Math.floor((now - state.running.start) / 1000);
    }

    if (state.focus) {
      total += Math.max(0, Math.floor((now - state.focus.start) / 1000));
    }
  }

  document.getElementById('todayTotal').textContent =
    tpl(T.totalLine, { total: fmtDur(Math.round(total)), n: list.length });

  // 学习期间上厕所的次数：有才显示，没有就整行不占位
  const tip = document.getElementById('interruptTip');
  if (tip) {
    const n = isTodayKey(k) ? toiletInterruptsToday() : 0;
    tip.hidden = n === 0;
    tip.textContent = n ? tpl(T.interruptLine, { n: n }) : '';
  }

  // 日报只对今天生成；回头看历史时把按钮收起来
  const rep = document.getElementById('reportBtn');
  if (rep) rep.hidden = !isTodayKey(k);

  const dInp = document.getElementById('dayInput');
  if (dInp && dInp.value !== k) dInp.value = k;
}

/* 今天学习被上厕所打断了几次 */
function toiletInterruptsToday() {
  return todayRecords().filter(function (r) {
    return r.key === TOILET_KEY && r.interrupt === true;
  }).length;
}

/* ===================== 陪读开关 =====================
 * 默认关。家长打开后，这段时间的每一段（学习、休息、吃饭、娱乐）都带上 coach 标记，
 * 记的是「家长陪着花了多少时间」，不跟孩子的学习时长混在一起算。
 */
function coachSecOfDay(k) {
  let sec = 0;
  recordsOfDay(k).forEach(function (r) {
    if (r.coach) sec += r.seconds;
  });
  // 正在进行的这一段还没落库，开关也开着就先算进去，不然数字要等结束才动
  const f = state.focus;
  if (k === todayKey() && state.coach && f && (f.phase === 'work' || f.phase === 'break')) {
    sec += Math.max(0, Math.floor((Date.now() - f.start) / 1000));
  }
  return sec;
}

function renderCoach() {
  const bar = document.getElementById('coachBar');
  if (!bar) return;

  // 只给家长看：孩子自己点不出「陪读」来
  bar.hidden = isKid();
  if (isKid()) return;

  const on = !!state.coach;
  const sw = document.getElementById('coachSw');
  const stateEl = document.getElementById('coachState');

  sw.classList.toggle('on', on);
  sw.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (stateEl) stateEl.textContent = on ? T.coachOn : T.coachOff;

  // 顶栏放不下时长，就塞进小胶囊的提示里：鼠标停一下能看到今天陪了多久
  const sec = coachSecOfDay(todayKey());
  const tip = sec > 0 ? tpl(T.coachToday, { dur: fmtDur(sec) }) : T.coachTip;
  sw.title = tip;
  sw.setAttribute('aria-label', T.coach + '：' + tip);
}

function toggleCoach() {
  if (isKid()) { toast(T.modeLocked); return; }
  state.coach = !state.coach;
  state.coachAt = Date.now();        // 拨动的时刻：另一台按这个比先后，别把刚打开的又关回去
  saveState();
  renderCoach();
  const sec = coachSecOfDay(todayKey());
  toast(state.coach
    ? T.coachOn + (sec > 0 ? ' · ' + tpl(T.coachToday, { dur: fmtDur(sec) }) : '')
    : T.coachOff);
}

function initCoach() {
  const sw = document.getElementById('coachSw');
  if (!sw) return;
  sw.addEventListener('click', toggleCoach);
}

/* 普通活动：一行一条，右侧时长徽标 */
function buildRecRow(r) {
  // 休息不是首页上的按钮，但记录里要有个正经名字和颜色
  const a = r.key === 'break'
    ? {
        label: T.restLabel,
        main: (ALL['rest'] && ALL['rest'].main) || '#22c3e6',
        tint: (ALL['rest'] && ALL['rest'].tint) || '#ddf6fc'
      }
    : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback, tint: CFG.palette.track });
  const title = r.name ? r.name : a.label;
  const span = tpl(T.timeRange, { start: fmtHM(r.start), end: fmtHM(r.end) });

  // 学习那块上面已经有「学习」标题；没写名字的记录标题就是类型本身，都不用再标一遍
  const typeTag = (r.key === 'study' || !r.name)
    ? ''
    : '<span class="rec-type" style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
        esc(a.label) + '</span>';

  const li = document.createElement('li');
  li.className = 'rec';
  li.dataset.rec = r.id;
  li.innerHTML =
    '<span class="rec-dot" style="background:' + a.main + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + typeTag + esc(title) +
        (r.cut ? '<span class="rec-tag">' + esc(T.cutTag) + '</span>' : '') +
      '</span>' +
      '<span class="rec-time">' + esc(span) + '</span>' +
    '</span>' +
    '<span class="rec-dur" style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
      esc(fmtDur(r.seconds)) +
    '</span>';
  return li;
}

/* 正在跑的那一段：单独一行，秒数每秒往上走，不用等收尾才出现在记录里 */
/* 今天这一项累计多久（含正在学的这一段）：练字这种一天要练好几回的，光看本段看不出总量 */
function liveTotalSec(r) {
  if (!r) return 0;
  const k = todayKey();
  const name = r.name || '';
  let t = Number(r.seconds) || 0;
  state.records.forEach(function (rec) {
    if (rec.live) return;
    if (rec.key !== r.key) return;
    if ((rec.name || '') !== name) return;
    if (dayKey(rec.start) !== k) return;
    t += safeNum(rec.seconds, 0);
  });
  return t;
}

function buildLiveRow(r) {
  const a = r.key === 'break'
    ? {
        label: T.restLabel,
        main: (ALL['rest'] && ALL['rest'].main) || '#22c3e6',
        tint: (ALL['rest'] && ALL['rest'].tint) || '#ddf6fc'
      }
    : (ALL[r.key] || { label: r.key, main: CFG.palette.fallback, tint: CFG.palette.track });

  const title = r.key === 'study' ? (r.name || T.studyUntagged) : a.label;

  const li = document.createElement('li');
  li.className = 'rec live';
  li.dataset.live = '1';
  li.innerHTML =
    '<span class="rec-dot" style="background:' + a.main + '"></span>' +
    '<span class="rec-main">' +
      '<span class="rec-name">' + esc(title) +
        '<span class="rec-tag live-tag">' + esc(T.liveTag) + '</span>' +
      '</span>' +
      // 结束时间留白：和下面那些行对齐，等这一段收尾再补上
      '<span class="rec-time">' + esc(tpl(T.timeRange, { start: fmtHM(r.start), end: '' })) + '</span>' +
    '</span>' +
    '<span class="rec-dur" data-live-dur style="color:' + a.main + ';background:' + (a.tint || CFG.palette.track) + '">' +
      esc(fmtClock(r.seconds)) +
    '</span>' +
    // 当前这段的计时后面跟上今天这一项的累计，别把两个数混成一个
    '<span class="rec-total" data-live-total title="' + esc(T.liveTotalTip) + '">' +
      esc(tpl(T.liveTotal, { clock: fmtClock(liveTotalSec(r)) })) +
    '</span>';
  return li;
}

/* 学习块默认只看标签累计，点开才看每一段 */
let studyOpenSegs = false;

/* 学习：所有段落合成一块，先给整天时长；分项只算「本轮」，不把几轮加在一起 */
function buildStudyGroup(list) {
  const act = ALL.study;
  const total = list.reduce(function (sum, r) { return sum + r.seconds; }, 0);

  // 本轮 = 这天最后一轮（歇够 5 分钟后的那一轮）；分项照它算，跨轮不累加
  const rounds = studyRounds(dayPick);
  const cur = rounds.length ? rounds[rounds.length - 1] : null;

  let tags;
  if (cur) {
    tags = cur.items.map(function (it) {
      return { name: it.name || T.studyUntagged, sec: it.sec };
    });
  } else {
    tags = [];
    const at0 = {};
    list.forEach(function (r) {
      const name = r.name || T.studyUntagged;
      if (!(name in at0)) { at0[name] = tags.length; tags.push({ name: name, sec: 0 }); }
      tags[at0[name]].sec += r.seconds;
    });
  }
  tags.sort(function (a, b) { return b.sec - a.sec; });
  // 标签配色跟日报一致：同一份数据换个地方看还是同一个颜色
  tags.forEach(function (t, i) { t.color = CFG.palette.study[i % CFG.palette.study.length]; });

  const newest = list[0];
  const oldest = list[list.length - 1];
  const span = tpl(T.studyMeta, { n: list.length, start: fmtHM(oldest.start), end: fmtHM(newest.end) });

  const li = document.createElement('li');
  li.className = 'grp';
  li.innerHTML =
    '<div class="grp-head">' +
      '<span class="rec-dot" style="background:' + act.main + '"></span>' +
      '<span class="rec-main">' +
        '<span class="rec-name">' + esc(act.label) + '</span>' +
        '<span class="rec-time">' + esc(span) +
        '</span>' +
      '</span>' +
      '<span class="rec-dur" style="color:' + act.main + ';background:' + act.tint + '">' + esc(fmtDur(total)) + '</span>' +
    '</div>' +
    '<div class="tag-list">' +
      (cur ? '<span class="tag-scope">' + esc(T.roundScope) + '</span>' : '') +
      tags.map(function (t) {
        return '<span class="tag">' +
          '<span class="tag-name">' + esc(t.name) + '</span>' +
          '<span class="tag-time" style="color:' + t.color + '">' + esc(fmtDur(t.sec)) + '</span>' +
        '</span>';
      }).join('') +
    '</div>' +
    (studyOpenSegs
      ? '<ul class="seg-list">' +
          list.map(function (r) {
            return '<li class="seg" data-rec="' + r.id + '">' +
              '<span class="seg-time">' + esc(tpl(T.timeRange, { start: fmtHM(r.start), end: fmtHM(r.end) })) + '</span>' +
              '<span class="seg-name">' + esc(r.name || T.studyUntagged) +
                          '</span>' +
              '<span class="seg-dur">' + esc(fmtDur(r.seconds)) + '</span>' +
            '</li>';
          }).join('') +
        '</ul>'
      : '') +
    '<button class="grp-toggle" type="button">' + esc(T.recSegs) + '</button>';
  return li;
}

function renderList() {
  const ul = document.getElementById('recList');
  const sl = document.getElementById('studyList');
  const empty = document.getElementById('emptyTip');
  const list = recordsOfDay(dayPick).slice().sort(function (a, b) { return b.start - a.start; });
  const focus = tlFocusOf();

  ul.innerHTML = '';
  if (sl) sl.innerHTML = '';
  empty.style.display = list.length ? 'none' : 'block';

  const study = list.filter(function (r) { return r.key === 'study' && !r.live; });
  const live = list.filter(function (r) { return r.live; })[0] || null;
  // 平时只摊开「学习」，其他都收着，等点时间轴上的色块再露出来。
  // 但一整天没有学习记录时别折叠，不然页面一片空白。
  const showAll = !study.length && !focus;
  const others = list.filter(function (r) {
    if (r.key === 'study' || r.live) return false;
    return showAll || r.key === focus;
  });

  if (sl) {
    if (live) sl.appendChild(buildLiveRow(live));
    if (study.length) sl.appendChild(buildStudyGroup(study));
  }
  others.forEach(function (r) { ul.appendChild(buildRecRow(r)); });
}

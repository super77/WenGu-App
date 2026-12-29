/* 温故 WenGu · 启动
 * 浮窗、初始化，最后调用 init()。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 浮窗 ===================== */
function initSplash() {
  const splash = document.getElementById('splash');

  if (sessionStorage.getItem(SPLASH_KEY)) {
    splash.classList.add('hide');
    return;
  }

  const dismiss = function () {
    splash.classList.add('hide');
    sessionStorage.setItem(SPLASH_KEY, '1');
    unlockAudio();                     // 这一下点击是浏览器认的「用户手势」，声音从这里开闸
  };
  splash.addEventListener('click', dismiss);
  document.addEventListener('keydown', dismiss, { once: true });
}

/* ===================== 启动 ===================== */
function init() {
  document.title = CFG.brand.full;
  applyTheme();
  applyStatics();

  document.getElementById('dateText').textContent =
    new Date().toLocaleDateString(CFG.locale.date, CFG.locale.dateParts);

  buildGrid();
  buildFun();
  initTabs();
  initAdmin();
  initToday();
  initWeatherPage();
  loadWeather();
  setInterval(loadWeather, CFG.weather.pollMs);
  if (settleCrossDayRuns()) saveState();   // 上次关页面时还挂着计时：先按昨天收尾
  if (ensureDailyHomework()) saveState();  // 每天两条默认作业：「回顾」和「讲题」
  renderAll();
  initStudyForm();
  initHomework();
  initView();
  initPin();
  initFamily();
  initHwTip();
  initCalendar();
  initDayView();
  initCalSettings();
  initMistakes();
  initDeduct();
  initRecDialog();
  initCoach();
  ticker = setInterval(tick, CFG.timing.tickMs);
  initSplash();
  // 拍图识别（OCR）不再一进页面就预热：那要下十几 MB 的识别引擎和中文包，
  // 会把带宽占满、让打开页面变慢。改成第一次点「拍照识别」时才取，取过一次就一直复用。

  // 提示音开关 + 随时准备解锁声音（iOS 只认手势里的 resume，所以要一直挂到真解开为止）
  syncSoundBtn();
  const soundBtn = document.getElementById('soundBtn');
  if (soundBtn) soundBtn.addEventListener('click', toggleSound);
  armAudio();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    // 从后台回来，iOS 会把声音挂起，得重新用下一次点击解开
    if (!audioCtx || audioCtx.state !== 'running') { audioUnlocked = false; armAudio(); }
  });

  // 当前状态区的停止按钮：学习中结束这一轮（转成休息），休息中就是收掉这段休息
  document.getElementById('curStop').addEventListener('click', function () {
    if (state.focus) { endFocus(); renderAll(); return; }
    if (state.running) stopRunning();
  });

  // 上厕所：学习中才出现，点了就是把学习暂停、开始记这一趟
  document.getElementById('curToilet').addEventListener('click', function () {
    if (!state.focus || state.focus.phase !== 'work') return;
    onActClick(TOILET_KEY);
  });

  // 如厕洗手确认
  document.getElementById('washYes').addEventListener('click', function () { closeWash(true); });
  document.getElementById('washNo').addEventListener('click', function () { closeWash(false); });

  // 换任务时的「交卷 / 检查」询问（第三个按钮只在三选一的场合露出来）
  document.getElementById('askYes').addEventListener('click', function () { closeAsk(true); });
  document.getElementById('askNo').addEventListener('click', function () { closeAsk(false); });
  const askThird = document.getElementById('askThird');
  if (askThird) askThird.addEventListener('click', function () { closeAsk('alt'); });

  // 学习日报
  document.getElementById('reportBtn').addEventListener('click', function () { openReport(); });
  document.getElementById('reportClose').addEventListener('click', closeReport);
  document.getElementById('reportShare').addEventListener('click', shareReport);
  document.getElementById('report').addEventListener('click', function (e) {
    if (e.target === e.currentTarget) closeReport();
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tick();
  });

  initKp();
  initKpMiss();
  initKpSpeak();
  initGate();
  initOffline();
  initReportDate();        // 日报可以按日期翻：历史那天也能出一张
  initCloudResilience();   // 切后台/关页面立刻推 + 每秒兜底的心跳

  // 先过登录闸门：有了会话，写上去的行才带 auth.uid()，RLS 才放行
  startGate();

  // 断网期间记的东西攒在本地，网一回来就补上去
  window.addEventListener('online', function () {
    if (!cloudReady()) return;
    cloudRetryN = 0;          // 刚恢复网络：重试次数重新算
    cloudPush().then(function (ok) { if (ok) renderHubBox(); });
  });
}

init();

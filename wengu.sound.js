/* 温故 WenGu · 提醒与语音
 * 提示条、合成铃声、念给孩子听的语音。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 提醒：声音 + 震动 + 提示条 ===================== */
let toastTimer = null;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, CFG.timing.toastMs);
}

/* ---------- 声音：合成铃声 + 系统语音，不引任何音频文件 ----------
 * 浏览器不让「没人点过就出声」，所以第一次点屏幕（splash 那一下）顺手唤醒音频上下文，
 * 之后到点、该歇眼睛都能直接响。手机锁屏时网页被冻结，声音不会响，这是浏览器的规矩。
 */
let audioCtx = null;
let audioUnlocked = false;    // 真的 running 了才算解锁成功
let audioPrimed = false;      // 是否已经放过那一下静音

/* iPhone / iPad 的 Safari 有三条硬规矩，少一条就全程静音：
 * 1) 新建的 AudioContext 是 suspended，必须在「用户手势」里 resume，等定时器再 resume 它不理你；
 * 2) 老 iOS 还要求真放过一次（静音也行）才把这个输出口打开；
 * 3) 切到后台会被挂起，回来还得再点一下。
 * 所以：每一次触摸/点击都试一次解锁，成功了才撤监听；页面回到前台重新挂上。 */
const AUDIO_EVENTS = ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'keydown', 'click'];

function soundPref() {
  const s = state.sound || {};
  return { on: s.on !== false, vol: typeof s.vol === 'number' ? s.vol : 0.6 };
}

function markAudioUnlocked() {
  audioUnlocked = true;
  disarmAudio();
}

function disarmAudio() {
  AUDIO_EVENTS.forEach(function (ev) {
    try { document.removeEventListener(ev, onAudioGesture, true); } catch (e) {}
  });
}

function onAudioGesture() {
  unlockAudio();
}

function armAudio() {
  if (audioUnlocked) return;
  AUDIO_EVENTS.forEach(function (ev) {
    try { document.removeEventListener(ev, onAudioGesture, true); } catch (e) {}
    try { document.addEventListener(ev, onAudioGesture, true); } catch (e) {}
  });
}

function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;

  if (!audioCtx) {
    try { audioCtx = new AC(); } catch (e) { audioCtx = null; return; }
  }

  if (audioCtx.state === 'running') { markAudioUnlocked(); }
  else if (audioCtx.resume) {
    try {
      const p = audioCtx.resume();
      if (p && p.then) p.then(markAudioUnlocked).catch(function () {});
      else markAudioUnlocked();
    } catch (e) {}
  }

  // 放一帧静音，把管道彻底捅开；只做一次
  if (audioPrimed) return;
  audioPrimed = true;
  try {
    const buf = audioCtx.createBuffer(1, 1, audioCtx.sampleRate || 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    if (src.start) src.start(0);
    else if (src.noteOn) src.noteOn(0);
    else src.connect(audioCtx.destination);
  } catch (e) {
    audioPrimed = false;   // 这次没成，下次手势再试
  }
}

/* 柔和的几声铃：clock 三声（到点），soft 两声（歇一下），
   fail 三声往下掉（记了一笔坏习惯＝这次挑战没过，一听就知道不是好消息） */
function chime(kind) {
  const pref = soundPref();
  if (!pref.on) return;

  unlockAudio();
  // 还没解开（iPad 常见）：不排音，免得解锁那一刻憋着的音一起炸出来；顺手挂上监听等下一次点击
  if (!audioCtx || audioCtx.state !== 'running') { armAudio(); return; }

  const fail = kind === 'fail';
  const seq = kind === 'clock' ? [880, 660, 880] : fail ? [392, 311, 233] : [660, 880];
  const peak = Math.max(0.02, pref.vol) * 0.22;
  const t0 = audioCtx.currentTime;

  seq.forEach(function (f, i) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    // 失败音用三角波：比正弦硬一点，像「没通过」，但不刺耳
    osc.type = fail ? 'triangle' : 'sine';
    osc.frequency.value = f;

    // 失败的那三下挨得紧一点、每下短一点，落下来是个下坡
    const at = t0 + i * (fail ? 0.15 : 0.22);
    const hold = fail ? 0.26 : 0.34;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + hold);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + hold + 0.02);
  });
}

/* ===== 念给孩子听：挑最像真人的中文语音，按标点断句慢慢念 =====
 * 系统里通常只有 SAPI 的老语音（慧慧/康康/瑶瑶），听感差别很大，
 * 能装到 Edge 的「晓晓 / 云希」这类自然音就优先用它们 */
let voiceList = [];
let voiceChosen = null;

function voicePrefName() {
  const s = state.sound || {};
  return typeof s.voice === 'string' ? s.voice : '';
}

function syncVoiceList() {
  if (!window.speechSynthesis) { voiceList = []; return; }
  voiceList = speechSynthesis.getVoices() || [];
  voiceChosen = null;
}

function voiceScore(v) {
  const name = String(v.name || '').toLowerCase();
  const lang = String(v.lang || '').toLowerCase();
  if (lang.indexOf('zh') !== 0) return -1;
  let s = 0;
  if (lang.indexOf('zh-cn') === 0 || lang.indexOf('zh_cn') === 0) s += 8;
  if (name.indexOf('natural') >= 0 || name.indexOf('online') >= 0) s += 12;
  const nice = ['xiaoxiao', 'xiaoyi', 'yunxi', 'yunyang', 'yunxia', 'tingting', 'huihui', 'meijia', 'sinji', 'yaoyao'];
  nice.forEach(function (k, i) { if (name.indexOf(k) >= 0) s += (6 - Math.min(5, i)); });
  if (name.indexOf('kangkang') >= 0) s -= 4;   // 男声老引擎，最机械，排最后
  if (v.localService) s += 1;
  return s;
}

function zhVoices() {
  if (!voiceList.length) syncVoiceList();
  return voiceList.filter(function (v) { return voiceScore(v) >= 0; })
    .sort(function (a, b) { return voiceScore(b) - voiceScore(a); });
}

function pickVoice() {
  if (voiceChosen) return voiceChosen;
  const list = zhVoices();
  if (!list.length) return null;
  const want = voicePrefName();
  const byName = want ? list.filter(function (v) { return v.name === want; })[0] : null;
  voiceChosen = byName || list[0];
  return voiceChosen;
}

/* 书名号、括号这类符号念出来很怪，念之前抹掉；顺带把长句切成小段 */
function speakParts(text) {
  const clean = String(text || '')
    .replace(/[《》「」『』“”"'’‘]/g, '')
    .replace(/[（(）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const out = [];
  let buf = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf += ch;
    if ('。！？；'.indexOf(ch) >= 0) { out.push(buf); buf = ''; }
    else if ('，、'.indexOf(ch) >= 0 && buf.length >= 12) { out.push(buf); buf = ''; }
  }
  if (buf.trim()) out.push(buf);
  return out.filter(function (s) { return s.trim().length; });
}

let speakToken = 0;

function speakQueue(parts, voice, vol) {
  const token = ++speakToken;
  let i = 0;
  const next = function () {
    if (token !== speakToken || i >= parts.length) return;
    const u = new SpeechSynthesisUtterance(parts[i]);
    u.lang = 'zh-CN';
    u.rate = 0.88;
    u.pitch = 1;
    u.volume = vol;
    if (voice) u.voice = voice;
    const step = function () {
      if (token !== speakToken) return;
      i += 1;
      // 句间留一口气，一口气念完像背书机器
      setTimeout(next, 230);
    };
    u.onend = step;
    u.onerror = step;
    try { window.speechSynthesis.speak(u); } catch (e) { step(); }
  };
  next();
}

function speak(text) {
  const pref = soundPref();
  if (!pref.on || !text) return;
  if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') return;

  const parts = speakParts(text);
  if (!parts.length) return;
  const voice = pickVoice();
  const vol = Math.min(1, Math.max(0.05, pref.vol));

  try {
    window.speechSynthesis.cancel();
    speakQueue(parts, voice, vol);
  } catch (e) {}
}

/* 接着念：不打断正在念的那句，排到后面去。
   孩子不看屏幕，坏习惯连点几下时每一下都得报得到 —— 直接 speak 会把前一句掐掉，
   只剩最后一句，等于前面那几次白点了。 */
function speakLater(text) {
  const pref = soundPref();
  if (!pref.on || !text) return;
  if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') return;

  const parts = speakParts(text);
  if (!parts.length) return;
  const voice = pickVoice();
  const vol = Math.min(1, Math.max(0.05, pref.vol));

  parts.forEach(function (s) {
    const u = new SpeechSynthesisUtterance(s);
    u.lang = 'zh-CN';
    u.rate = 0.88;
    u.pitch = 1;
    u.volume = vol;
    if (voice) u.voice = voice;
    try { window.speechSynthesis.speak(u); } catch (e) {}
  });
}

/* 试听：设置里点语音名听一句，选定的存下来 */
function tryVoice(name) {
  if (!window.speechSynthesis) return;
  syncVoiceList();
  const list = zhVoices();
  const v = name ? list.filter(function (x) { return x.name === name; })[0] : list[0];
  if (!v) return;
  voiceChosen = v;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance('床前明月光，疑是地上霜。');
    u.lang = 'zh-CN';
    u.rate = 0.88;
    u.volume = Math.min(1, Math.max(0.05, soundPref().vol));
    u.voice = v;
    window.speechSynthesis.speak(u);
  } catch (e) {}
}

function voiceShortName(v) {
  return String((v && v.name) || '')
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s*[-—]\s*Chinese.*$/i, '')
    .trim();
}

function voiceKind(v) {
  const n = String((v && v.name) || '').toLowerCase();
  if (n.indexOf('natural') >= 0 || n.indexOf('online') >= 0) return '自然音·最像真人';
  if (n.indexOf('kangkang') >= 0) return '男声·偏机械';
  if (v && v.localService) return '系统语音';
  return '在线';
}

function renderVoiceList() {
  const box = document.getElementById('voiceList');
  if (!box) return;
  syncVoiceList();
  const list = zhVoices();
  if (!list.length) {
    box.innerHTML = '<span class="dialog-tip">这台设备没装中文语音。Windows 里到「设置 → 时间和语言 → 语音」加一个中文语音包，或者换 Edge 打开就有更自然的声音。</span>';
    return;
  }
  const pick = pickVoice();
  box.innerHTML = list.map(function (v) {
    const on = pick && v.name === pick.name;
    return '<button class="voice-item' + (on ? ' on' : '') + '" type="button" data-voice="' + esc(v.name) + '">' +
      '<span class="dot" aria-hidden="true"></span>' +
      '<span class="vn">' + esc(voiceShortName(v)) + '</span>' +
      '<span class="vk">' + esc(voiceKind(v)) + '</span>' +
    '</button>';
  }).join('');
}

function syncVoiceBtn() {
  const btn = document.getElementById('kpSpeakVoice');
  if (!btn) return;
  const v = pickVoice();
  btn.textContent = v ? ('声音：' + voiceShortName(v) + ' · 点这换') : '这台设备没有中文语音';
}

function openVoiceDialog() {
  renderVoiceList();
  const dl = document.getElementById('voiceDialog');
  if (dl) dl.classList.add('open');
}

function closeVoiceDialog() {
  const dl = document.getElementById('voiceDialog');
  if (dl) dl.classList.remove('open');
  syncVoiceBtn();
}

function toggleSound() {
  if (isKid()) { toast(T.modeLocked); return; }
  state.sound = soundPref();
  state.sound.on = !state.sound.on;
  saveState();
  syncSoundBtn();
  if (state.sound.on) { chime('soft'); speak(T.speakEyes); }
}

function syncSoundBtn() {
  const btn = document.getElementById('soundBtn');
  if (!btn) return;
  const on = soundPref().on;
  btn.textContent = on ? T.soundOn : T.soundOff;
  btn.dataset.on = on ? '1' : '0';
}

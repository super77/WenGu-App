'use strict';

/**
 * 把真实页面装进 jsdom：index.html + 三个脚本，顺序和浏览器里一致。
 *
 * 页面本身是零构建的纯静态页，脚本里全是顶层 function / const，
 * 所以灌进来之后 `window.fmtBytes` 这类函数声明可以直接调用 —— 单测就靠这个。
 *
 * 用法：
 *   const page = await loadPage();
 *   t.after(() => page.close());
 */

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');

/** 页面按这个顺序加载脚本，见 index.html 末尾 */
const SCRIPTS = [
  'wengu.config.js', 'wengu.knowledge.js', 'wengu.cloud.js',
  // 下面按业务域拆分，顺序与 index.html 完全一致，不能调
  'wengu.data.js', 'wengu.sync.js', 'wengu.ui.js', 'wengu.weather.js',
  'wengu.tabs.js', 'wengu.family.js', 'wengu.kp.js', 'wengu.study.js', 'wengu.record.js',
  'wengu.calendar.js', 'wengu.track.js', 'wengu.sound.js', 'wengu.form.js',
  'wengu.today.js', 'wengu.homework.js', 'wengu.school.js', 'wengu.report.js',
  'wengu.app.js',
];

function readAsset(name) {
  return fs.readFileSync(path.join(ROOT, name), 'utf8');
}

/** 页面里的 dayKey：本地时区的 YYYY-MM-DD */
function dayKeyOf(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

/** jsdom 缺的浏览器能力，补成“能用但什么也不做”的替身 */
function installStubs(window, options) {
  const opts = options || {};
  // 配置是 Base64 + utf-8 解出来的，jsdom 的 window 上不一定有 TextDecoder
  if (!window.TextDecoder) window.TextDecoder = TextDecoder;
  if (!window.TextEncoder) window.TextEncoder = TextEncoder;
  if (!window.atob) window.atob = (s) => Buffer.from(s, 'base64').toString('binary');
  if (!window.btoa) window.btoa = (s) => Buffer.from(s, 'binary').toString('base64');

  window.speechSynthesis = {
    speak() {}, cancel() {}, pause() {}, resume() {},
    getVoices() { return []; },
    addEventListener() {}, removeEventListener() {},
    paused: false, speaking: false, pending: false,
  };
  window.SpeechSynthesisUtterance = function SpeechSynthesisUtterance(text) {
    this.text = text;
    this.rate = 1;
    this.pitch = 1;
    this.volume = 1;
    this.lang = '';
  };

  if (!window.matchMedia) {
    window.matchMedia = function (q) {
      return {
        matches: false, media: q, onchange: null,
        addListener() {}, removeListener() {},
        addEventListener() {}, removeEventListener() {},
        dispatchEvent() { return false; },
      };
    };
  }

  window.IntersectionObserver = class {
    observe() {} unobserve() {} disconnect() {} takeRecords() { return []; }
  };
  window.ResizeObserver = class {
    observe() {} unobserve() {} disconnect() {}
  };

  if (!window.navigator.geolocation) {
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(_ok, err) { if (err) err(new Error('geolocation unavailable in tests')); },
        watchPosition() { return 0; },
        clearWatch() {},
      },
    });
  }

  // jsdom 不带 canvas 实现，不包一层会一直往 stderr 刷 "not implemented"
  window.HTMLCanvasElement.prototype.getContext = function () { return null; };

  // 天气接口在测试里一律失败：页面本来就做了静默降级，正好覆盖这条路径
  // 需要让云端请求成功时，用 options.fetch 顶掉它
  window.fetch = opts.fetch || function () {
    return Promise.reject(new Error('offline in tests'));
  };
}

/**
 * @param {object} [options]
 * @param {object} [options.storage] 预置的 localStorage 键值
 * @param {object} [options.cloud] 覆盖配置里的 cloud 段（{url, key}），不传就用真密文里那份
 * @param {function} [options.fetch] 顶掉默认那个“一律失败”的 fetch，用来让云端请求成功
 * @param {boolean} [options.fsDir] true 时提供 File System Access 的替身（有 indexedDB + showDirectoryPicker）
 * @param {object} [options.dirHandle] 配合 fsDir 使用的目录句柄替身
 * @returns {Promise<{window: object, document: object, dom: object, errors: string[], close: function}>}
 */
async function loadPage(options = {}) {
  const html = readAsset('index.html');
  const errors = [];

  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  virtualConsole.on('error', (msg) => errors.push(String(msg)));

  const dom = new JSDOM(html, {
    // 默认带 ?cloud=1：本地来源在正式页面里会强制走「只在本机」，
    // 加这个参数才等于「显式打开同步」，测试要覆盖的正是这条线上路径
    url: options.url || 'http://127.0.0.1:8765/index.html?cloud=1',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });

  const { window } = dom;
  installStubs(window, options);

  // 预置浏览器存储，模拟“上次用过的数据”
  const seeded = options.storage || {};
  Object.keys(seeded).forEach(function (k) {
    window.localStorage.setItem(k, seeded[k]);
  });

  // 默认按手机浏览器对待：没有 File System Access
  if (options.fsDir) {
    window.showDirectoryPicker = async function () { return options.dirHandle; };
    window.indexedDB = makeFakeIndexedDB(options.dirHandle);
  }

  // 全部脚本拼成一段再 eval：浏览器里多个 <script> 共享同一个全局词法环境，
  // 顶层 const 之间能互相看见；而连续 eval 是各算各的，拆着 eval 会报 "CFG is not defined"。
  const chunks = SCRIPTS.map(function (f) {
    let code = readAsset(f);
    // 配置刚解出来、后面的文件还没跑：这时覆盖云端地址最干净，
    // 用例不用依赖仓库里那份密文到底填了什么。
    // 解出来的 WG 是冻结的，只能整体换一个对象，改不动它的属性。
    if (f === 'wengu.config.js' && options.cloud) {
      code += '\n;window.WG = Object.assign({}, window.WG, {'
        + ' cloud: Object.assign({}, window.WG.cloud, ' + JSON.stringify(options.cloud) + ') });';
    }
    return code;
  });
  // 页面一进来就按「今天」把两条默认作业（回顾 / 讲题）摆上，摆不摆还看那天是不是上学日。
  // 单测要的是跟日期无关的干净起点：启动前先把 App 自己的「今天加过了」标记写成今天，
  // 开机就不会往里塞东西；脚本跑完再把标记还原成用例原本写的值。
  // 这样「自动添加」这件事仍旧由各个用例显式调 ensureDailyHomework(某天) 去验。
  const MARK_KEYS = ['wengu_review_day_v1', 'wengu_talk_day_v1'];
  const seeds = options.storage || {};
  const nowKey = dayKeyOf(new Date());
  const markBackup = {};
  MARK_KEYS.forEach(function (k) {
    markBackup[k] = window.localStorage.getItem(k);
    window.localStorage.setItem(k, nowKey);
  });

  window.eval(chunks.join('\n;\n'));

  MARK_KEYS.forEach(function (k) {
    const v = seeds[k] !== undefined ? seeds[k] : markBackup[k];
    if (v === null || v === undefined) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  });

  return {
    window,
    document: window.document,
    dom,
    errors,
    close() {
      try { window.close(); } catch (e) { /* 关不掉就算了 */ }
    },
  };
}

/**
 * 只够 restoreDataDir() 用的假 IndexedDB：
 * 打开 → 拿到 'kv' 仓库 → get('dir') 返回传进来的句柄。
 * 写失败也按真接口的样子 reject，不让测试依赖 indexDB 的实现细节。
 */
function makeFakeIndexedDB(dirHandle) {
  const store = new Map();
  if (dirHandle) store.set('dir', dirHandle);

  function request(result) {
    const req = { result, onsuccess: null, onerror: null };
    setTimeout(function () { if (req.onsuccess) req.onsuccess(); }, 0);
    return req;
  }

  function objectStore() {
    return {
      get(key) { return request(store.get(key)); },
      put(value, key) { store.set(key, value); return request(key); },
      delete(key) { store.delete(key); return request(undefined); },
    };
  }

  return {
    open() {
      const req = { result: null, onsuccess: null, onupgradeneeded: null, onerror: null };
      setTimeout(function () {
        req.result = {
          createObjectStore() { return objectStore(); },
          transaction() {
            const tx = { oncomplete: null, onerror: null, objectStore };
            setTimeout(function () { if (tx.oncomplete) tx.oncomplete(); }, 0);
            return tx;
          },
        };
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      }, 0);
      return req;
    },
  };
}

module.exports = { loadPage, readAsset, ROOT, SCRIPTS };

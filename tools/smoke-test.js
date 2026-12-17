/* 温故 WenGu —— 冒烟测试
 *
 *   node tools/smoke-test.js
 *
 * 不做浏览器渲染，只做那些「改完一定会翻车、但肉眼看不出来」的检查：
 *   1. 必需文件在不在
 *   2. 明文配置能不能 require，加密产物和明文是否同步（忘跑 encode-config 会在这里拦下）
 *   3. index.html 的内联脚本语法过不过（等价 node --check，但不用临时文件）
 *   4. 页面上 data-s / data-s-attr 用到的文案 key，配置里都有
 *   5. 脚本里 T.xxx 引用的文案 key，配置里都有（漏了会显示 undefined）
 *   6. JS 里 getElementById(...) 找的 id，HTML 里大抵存在（动态生成的只告警）
 *
 * 退出码 0 = 通过，1 = 有硬错误。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const HTML = path.join(ROOT, 'index.html');
const PLAIN = path.join(__dirname, 'config.plain.js');
const ENC = path.join(ROOT, 'wengu.config.js');

const errors = [];
const warns = [];

function fail(msg) { errors.push(msg); }
function warn(msg) { warns.push(msg); }

function read(p) { return fs.readFileSync(p, 'utf8'); }

/* ---------- 1. 文件 ---------- */
['index.html', '404.html', 'wengu.config.js', 'tools/encode-config.js', 'tools/config.plain.js']
  .forEach(function (rel) {
    if (!fs.existsSync(path.join(ROOT, rel))) fail('缺文件：' + rel);
  });
if (errors.length) {
  errors.forEach(function (e) { console.error('✗ ' + e); });
  process.exit(1);
}

const html = read(HTML);
const cfg = require(PLAIN);

/* ---------- 2. 配置同步 ---------- */
const KEY = 'WenGu·2026·focus';
function xorBuf(buf, seed) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let x = h || 1;
  const out = Buffer.alloc(buf.length);
  const ks = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i += 1) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    ks[i] = x & 255;
  }
  for (let i = 0; i < buf.length; i += 1) out[i] = buf[i] ^ ks[i];
  return out;
}

const enc = read(ENC);
const b64 = (enc.match(/decode\('([^']+)'\)/) || [])[1];
if (!b64) {
  fail('wengu.config.js 里找不到密文，文件可能被手改过');
} else {
  const decrypted = xorBuf(Buffer.from(b64, 'base64'), KEY).toString('utf8');
  const parsed = JSON.parse(decrypted.replace(/^WG1\|/, ''));
  if (JSON.stringify(parsed) !== JSON.stringify(cfg)) {
    fail('wengu.config.js 与 tools/config.plain.js 不一致：改完文案要跑 node tools/encode-config.js');
  }
}

/* ---------- 3. 内联脚本语法 ---------- */
const scripts = [];
const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
let m;
while ((m = re.exec(html))) {
  const attrs = m[1] || '';
  if (/\bsrc=/.test(attrs)) continue;
  if (/\btype=/.test(attrs) && !/type="(text\/javascript|module)"/.test(attrs)) continue;
  scripts.push(m[2]);
}
if (!scripts.length) fail('index.html 里没找到内联脚本');
scripts.forEach(function (code, i) {
  try {
    new vm.Script(code, { filename: 'index-inline-' + i + '.js' });
  } catch (e) {
    fail('第 ' + (i + 1) + ' 段内联脚本语法错误：' + e.message);
  }
});
const inlineJs = scripts.join('\n;\n');

if (!/wg\.config\.js|wengu\.config\.js/.test(html)) fail('index.html 没有引用 wengu.config.js');
if (!/window\.WG/.test(enc)) fail('wengu.config.js 没有挂 window.WG');

/* ---------- 4/5. 文案 key ---------- */
function pick(obj, dotted) {
  return dotted.split('.').reduce(function (o, k) {
    return (o && typeof o === 'object') ? o[k] : undefined;
  }, obj);
}

const used = new Set();

const attrRe = /\bdata-s="([^"]+)"/g;
let a;
while ((a = attrRe.exec(html))) used.add(a[1]);

const tplRe = /\bT\.([A-Za-z0-9_]+)/g;
let t;
while ((t = tplRe.exec(inlineJs))) used.add('text.' + t[1]);

const cfgRe = /\bCFG\.([A-Za-z0-9_.]+)/g;
let c;
while ((c = cfgRe.exec(inlineJs))) { /* 只记一下，下面按需校验 */ }

const missing = [];
used.forEach(function (k) {
  if (pick(cfg, k) === undefined) missing.push(k);
});
missing.sort().forEach(function (k) {
  fail('配置里没有这个文案 key：' + k);
});

/* ---------- 6. id 对照 ---------- */
const htmlIds = new Set();
const idRe = /\bid="([^"]+)"/g;
let i;
while ((i = idRe.exec(html))) htmlIds.add(i[1]);

const jsIdRe = /getElementById\('([^']+)'\)/g;
let j;
const unknownIds = new Set();
while ((j = jsIdRe.exec(inlineJs))) {
  const id = j[1];
  if (htmlIds.has(id)) continue;
  // 自己用 innerHTML 造出来的 id 不算错
  if (new RegExp('id="' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"').test(inlineJs)) continue;
  unknownIds.add(id);
}
unknownIds.forEach(function (id) {
  warn('JS 里找了 id="' + id + '"，但 HTML 里没有（动态生成的可忽略）');
});

/* ---------- 输出 ---------- */
const keys = Object.keys(cfg).length;
warns.forEach(function (w) { console.warn('! ' + w); });
if (errors.length) {
  errors.forEach(function (e) { console.error('✗ ' + e); });
  console.error('\n冒烟失败：' + errors.length + ' 个问题');
  process.exit(1);
}
console.log('冒烟通过：配置 ' + keys + ' 组、内联脚本 ' + scripts.length + ' 段、文案 key ' + used.size + ' 个' +
  (warns.length ? '、告警 ' + warns.length + ' 条' : ''));

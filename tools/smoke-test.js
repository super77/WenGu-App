/* 温故 WenGu —— 冒烟测试
 *
 *   node tools/smoke-test.js
 *
 * 不做浏览器渲染，只做那些「改完一定会翻车、但肉眼看不出来」的检查：
 *   1. 必需文件在不在
 *   2. 明文能不能 require，加密产物和明文是否同步（忘跑 encode-config 会在这里拦下）
 *   3. index.html 的内联脚本语法过不过（等价 node --check，但不用临时文件）
 *   4. 页面上 data-s / data-s-attr 用到的文案 key，配置里都有
 *   5. 脚本里 T.xxx 引用的文案 key，配置里都有（漏了会显示 undefined）
 *   6. JS 里 getElementById(...) 找的 id，HTML 里大抵存在（动态生成的只告警）
 *   7. 知识点库：字段齐全、id 不重复、母题引用得到、条数不过少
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
const KB_PLAIN = path.join(__dirname, 'knowledge.plain.js');
const KB_ENC = path.join(ROOT, 'wengu.knowledge.js');

const errors = [];
const warns = [];

function fail(msg) { errors.push(msg); }
function warn(msg) { warns.push(msg); }

function read(p) { return fs.readFileSync(p, 'utf8'); }

/* ---------- 1. 文件 ---------- */
['index.html', '404.html', 'wengu.config.js', 'wengu.knowledge.js',
  'tools/encode-config.js', 'tools/config.plain.js', 'tools/knowledge.plain.js']
  .forEach(function (rel) {
    if (!fs.existsSync(path.join(ROOT, rel))) fail('缺文件：' + rel);
  });
if (errors.length) {
  errors.forEach(function (e) { console.error('✗ ' + e); });
  process.exit(1);
}

const html = read(HTML);
const cfg = require(PLAIN);

// 主程序和样式已经从 index.html 拆出去了（tools/split-assets.js），有就一起查
const APP = path.join(ROOT, 'wengu.app.js');
const CSS = path.join(ROOT, 'wengu.css');
const hasApp = fs.existsSync(APP);
if (hasApp && !fs.existsSync(CSS)) fail('有 wengu.app.js 但缺 wengu.css：拆文件要一起拆');
if (hasApp && !/wengu\.app\.js/.test(html)) fail('index.html 没有引用 wengu.app.js');
if (fs.existsSync(CSS) && !/wengu\.css/.test(html)) fail('index.html 没有引用 wengu.css');

/* ---------- 2. 密文 ↔ 明文 同步 ---------- */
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

function decryptFile(encPath) {
  const text = read(encPath);
  const hit = (text.match(/decode\('([^']+)'\)/) || [])[1];
  if (!hit) return null;
  return JSON.parse(xorBuf(Buffer.from(hit, 'base64'), KEY).toString('utf8').replace(/^WG1\|/, ''));
}

const enc = read(ENC);
const dec = decryptFile(ENC);
if (!dec) {
  fail('wengu.config.js 里找不到密文，文件可能被手改过');
} else if (JSON.stringify(dec) !== JSON.stringify(cfg)) {
  fail('wengu.config.js 与 tools/config.plain.js 不一致：改完文案要跑 node tools/encode-config.js');
}

const kb = require(KB_PLAIN);
const kbEncText = read(KB_ENC);
const kbDec = decryptFile(KB_ENC);
if (!kbDec) {
  fail('wengu.knowledge.js 里找不到密文，文件可能被手改过');
} else if (JSON.stringify(kbDec) !== JSON.stringify(kb)) {
  fail('wengu.knowledge.js 与 tools/knowledge.plain.js 不一致：改完知识点要跑 node tools/encode-config.js');
}

/* ---------- 3. 脚本语法（外链主程序 + 残留的内联脚本） ---------- */
const scripts = [];
const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
let m;
while ((m = re.exec(html))) {
  const attrs = m[1] || '';
  if (/\bsrc=/.test(attrs)) continue;
  if (/\btype=/.test(attrs) && !/type="(text\/javascript|module)"/.test(attrs)) continue;
  scripts.push(m[2]);
}
if (hasApp) scripts.push(read(APP));
if (!scripts.length) fail('既没有 wengu.app.js，index.html 里也没有内联脚本');
scripts.forEach(function (code, i) {
  try {
    new vm.Script(code, { filename: 'index-inline-' + i + '.js' });
  } catch (e) {
    fail('第 ' + (i + 1) + ' 段脚本语法错误：' + e.message);
  }
});
const inlineJs = scripts.join('\n;\n');
const scriptCount = hasApp ? (scripts.length - 1) : scripts.length;

if (!/wg\.config\.js|wengu\.config\.js/.test(html)) fail('index.html 没有引用 wengu.config.js');
if (!/window\.WG/.test(enc)) fail('wengu.config.js 没有挂 window.WG');
if (!/wengu\.knowledge\.js/.test(html)) fail('index.html 没有引用 wengu.knowledge.js');
if (!/window\.WGK/.test(kbEncText)) fail('wengu.knowledge.js 没有挂 window.WGK');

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

/* ---------- 7. 知识点库 ---------- */
const points = kb.points || [];
const patterns = kb.patterns || [];

if (points.length < 10) fail('知识点只有 ' + points.length + ' 条，首批不该少于 10 条');

const patIds = new Set(patterns.map(function (p) { return p.id; }));
const kpIds = new Set();
const KNOWN_TYPES = [
  // 语文
  '古诗', '名言', '日积月累', '课文', '字词', '阅读', '习作',
  // 数学
  '数与运算', '测量', '图形与几何', '统计与概率',
  // 英语
  '单词', '句型', '语音'
];

points.forEach(function (p, idx) {
  const tag = p.id || ('points[' + idx + ']');
  ['id', 'subject', 'book', 'unit', 'type', 'name'].forEach(function (f) {
    if (!p[f]) fail('知识点 ' + tag + ' 缺字段 ' + f);
  });
  if (typeof p.unitNo !== 'number') fail('知识点 ' + tag + ' 的 unitNo 必须是数字');
  if (!Array.isArray(p.keys) || !p.keys.length) fail('知识点 ' + tag + ' 没有 keys，自动识别会失效');
  if (p.type && KNOWN_TYPES.indexOf(p.type) < 0) warn('知识点 ' + tag + ' 的 type 不在约定范围：' + p.type);
  if (kpIds.has(p.id)) fail('知识点 id 重复：' + p.id);
  kpIds.add(p.id);
  (p.patterns || []).forEach(function (pid) {
    if (!patIds.has(pid)) fail('知识点 ' + tag + ' 引用了不存在的母题：' + pid);
  });
});

patterns.forEach(function (p) {
  ['id', 'name'].forEach(function (f) {
    if (!p[f]) fail('母题 ' + (p.id || '?') + ' 缺字段 ' + f);
  });
  if (!Array.isArray(p.hints) || !p.hints.length) warn('母题 ' + p.id + ' 没有 hints，题目识别不到它');
  if (!Array.isArray(p.steps) || !p.steps.length) warn('母题 ' + p.id + ' 没有 steps，击破卡片会是空的');
});

/* ---------- 输出 ---------- */
const keys = Object.keys(cfg).length;
warns.forEach(function (w) { console.warn('! ' + w); });
if (errors.length) {
  errors.forEach(function (e) { console.error('✗ ' + e); });
  console.error('\n冒烟失败：' + errors.length + ' 个问题');
  process.exit(1);
}
console.log('冒烟通过：配置 ' + keys + ' 组、知识点 ' + points.length + ' 条 / 母题 ' + patterns.length + ' 个、' +
  (hasApp ? '外链脚本 1 段（wengu.app.js）' : '内联脚本 ' + scriptCount + ' 段') +
  '、文案 key ' + used.size + ' 个' +
  (warns.length ? '、告警 ' + warns.length + ' 条' : ''));

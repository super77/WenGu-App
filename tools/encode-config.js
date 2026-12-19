/* 温故 WenGu —— 加密工具（配置 + 知识点库）
 *
 *   node tools/encode-config.js           生成 wengu.config.js 与 wengu.knowledge.js
 *   node tools/encode-config.js --dump    把 wengu.config.js 解回明文
 *   node tools/encode-config.js --dump-kb 把 wengu.knowledge.js 解回明文
 *
 * 做法：JSON → UTF-8 → 伪随机流异或（FNV-1a 播种的 xorshift32）→ Base64，
 * 明文头部带 "WG1|" 校验标记，解码不对就直接抛错。
 * 说明：前端没有真正的秘密可言，这层是「防随手翻看 / 防搜索关键词」的混淆级保护；
 * 真要藏 API Key，必须放后端。
 */
const fs = require('fs');
const path = require('path');

const KEY = 'WenGu·2026·focus';
const MAGIC = 'WG1|';

const JOBS = [
  {
    name: '配置',
    src: path.join(__dirname, 'config.plain.js'),
    out: path.join(__dirname, '..', 'wengu.config.js'),
    global: 'WG',
    hint: '需要改文案 / 时长 / 颜色 / 版式：编辑 tools/config.plain.js，然后执行 node tools/encode-config.js'
  },
  {
    name: '知识点库',
    src: path.join(__dirname, 'knowledge.plain.js'),
    out: path.join(__dirname, '..', 'wengu.knowledge.js'),
    global: 'WGK',
    hint: '需要改知识点 / 母题：编辑 tools/knowledge.plain.js，然后执行 node tools/encode-config.js'
  }
];

function stream(seed, len) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let x = h || 1;
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    out[i] = x & 255;
  }
  return out;
}

function xorBuffer(buf, seed) {
  const ks = stream(seed, buf.length);
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ ks[i];
  return out;
}

function encrypt(obj) {
  const plain = MAGIC + JSON.stringify(obj);
  return xorBuffer(Buffer.from(plain, 'utf8'), KEY).toString('base64');
}

function decrypt(b64) {
  return xorBuffer(Buffer.from(b64, 'base64'), KEY).toString('utf8');
}

function template(job, b64) {
  return `/* 温故 WenGu · ${job.name}（${b64.length} 字节密文）
 * 本文件由 tools/encode-config.js 生成，请勿手改。
 * ${job.hint}
 */
(function () {
  'use strict';

  var KEY = ['WenGu', '2026', 'focus'].join('·');
  var MAGIC = 'WG1|';

  function stream(seed, len) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    var x = h || 1;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      x = (x ^ (x << 13)) >>> 0;
      x = (x ^ (x >>> 17)) >>> 0;
      x = (x ^ (x << 5)) >>> 0;
      out[i] = x & 255;
    }
    return out;
  }

  function decode(b64) {
    var bin = atob(b64);
    var n = bin.length;
    var bytes = new Uint8Array(n);
    for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    var ks = stream(KEY, n);
    for (var i = 0; i < n; i++) bytes[i] ^= ks[i];
    return new TextDecoder('utf-8').decode(bytes);
  }

  var raw;
  try {
    raw = decode('${b64}');
  } catch (e) {
    throw new Error('WenGu ${job.name}解码失败：${path.basename(job.out)} 可能损坏');
  }
  if (raw.indexOf(MAGIC) !== 0) {
    throw new Error('WenGu ${job.name}校验失败：请重新执行 tools/encode-config.js');
  }

  window.${job.global} = Object.freeze(JSON.parse(raw.slice(MAGIC.length)));
})();
`;
}

function dump(file) {
  const text = fs.readFileSync(file, 'utf8');
  const b64 = (text.match(/decode\('([^']+)'\)/) || [])[1];
  if (!b64) { console.error('没在 ' + path.basename(file) + ' 里找到密文'); process.exit(1); }
  console.log(JSON.stringify(JSON.parse(decrypt(b64).replace(MAGIC, '')), null, 2));
}

function bumpIndex(job, ver) {
  const idx = path.join(__dirname, '..', 'index.html');
  if (!fs.existsSync(idx)) return;
  const name = path.basename(job.out).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const txt = fs.readFileSync(idx, 'utf8');
  // g：head 里的 <link rel=preload> 和页面中段的 <script src> 要一起换，否则会重复下载
  const re = new RegExp('(\\.\\/' + name + '\\?v=)[^"\\s]*', 'g');
  if (!re.test(txt)) return;
  const next = txt.replace(re, '$1' + ver);
  if (next !== txt) fs.writeFileSync(idx, next, 'utf8');
}

/* 顺带把所有外链资源的版本号一起换新（wengu.app.js / wengu.css / …）
 * 不然改了主程序或样式，浏览器还在用缓存的旧文件，页面上看不出改动 */
function bumpAssets(ver) {
  const idx = path.join(__dirname, '..', 'index.html');
  if (!fs.existsSync(idx)) return 0;
  const txt = fs.readFileSync(idx, 'utf8');
  const re = /(\.\/[A-Za-z0-9_.-]+\.(?:js|css)\?v=)[^"\s]*/g;
  let n = 0;
  const next = txt.replace(re, function (all, head) { n += 1; return head + ver; });
  if (n && next !== txt) fs.writeFileSync(idx, next, 'utf8');
  return n;
}

function encode(job) {
  if (!fs.existsSync(job.src)) {
    // 明文源是 gitignore 的，别人 clone 下来只有密文：跳过，不报错
    console.log('跳过' + job.name + '：没有 ' + path.relative(process.cwd(), job.src) + '（只留现有密文）');
    return;
  }

  delete require.cache[require.resolve(job.src)];
  const data = require(job.src);
  const b64 = encrypt(data);

  // 自检：解回来必须和原文一致，否则不写文件
  const round = JSON.parse(decrypt(b64).replace(MAGIC, ''));
  if (JSON.stringify(round) !== JSON.stringify(data)) {
    console.error(job.name + '自检失败：加密结果无法还原，已中止');
    process.exit(1);
  }

  fs.writeFileSync(job.out, template(job, b64), 'utf8');
  // 换掉 index.html 里的 ?v=，否则浏览器会一直用缓存里的旧配置
  const ver = Date.now().toString(36);
  bumpIndex(job, ver);
  const extra = job.global === 'WGK'
    ? '，知识点 ' + (data.points || []).length + ' 条、母题 ' + (data.patterns || []).length + ' 个'
    : '，配置项 ' + Object.keys(data).length + ' 组';
  console.log('已生成 ' + job.out);
  console.log('  密文 ' + b64.length + ' 字符' + extra);
}

function main() {
  const arg = process.argv[2];
  if (arg === '--dump') return dump(JOBS[0].out);
  if (arg === '--dump-kb') return dump(JOBS[1].out);

  JOBS.forEach(encode);

  // 所有外链资源（主程序、样式、配置）统一换一个新版本号：改哪份都只重下哪份，但都拿最新的
  const n = bumpAssets(Date.now().toString(36));
  if (n) console.log('已刷新 ' + n + ' 处资源版本号（?v=）');
}

main();

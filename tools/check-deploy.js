#!/usr/bin/env node
'use strict';

/**
 * 部署前自检（CI 用）：只依赖仓库里真实存在的文件。
 *
 * 为什么不直接用 smoke-test.js：那个要读 tools/config.plain.js（明文源，故意不进仓库），
 * CI 上没有它。这里改查"能不能跑起来、发出去的东西齐不齐"：
 *   1. 三个 js 语法是否正常
 *   2. 加密配置能不能解出文案（解不开 = 白屏）
 *   3. index.html 引用的本地文件是否都在、?v= 是否统一
 *   4. deploy.yml 的白名单有没有漏掉新加的文件（漏了线上就 404）
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let bad = 0;
let warn = 0;

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function ok(m) { console.log('  ok   ' + m); }
function fail(m) { console.log('  FAIL ' + m); bad++; }
function soft(m) { console.log('  warn ' + m); warn++; }

/* ---------- 1. 语法 ---------- */
/* 脚本清单从 index.html 里取：加一个文件不用回来改这里 */
const html0 = read('index.html');
const scriptFiles = [];
const srcRe = /<script src="\.\/([\w.\-]+\.js)(?:\?v=[\w]*)?"/g;
let sm;
while ((sm = srcRe.exec(html0))) scriptFiles.push(sm[1]);

if (!scriptFiles.length) fail('index.html 里没找到任何 <script src>');
scriptFiles.forEach((f) => {
  if (!fs.existsSync(path.join(ROOT, f))) { fail(f + ' 不存在'); return; }
  try {
    new vm.Script(read(f), { filename: f });
    ok(f + ' 语法正常');
  } catch (e) {
    fail(f + ' 语法错误：' + e.message);
  }
});

/* ---------- 2. 配置能不能解开 ---------- */
try {
  const sandbox = { window: {}, atob, TextDecoder, console };
  vm.createContext(sandbox);
  vm.runInContext(read('wengu.config.js'), sandbox);
  const cfg = sandbox.window.WG;
  if (!cfg || !cfg.text) {
    fail('wengu.config.js 没解出配置（页面会白屏）');
  } else {
    const keys = Object.keys(cfg.text).length;
    if (keys < 400) fail('文案只有 ' + keys + ' 个 key，明显比平时少（正常 500+）');
    else ok('配置解开：文案 ' + keys + ' 个 key、活动 ' + (cfg.activities || []).length + ' 个');
  }
} catch (e) {
  fail('wengu.config.js 解码抛错：' + e.message);
}

/* ---------- 3. index.html 的外链 ---------- */
const html = read('index.html');
const refRe = /(?:src|href)="\.\/([\w.\-]+\.(?:js|css|png|svg|ico|json))(?:\?v=([\w]+))?"/g;
const refs = [];
let m;
while ((m = refRe.exec(html))) refs.push({ file: m[1], v: m[2] || '' });

const missing = refs.filter((r) => !fs.existsSync(path.join(ROOT, r.file)));
if (missing.length) fail('index.html 引用了不存在的文件：' + missing.map((r) => r.file).join('、'));
else ok('index.html 引用的 ' + refs.length + ' 个本地文件都在');

const versions = Array.from(new Set(refs.filter((r) => r.v).map((r) => r.v)));
if (versions.length > 1) soft('?v= 不统一（' + versions.join(' / ') + '），改完记得跑 node tools/encode-config.js');
else if (versions.length === 1) ok('?v= 统一为 ' + versions[0]);

/* ---------- 4. 部署白名单 ---------- */
try {
  const deploy = read('.github/workflows/deploy.yml');
  const listed = (deploy.match(/cp [^\n]+ dist\//g) || []).join('\n');
  const forgotten = refs.filter((r) => !listed.includes(r.file));
  if (forgotten.length) fail('deploy.yml 的 cp 白名单漏了：' + forgotten.map((r) => r.file).join('、') + '（线上会 404）');
  else ok('部署白名单覆盖了页面引用的所有文件');

  // 离线外壳不走 src/href，上面的正则抓不到，单独查一遍
  ['sw.js', 'manifest.webmanifest'].forEach((f) => {
    if (!fs.existsSync(path.join(ROOT, f))) fail(f + ' 不存在（离线打开与「添加到主屏幕」会失效）');
    else if (!listed.includes(f)) fail('deploy.yml 的 cp 白名单漏了 ' + f + '（线上会 404）');
    else ok(f + ' 已列入部署白名单');
  });

  // 离线外壳清单必须带上页面里那些 ?v= 资源，少一个断网首开就是白屏
  const swSrc = read('sw.js');
  const shellMissing = refs.filter((r) => r.v && !swSrc.includes(r.file + '?v=')).map((r) => r.file);
  if (shellMissing.length) fail('sw.js 的 SHELL 漏了：' + shellMissing.join('、') + '（断网首开会白屏）');
  else ok('sw.js 的离线清单覆盖了带版本号的资源');
} catch (e) {
  soft('读不到 deploy.yml，跳过白名单检查');
}

/* ---------- 收尾 ---------- */
if (bad) {
  console.log('\n自检未通过：' + bad + ' 项失败。');
  process.exit(1);
}
console.log('\n自检通过' + (warn ? '（' + warn + ' 条提醒）' : '') + '。');

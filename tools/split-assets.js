/* 温故 WenGu —— 把单文件拆成「小入口 + 外链 CSS / JS」
 *
 *   node tools/split-assets.js
 *
 * 做三件事（已经拆过就什么都不做）：
 *   1. index.html 里 <style>…</style> → wengu.css，换成 <link rel="stylesheet">
 *   2. index.html 里最后一段内联 <script> → wengu.app.js，换成 <script src>
 *   3. 三处引用都带上 ?v= 版本号，之后由 tools/encode-config.js 统一换新
 *
 * 为什么拆：HTML 从 433 KB 降到 ~37 KB，浏览器能先把骨架拉到、再并行取样式和脚本；
 * 三份文件各带版本号，改哪份只重新下哪份，二次打开基本全命中缓存。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IDX = path.join(ROOT, 'index.html');
const CSS = path.join(ROOT, 'wengu.css');
const APP = path.join(ROOT, 'wengu.app.js');

const CSS_HEAD = '/* 温故 WenGu · 样式（由 tools/split-assets.js 从 index.html 拆出，请勿在两处同时改） */\n';
const APP_HEAD = '/* 温故 WenGu · 主程序（由 tools/split-assets.js 从 index.html 拆出，请勿在两处同时改） */\n';

function kb(s) { return Math.round(Buffer.byteLength(s, 'utf8') / 1024 * 10) / 10; }
function ver() { return Date.now().toString(36); }

function main() {
  if (!fs.existsSync(IDX)) { console.error('找不到 index.html'); process.exit(1); }
  const html = fs.readFileSync(IDX, 'utf8');

  if (/href="\.\/wengu\.css/.test(html) || /src="\.\/wengu\.app\.js/.test(html)) {
    console.log('已经拆过了：index.html 里现在引用的是外链 wengu.css / wengu.app.js，不再重复拆');
    return;
  }

  // ---- CSS ----
  const s1 = html.indexOf('<style>');
  const e1 = html.indexOf('</style>');
  if (s1 < 0 || e1 < 0) { console.error('index.html 里没找到 <style>…</style>'); process.exit(1); }
  const css = html.slice(s1 + '<style>'.length, e1);

  // ---- 主脚本：body 末尾最后一段没有 src 的 <script> ----
  const s2 = html.lastIndexOf('<script>');
  const e2 = html.lastIndexOf('</script>');
  if (s2 < 0 || e2 < 0 || e2 < s2) { console.error('index.html 里没找到主脚本 <script>…</script>'); process.exit(1); }
  const js = html.slice(s2 + '<script>'.length, e2);

  const v = ver();

  let next = html.slice(0, s2) + '<script src="./wengu.app.js?v=' + v + '"></script>' + html.slice(e2 + '</script>'.length);
  next = next.slice(0, s1) + '<link rel="stylesheet" href="./wengu.css?v=' + v + '">' + next.slice(e1 + '</style>'.length);

  fs.writeFileSync(CSS, CSS_HEAD + css.trim() + '\n', 'utf8');
  fs.writeFileSync(APP, APP_HEAD + js.trim() + '\n', 'utf8');
  fs.writeFileSync(IDX, next, 'utf8');

  console.log('已拆出 wengu.css（' + kb(css) + ' KB）与 wengu.app.js（' + kb(js) + ' KB）');
  console.log('index.html 现在 ' + kb(next) + ' KB');
  console.log('记得跑一次 node tools/encode-config.js：会把三处 ?v= 一起换成新的');
}

main();

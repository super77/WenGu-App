/* 一次性脚本：把「写磁盘 JSON」那套同步拆掉，数据回到只存浏览器缓存 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'index.html');
let s = fs.readFileSync(file, 'utf8');

const startMark = '/* ===================== 磁盘同步 =====================';
const endMark = '/* ===================== 工具 ===================== */';
const start = s.indexOf(startMark);
const end = s.indexOf(endMark);
if (start < 0 || end < 0 || end < start) throw new Error('同步模块锚点没找到');
s = s.slice(0, start) + s.slice(end);

const saveOld = [
  'function saveState(quiet) {',
  '  try {',
  '    localStorage.setItem(STORE_KEY, JSON.stringify(state));',
  '  } catch (e) {',
  '    console.warn(T.logSaveFailed, e);',
  '  }',
  '  if (!quiet) syncPush();          // 顺手把这份写到电脑磁盘上（本机服务没开就只是本地保存）',
  '}'
].join('\n');
const saveNew = [
  'function saveState() {',
  '  try {',
  '    localStorage.setItem(STORE_KEY, JSON.stringify(state));',
  '  } catch (e) {',
  '    console.warn(T.logSaveFailed, e);',
  '  }',
  '}'
].join('\n');
if (s.indexOf(saveOld) < 0) throw new Error('saveState 原文没找到');
s = s.replace(saveOld, saveNew);

const initOld = '  initImport();\n  syncRev = loadSyncRev();\n  syncPull();\n';
const initNew = '  initImport();\n';
if (s.indexOf(initOld) < 0) throw new Error('init 里的 syncPull 没找到');
s = s.replace(initOld, initNew);

const hideOld = [
  '',
  '  // 关页面 / 切到后台前，把还在防抖里没写盘的那一份赶紧送出去',
  '  window.addEventListener(\'pagehide\', function () {',
  '    if (!syncTimer) return;',
  '    clearTimeout(syncTimer);',
  '    syncTimer = null;',
  '    syncPushNow();',
  '  });',
  ''
].join('\n');
if (s.indexOf(hideOld) < 0) throw new Error('pagehide 块没找到');
s = s.replace(hideOld, '');

// 兼容：代码里若还有 saveState(true)，参数会被忽略，不用改调用点
fs.writeFileSync(file, s);
console.log('已拆掉磁盘同步，剩余 sync 引用：' + (s.match(/sync(Push|Pull|Rev|Usable|Timer)|SYNC_API/g) || []).length);

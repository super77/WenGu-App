/* 温故 WenGu · 知识点库（6392 字节密文）
 * 本文件由 tools/encode-config.js 生成，请勿手改。
 * 需要改知识点 / 母题：编辑 tools/knowledge.plain.js，然后执行 node tools/encode-config.js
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
    raw = decode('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');
  } catch (e) {
    throw new Error('WenGu 知识点库解码失败：wengu.knowledge.js 可能损坏');
  }
  if (raw.indexOf(MAGIC) !== 0) {
    throw new Error('WenGu 知识点库校验失败：请重新执行 tools/encode-config.js');
  }

  window.WGK = Object.freeze(JSON.parse(raw.slice(MAGIC.length)));
})();

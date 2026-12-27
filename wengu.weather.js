/* 温故 WenGu · 天气
 * 天气预报卡、穿衣建议、地点切换、在校天气。
 * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */
/* ===================== 天气 ===================== */
// 天气码 → 图标 + 中文，码表在配置里
function wxInfo(code) {
  const hit = CFG.weatherCodes[String(code)];
  return hit ? { ico: hit[0], label: hit[1] }
             : { ico: CFG.weather.fallbackIco, label: CFG.weather.fallbackLabel };
}

function applyWeather(w) {
  renderWx(w);
}

/* km/h 换成中国的几级风；方向按 45° 一档 */
function windLevel(kmh) {
  if (typeof kmh !== 'number') return null;
  const lim = (CFG.weather.wind && CFG.weather.wind.limits) || [];
  let lv = 0;
  for (let i = 0; i < lim.length; i++) {
    if (kmh >= lim[i]) lv = i + 1;
    else break;
  }
  return lv;
}

function windDir(deg) {
  const dirs = (CFG.weather.wind && CFG.weather.wind.dirs) || [];
  if (typeof deg !== 'number' || !dirs.length) return '';
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % dirs.length];
}

/* 有风向说「东北风 3 级」，没有就退化成「3 级风」；0 级说无风 */
function windText(kmh, deg) {
  const lv = windLevel(kmh);
  if (lv === null) return '';
  if (lv === 0) return T.wxWindCalm;
  const dir = windDir(deg);
  return dir
    ? tpl(T.wxWind, { dir: dir, level: lv })
    : tpl(T.wxWindShort, { level: lv });
}

/* 天气 tab：今日一行、出门提醒、明天穿什么；没数据就说明没数据 */
function renderWx(w) {
  const line = document.getElementById('wxLine');
  const empty = document.getElementById('wxEmpty');
  const hints = document.getElementById('wxHints');
  if (!line || !empty) return;

  const ok = !!w && typeof w.temp === 'number';
  const info = ok ? wxInfo(w.code) : null;

  line.hidden = !ok;
  empty.hidden = ok;
  if (hints) hints.textContent = '';

  document.getElementById('wxUpdated').textContent = ok && w.at
    ? (w.place
      ? tpl(T.wxUpdatedPlace, { place: w.place, time: wxClock(w.at) })
      : tpl(T.wxUpdated, { time: wxClock(w.at) }))
    : '';

  if (!ok) {
    const nextBox = document.getElementById('wxNext');
    if (nextBox) nextBox.hidden = true;
    renderWxSchool(null);
    return;
  }

  {
    const U = CFG.weather.unit;
    const sep = '<span class="wx-line-sep">' + esc(CFG.weather.barSep) + '</span>';
    const parts = [
      '<span class="wx-line-ico" aria-hidden="true">' + esc(info.ico) + '</span>',
      '<span class="wx-line-desc">' + esc(info.label) + '</span>',
      '<span class="wx-line-temp">' + esc(Math.round(w.temp) + U) + '</span>'
    ];
    if (typeof w.tmax === 'number' && typeof w.tmin === 'number') {
      parts.push(sep, '<span class="wx-line-range">' + esc(tpl(T.wxRangeShort, {
        hi: Math.round(w.tmax) + U,
        lo: Math.round(w.tmin) + U
      })) + '</span>');
    }
    if (typeof w.pop === 'number') {
      parts.push(sep, '<span class="wx-line-pop">' + esc(tpl(T.wxPopShort, { p: Math.round(w.pop) })) + '</span>');
    }
    const wind = windText(w.wind, w.wdir);
    if (wind) {
      parts.push(sep, '<span class="wx-line-wind">' + esc(wind) + '</span>');
    }
    line.innerHTML = parts.join('');
  }

  if (hints) {
    weatherHints(w).forEach(function (text) {
      const li = document.createElement('li');
      li.textContent = text;
      hints.appendChild(li);
    });
  }

  renderWxNext(w);
  renderWxSchool(w);
}

/* 上学 / 放学两头：差得多就把话说明白 —— 早上出门穿多少，放学接人要不要带外套 */
function renderWxSchool(w) {
  const box = document.getElementById('wxSchool');
  if (!box) return;

  const sc = w && w.sc;
  if (!sc || typeof sc.tin !== 'number' || typeof sc.tout !== 'number') {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  const S = (CFG.weather && CFG.weather.school) || {};
  const U = CFG.weather.unit;
  const warn = typeof S.warnDiff === 'number' ? S.warnDiff : 3;
  const big = typeof S.bigDiff === 'number' ? S.bigDiff : 7;
  const outH = typeof S.outHour === 'number' ? S.outHour : 17;

  document.getElementById('wxSchoolDay').textContent = sc.day === 1 ? T.wxSchoolTomorrow : T.wxSchoolToday;
  document.getElementById('wxScInK').textContent = tpl(T.wxSchoolIn, { h: (typeof S.inHour === 'number' ? S.inHour : 8) });
  document.getElementById('wxScOutK').textContent = tpl(T.wxSchoolOut, { h: outH + ':' + (S.outHalf ? '30' : '00') });

  const inEl = document.getElementById('wxScInV');
  const outEl = document.getElementById('wxScOutV');
  inEl.textContent = Math.round(sc.tin) + U;
  outEl.textContent = Math.round(sc.tout) + U;
  outEl.className = 'wx-school-v' + (sc.diff <= -warn ? ' cold' : (sc.diff >= warn ? ' warm' : ''));

  const d = Math.abs(sc.diff);
  const tip = document.getElementById('wxScTip');
  let text = '';
  let cls = 'calm';

  if (sc.diff <= -warn && d >= big) {
    text = tpl(T.wxSchoolBig, { d: d }) + '（' + tpl(T.wxSchoolCold, { d: d }) + '）';
    cls = 'cold';
  } else if (sc.diff <= -warn) {
    text = tpl(T.wxSchoolCold, { d: d });
    cls = 'cold';
  } else if (sc.diff >= warn) {
    text = tpl(T.wxSchoolWarm, { d: d });
  } else {
    text = T.wxSchoolSame;
  }

  tip.textContent = text;
  tip.className = 'wx-school-tip ' + cls;
}

/* 明天穿什么：按最低温选一档，把上装/下装/鞋/配件摊开说清 */
function wxOutfitLevel(tmin) {
  const list = CFG.outfit.levels || [];
  const t = typeof tmin === 'number' ? tmin : 20;
  for (let i = 0; i < list.length; i++) {
    if (t <= list[i].max) return Object.assign({ idx: i }, list[i]);
  }
  const last = list.length ? list[list.length - 1] : {};
  return Object.assign({ idx: list.length - 1, name: '', top: '', bottom: '', shoes: '', extra: '' }, last);
}

function renderWxNext(w) {
  const box = document.getElementById('wxNext');
  if (!box) return;

  const ok = w && typeof w.t2max === 'number' && typeof w.t2min === 'number';
  box.hidden = !ok;
  if (!ok) return;

  const info = typeof w.code2 === 'number' ? wxInfo(w.code2) : null;
  document.getElementById('wxNextDesc').textContent = info ? info.ico + ' ' + info.label : '';

  const hi = Math.round(w.t2max) + CFG.weather.unit;
  const lo = Math.round(w.t2min) + CFG.weather.unit;
  const wind2 = windText(w.wind2);
  document.getElementById('wxNextTemp').textContent =
    tpl(T.wxNextTemp, { hi: hi, lo: lo }) + (wind2 ? CFG.weather.barSep + wind2 : '');

  const lv = wxOutfitLevel(w.t2min);
  const d = lv.draw || {};
  document.getElementById('wxOutfitName').textContent = lv.name;

  // 四行都配单件小图标：图标、文字、小人共用同一份 draw 参数，三处不会打架
  const icTop = { down: 'down', coat: 'coat', long: 'long', tee: 'tee' };
  const icPants = { thick: 'thick', normal: 'pants', short: 'shortpants' };
  const icShoes = { boot: 'boot', sneaker: 'sneaker', sandal: 'sandal' };
  const icExtra = d.hat === 'warm' ? 'cap'
    : (d.hat === 'sun' ? 'sunhat'
      : (d.scarf ? 'scarf' : (d.gloves ? 'gloves' : 'none')));

  const rows = [
    [icTop[d.top] || 'long', T.wxOutfitTop, lv.top],
    [icPants[d.pants] || 'pants', T.wxOutfitBottom, lv.bottom],
    [icShoes[d.shoes] || 'sneaker', T.wxOutfitShoes, lv.shoes],
    [icExtra, T.wxOutfitExtra, lv.extra]
  ];
  document.getElementById('wxOutfitRows').innerHTML = rows.map(function (r) {
    return '<div class="wx-row">' +
      '<span class="wx-row-ico">' + wxIcon(r[0]) + '</span>' +
      '<span class="wx-row-k">' + esc(r[1]) + '</span>' +
      '<span class="wx-row-v">' + esc(r[2]) + '</span>' +
    '</div>';
  }).join('');

  const O = CFG.outfit;
  const tips = [];
  if (typeof w.pop2 === 'number' && w.pop2 >= O.rainPop) {
    tips.push(tpl(T.wxOutfitTipRain, { p: Math.round(w.pop2) }));
  }
  if (w.t2max - w.t2min >= O.diffC) {
    tips.push(tpl(T.wxOutfitTipDiff, { hi: hi, lo: lo }));
  }
  if (typeof w.uv2 === 'number' && w.uv2 >= O.uvHigh) {
    tips.push(tpl(T.wxOutfitTipUv, { uv: Math.round(w.uv2) }));
  }
  document.getElementById('wxOutfitTips').innerHTML = tips.slice(0, 3).map(function (t) {
    return '<li>' + esc(t) + '</li>';
  }).join('');

  document.getElementById('wxChar').innerHTML = wxCharSvg(lv, w);
}

/* 单件衣物小图标：挂在四行文字前面，风格照儿童穿衣指南的清单插画
   宽度固定 26，线细、色块干净，缩小到 24px 还看得清 */
function wxIcon(kind) {
  const C = CFG.outfit.char;
  const k = kind || 'none';
  if (k === 'none') return '';

  const g = ['<svg viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'];
  const sw = ' stroke-width="1.5" stroke-linejoin="round"';

  if (k === 'tee' || k === 'long') {
    const wear = k === 'long'
      ? 'M9 5 Q13 8.2 17 5 L20.8 6.8 L19.4 17.4 L16.4 17 L16.4 21.4 L9.6 21.4 L9.6 17 L6.6 17.4 L5.2 6.8 Z'
      : 'M9 5 Q13 8.2 17 5 L22 8 L19.4 11.6 L17.4 10.8 L17.4 21.4 L8.6 21.4 L8.6 10.8 L6.6 11.6 L4 8 Z';
    g.push('<path d="' + wear + '" fill="' + C.iconBody + '" stroke="' + C.iconLine + '"' + sw + '/>');
    g.push('<path d="M10 5.4 Q13 8.6 16 5.4" fill="none" stroke="' + C.iconLine + '" stroke-width="1.2"/>');
  } else if (k === 'coat') {
    g.push('<path d="M9 5 L5 6.8 L4.2 17.2 L7.2 17.8 L7.2 21.6 L18.8 21.6 L18.8 17.8 L21.8 17.2 L21 6.8 L17 5 Z" fill="' + C.coatLite + '" stroke="' + C.coat + '"' + sw + '/>');
    g.push('<path d="M9.4 5.4 L13 9.8 L16.6 5.4" fill="none" stroke="' + C.coat + '" stroke-width="1.5" stroke-linejoin="round"/>');
    g.push('<line x1="13" y1="10.6" x2="13" y2="21" stroke="' + C.coat + '" stroke-width="1.3"/>');
    g.push('<circle cx="14.6" cy="14" r="0.9" fill="' + C.coat + '"/><circle cx="14.6" cy="17.6" r="0.9" fill="' + C.coat + '"/>');
  } else if (k === 'down') {
    g.push('<path d="M8.8 5.2 L4.6 7 L3.8 17.4 L7 18 L7 21.8 L19 21.8 L19 18 L22.2 17.4 L21.4 7 L17.2 5.2 Z" fill="' + C.coat + '" stroke="' + C.coatDeep + '"' + sw + '/>');
    [10.4, 14, 17.6].forEach(function (y) {
      g.push('<line x1="5.6" y1="' + y + '" x2="20.4" y2="' + y + '" stroke="' + C.umbrella2 + '" stroke-width="1.3" opacity="0.9"/>');
    });
    g.push('<path d="M9.4 5.6 Q13 8.4 16.6 5.6" fill="none" stroke="' + C.umbrella2 + '" stroke-width="1.2"/>');
  } else if (k === 'pants' || k === 'thick' || k === 'shortpants') {
    if (k === 'shortpants') {
      g.push('<path d="M7.6 4.6 H18.4 L19 10.4 L16.6 14.6 H13.8 L13 10.8 L12.2 14.6 H9.4 L7 10.4 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
    } else if (k === 'thick') {
      g.push('<path d="M7 4.4 H19 L19.6 11 L16.6 21.6 H13.6 L13 13.2 L12.4 21.6 H9.4 L6.4 11 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
      g.push('<rect x="9.2" y="19.4" width="3.6" height="2.4" rx="1.2" fill="' + C.umbrella2 + '"/>');
      g.push('<rect x="13.2" y="19.4" width="3.6" height="2.4" rx="1.2" fill="' + C.umbrella2 + '"/>');
    } else {
      g.push('<path d="M7.6 4.6 H18.4 L19 11.4 L16.2 21.4 H13.8 L13 13.4 L12.2 21.4 H9.8 L7 11.4 Z" fill="' + C.pantsLite + '" stroke="' + C.pants + '"' + sw + '/>');
    }
    g.push('<line x1="7.6" y1="7.4" x2="18.4" y2="7.4" stroke="' + C.pants + '" stroke-width="1.2" opacity="0.6"/>');
  } else if (k === 'sneaker') {
    g.push('<path d="M4.4 20 H19.8 Q22 20 22 18 Q22 15.8 19.6 15.4 L15.4 14.6 L12.6 11.6 L9.4 14.4 L5.2 15.2 Q3.8 15.6 3.8 17.4 Q3.8 20 4.4 20 Z" fill="' + C.shoesLite + '" stroke="' + C.shoes + '"' + sw + '/>');
    g.push('<path d="M3.8 18.6 H22" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<path d="M10.6 15.4 L13 17.8" stroke="' + C.shoes + '" stroke-width="1.3" stroke-linecap="round"/>');
    g.push('<path d="M13.4 15.8 L15.4 17.8" stroke="' + C.shoes + '" stroke-width="1.3" stroke-linecap="round"/>');
  } else if (k === 'boot') {
    g.push('<path d="M8.8 5.8 H17.2 L17.8 17 Q17.8 18.6 16.2 18.8 H9.8 Q8.2 18.6 8.2 17 Z" fill="' + C.shoesLite + '" stroke="' + C.shoes + '"' + sw + '/>');
    g.push('<rect x="7.8" y="4.2" width="10.4" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<rect x="7.4" y="18.2" width="11.2" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.shoes + '" stroke-width="1.2"/>');
    g.push('<line x1="13" y1="8" x2="13" y2="16.6" stroke="' + C.shoes + '" stroke-width="1.2" stroke-dasharray="1.6 1.6"/>');
  } else if (k === 'sandal') {
    g.push('<rect x="4.6" y="17.6" width="16.8" height="3.4" rx="1.7" fill="' + C.shoesLite + '" stroke="' + C.shoes + '" stroke-width="1.3"/>');
    g.push('<path d="M6.8 17.6 Q10.8 12.4 14.4 17.6" fill="none" stroke="' + C.shoes + '" stroke-width="2.2" stroke-linecap="round"/>');
    g.push('<path d="M11.6 17.6 Q15.6 12.4 19.2 17.6" fill="none" stroke="' + C.shoes + '" stroke-width="2.2" stroke-linecap="round"/>');
  } else if (k === 'cap') {
    g.push('<path d="M6.4 14.2 Q6.8 4.8 13 4.8 Q19.2 4.8 19.6 14.2 Z" fill="' + C.hatLite + '" stroke="' + C.hat + '"' + sw + '/>');
    g.push('<rect x="4.6" y="12.8" width="16.8" height="3.8" rx="1.9" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.4"/>');
    g.push('<circle cx="13" cy="4.6" r="2.3" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.3"/>');
    g.push('<path d="M6.8 9.6 H19.2" stroke="' + C.hat + '" stroke-width="1.2" opacity="0.7"/>');
  } else if (k === 'sunhat') {
    g.push('<path d="M8.4 14.6 Q9.4 4.8 13 4.8 Q16.6 4.8 17.6 14.6 Z" fill="' + C.hatLite + '" stroke="' + C.hat + '"' + sw + '/>');
    g.push('<ellipse cx="13" cy="14.8" rx="10" ry="3.2" fill="' + C.hatLite + '" stroke="' + C.hat + '" stroke-width="1.4"/>');
    g.push('<rect x="9.2" y="10.8" width="7.6" height="2.6" rx="1.3" fill="' + C.scarf + '" stroke="' + C.hat + '" stroke-width="1"/>');
  } else if (k === 'scarf') {
    g.push('<path d="M4.8 8 Q13 15.4 21.2 8" fill="none" stroke="' + C.scarf + '" stroke-width="5.4" stroke-linecap="round"/>');
    g.push('<path d="M4.8 8 Q13 15.4 21.2 8" fill="none" stroke="' + C.blushLite + '" stroke-width="2" stroke-linecap="round" stroke-dasharray="1.6 2.2"/>');
    g.push('<rect x="13.2" y="10.4" width="4.4" height="10.4" rx="2.2" fill="' + C.scarf + '" stroke="' + C.blushLite + '" stroke-width="1.1"/>');
  } else if (k === 'gloves') {
    g.push('<path d="M8.8 17.4 L8.8 10.4 Q8.8 8.6 10.4 8.6 Q12 8.6 12 10.4 L12 7.6 Q12 5.8 13.6 5.8 Q15.2 5.8 15.2 7.6 L15.2 10.6 Q15.4 8.8 16.8 9 Q18.2 9.2 17.8 10.8 L16.8 17.4 Q16 20.4 13 20.4 Q9.6 20.4 8.8 17.4 Z" fill="' + C.scarf + '" stroke="' + C.blushLite + '" stroke-width="1.2" stroke-linejoin="round"/>');
    g.push('<rect x="8.6" y="16.6" width="9.2" height="3.2" rx="1.6" fill="' + C.umbrella2 + '" stroke="' + C.blushLite + '" stroke-width="1"/>');
  } else {
    return '';
  }

  g.push('</svg>');
  return g.join('');
}

function wxCharSvg(lv, w) {
  const C = CFG.outfit.char;
  const d = lv.draw || {};
  const wea = w || {};
  const top = d.top || 'long';
  const pants = d.pants || 'normal';
  const shoes = d.shoes || 'sneaker';

  const tee = top === 'tee';
  const puff = top === 'down';
  const coat = top === 'coat';
  const rain = typeof wea.pop2 === 'number' && wea.pop2 >= CFG.outfit.rainPop;

  const body = puff ? C.coatDeep : (coat ? C.coat : C.top);
  const edge = C.edge;
  const p = [];

  p.push('<svg viewBox="0 0 100 130" xmlns="http://www.w3.org/2000/svg">');

  // 天空：下雨飘几滴，穿短袖出太阳
  if (rain) {
    p.push('<g stroke="' + C.umbrella + '" stroke-width="2.2" stroke-linecap="round">' +
      '<line x1="15" y1="6" x2="10" y2="16"/>' +
      '<line x1="23" y1="4" x2="18" y2="14"/>' +
      '<line x1="7" y1="16" x2="3" y2="25"/></g>');
  }
  if (tee) {
    p.push('<circle cx="85" cy="14" r="6.4" fill="#ffc94d"/>' +
      '<g stroke="#ffc94d" stroke-width="1.8" stroke-linecap="round">' +
      '<line x1="85" y1="2.4" x2="85" y2="5.4"/>' +
      '<line x1="85" y1="22.6" x2="85" y2="25.6"/>' +
      '<line x1="73.4" y1="14" x2="76.4" y2="14"/>' +
      '<line x1="93.6" y1="14" x2="96.6" y2="14"/></g>');
  }

  // 长发：脑后发底 + 两侧垂到肩下的发卷
  p.push('<circle cx="50" cy="30" r="22" fill="' + C.hair + '"/>');
  p.push('<path d="M28 33 C23 50 22 68 26 82 Q33 85 37 76 C32 60 35 45 36 33 Z" fill="' + C.hair + '"/>');
  p.push('<path d="M72 33 C77 50 78 68 74 82 Q67 85 63 76 C68 60 65 45 64 33 Z" fill="' + C.hair + '"/>');

  // 腿：短裤露小腿 + 条纹袜；加绒裤更粗更深
  if (pants === 'short') {
    p.push('<rect x="44.2" y="94" width="5.4" height="19" rx="2.7" fill="' + C.skin + '"/>');
    p.push('<rect x="50.4" y="94" width="5.4" height="19" rx="2.7" fill="' + C.skin + '"/>');
    p.push('<rect x="43.6" y="109" width="6.6" height="10" rx="3.2" fill="' + C.sock + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.8" y="109" width="6.6" height="10" rx="3.2" fill="' + C.sock + '" stroke="' + edge + '" stroke-width="0.8"/>');
    [111.6, 114.8].forEach(function (y) {
      p.push('<rect x="43.6" y="' + y + '" width="6.6" height="1.7" fill="' + C.sockStripe + '"/>');
      p.push('<rect x="49.8" y="' + y + '" width="6.6" height="1.7" fill="' + C.sockStripe + '"/>');
    });
  } else {
    const lw = pants === 'thick' ? 8.6 : 7.4;
    const lc = pants === 'thick' ? C.pants : C.pantsLite;
    p.push('<rect x="42" y="92" width="' + lw + '" height="23" rx="' + (lw / 2) + '" fill="' + lc + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="' + (58 - lw) + '" y="92" width="' + lw + '" height="23" rx="' + (lw / 2) + '" fill="' + lc + '" stroke="' + edge + '" stroke-width="0.9"/>');
  }

  // 鞋：雪地靴带毛口和白底、凉鞋露脚背、球鞋圆头白边
  if (shoes === 'boot') {
    p.push('<rect x="40.2" y="106" width="9.6" height="20" rx="4.6" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="50.2" y="106" width="9.6" height="20" rx="4.6" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="39.6" y="104.4" width="10.8" height="4.6" rx="2.3" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.6" y="104.4" width="10.8" height="4.6" rx="2.3" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="39.6" y="121.4" width="10.8" height="4.4" rx="2.2" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="49.6" y="121.4" width="10.8" height="4.4" rx="2.2" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<path d="M44.4 110 L44.4 118" stroke="' + C.umbrella2 + '" stroke-width="1.6" stroke-linecap="round" opacity="0.9"/>');
    p.push('<path d="M54.4 110 L54.4 118" stroke="' + C.umbrella2 + '" stroke-width="1.6" stroke-linecap="round" opacity="0.9"/>');
  } else if (shoes === 'sandal') {
    p.push('<rect x="38.4" y="120.4" width="15.2" height="3.2" rx="1.6" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="46.4" y="120.4" width="15.2" height="3.2" rx="1.6" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<ellipse cx="46" cy="120.4" rx="6.8" ry="3.4" fill="' + C.skin + '"/>');
    p.push('<ellipse cx="54" cy="120.4" rx="6.8" ry="3.4" fill="' + C.skin + '"/>');
    p.push('<path d="M39.8 120.2 Q46 115.8 52.2 120.2" stroke="' + C.shoes + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>');
    p.push('<path d="M47.8 120.2 Q54 115.8 60.2 120.2" stroke="' + C.shoes + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>');
  } else {
    p.push('<ellipse cx="46" cy="119.6" rx="8.4" ry="5" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<ellipse cx="54" cy="119.6" rx="8.4" ry="5" fill="' + C.shoes + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="38.2" y="120.2" width="15.6" height="3.4" rx="1.7" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<rect x="46.2" y="120.2" width="15.6" height="3.4" rx="1.7" fill="' + C.sole + '" stroke="' + edge + '" stroke-width="0.8"/>');
    p.push('<path d="M41.6 116.8 L44 119.2" stroke="' + C.umbrella2 + '" stroke-width="1.3" stroke-linecap="round"/>');
    p.push('<path d="M49.6 116.8 L52 119.2" stroke="' + C.umbrella2 + '" stroke-width="1.3" stroke-linecap="round"/>');
  }

  // 裤腰 + 短裤的裤腿
  p.push('<rect x="39.5" y="83" width="21" height="13" rx="5.6" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
  if (pants === 'short') {
    p.push('<rect x="43.4" y="92" width="7" height="8" rx="3.2" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
    p.push('<rect x="49.6" y="92" width="7" height="8" rx="3.2" fill="' + C.pants + '" stroke="' + edge + '" stroke-width="0.9"/>');
  }

  // 手臂：一只手举起来打招呼，一只手垂着；短袖露小臂
  const sleeve = tee ? C.skin : body;
  p.push('<path d="M32 66 Q22 61 18 49" stroke="' + sleeve + '" stroke-width="9.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M68 66 Q72 74 72 82" stroke="' + sleeve + '" stroke-width="9.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');
  if (tee) {
    p.push('<path d="M32 65 Q26 66 23.4 70.4" stroke="' + body + '" stroke-width="10.4" fill="none" stroke-linecap="round"/>');
    p.push('<path d="M68 65 Q71.6 68 72.4 72" stroke="' + body + '" stroke-width="10.4" fill="none" stroke-linecap="round"/>');
  }

  // 手：戴手套就换手套色，加一个小拇指和腕口
  const hands = [[17, 45.5], [72, 86]];
  hands.forEach(function (h) {
    if (d.gloves) {
      p.push('<circle cx="' + h[0] + '" cy="' + h[1] + '" r="5.8" fill="' + C.scarf + '" stroke="' + edge + '" stroke-width="0.8"/>');
      p.push('<circle cx="' + (h[0] + 3.6) + '" cy="' + (h[1] + 3.4) + '" r="1.9" fill="' + C.scarf + '" stroke="' + edge + '" stroke-width="0.7"/>');
    } else {
      p.push('<circle cx="' + h[0] + '" cy="' + h[1] + '" r="5.2" fill="' + C.skin + '"/>');
    }
  });

  // 上衣：羽绒最蓬、外套次之、长袖短袖最贴身
  p.push(puff
    ? '<path d="M25 62 Q50 50 75 62 L78 95 Q50 103 22 95 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'
    : (coat
      ? '<path d="M27 62 Q50 52 73 62 L76 95 Q50 101 24 95 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'
      : '<path d="M30 62 Q50 55 70 62 L71 93 Q50 98 29 93 Z" fill="' + body + '" stroke="' + edge + '" stroke-width="1"/>'));

  // 细节：羽绒压绗缝 + 中缝，外套翻领 + 扣子，其余圆领
  if (puff) {
    ['M27 73 Q50 77 73 73', 'M25.2 83 Q50 87 74.8 83', 'M23.4 92 Q50 96 76.6 92'].forEach(function (d2) {
      p.push('<path d="' + d2 + '" stroke="' + C.coatLite + '" stroke-width="1.5" fill="none" opacity="0.8"/>');
    });
    p.push('<line x1="50" y1="59" x2="50" y2="98" stroke="' + C.coatLite + '" stroke-width="1.6" opacity="0.85"/>');
  } else if (coat) {
    p.push('<path d="M42.5 60 L50 75 L57.5 60" stroke="' + C.coatLite + '" stroke-width="2.6" fill="none" stroke-linejoin="round"/>');
    [80, 87, 93].forEach(function (y) {
      p.push('<circle cx="50" cy="' + y + '" r="1.5" fill="' + C.coatLite + '"/>');
    });
  } else {
    p.push('<path d="M43.6 61 Q50 66.6 56.4 61" stroke="' + edge + '" stroke-width="1.6" fill="none"/>');
  }

  // 围巾：压在脖子下面，不挡下巴
  if (d.scarf) {
    p.push('<rect x="33" y="52" width="34" height="10" rx="5" fill="' + C.scarf + '"/>');
    p.push('<rect x="33" y="55.6" width="34" height="1.8" fill="' + C.umbrella2 + '" opacity="0.65"/>');
    p.push('<rect x="36.6" y="58.6" width="8.4" height="15.4" rx="4.2" fill="' + C.scarf + '"/>');
    p.push('<rect x="36.6" y="64.2" width="8.4" height="1.8" fill="' + C.umbrella2 + '" opacity="0.65"/>');
  }

  // 头：圆脸、刘海、两侧垂发
  p.push('<ellipse cx="50" cy="35" rx="18.5" ry="16.5" fill="' + C.skin + '"/>');
  p.push('<path d="M31.5 30 Q34 11 50 11 Q66 11 68.5 30 Q60 22 50 25 Q40 22 31.5 30 Z" fill="' + C.hair + '"/>');
  p.push('<rect x="29.5" y="26" width="7.4" height="24" rx="3.6" fill="' + C.hair + '"/>');
  p.push('<rect x="63.1" y="26" width="7.4" height="24" rx="3.6" fill="' + C.hair + '"/>');

  // 眉毛、大眼睛（两个高光）、腮红、张嘴笑
  p.push('<path d="M37.8 31.8 Q41.4 29.6 45 31.8" stroke="' + C.brow + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>');
  p.push('<path d="M55 31.8 Q58.6 29.6 62.2 31.8" stroke="' + C.brow + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>');
  p.push('<ellipse cx="42.5" cy="39" rx="3.6" ry="4.6" fill="' + C.eye + '"/>');
  p.push('<ellipse cx="57.5" cy="39" rx="3.6" ry="4.6" fill="' + C.eye + '"/>');
  p.push('<circle cx="43.8" cy="37.2" r="1.6" fill="#fff"/>');
  p.push('<circle cx="58.8" cy="37.2" r="1.6" fill="#fff"/>');
  p.push('<circle cx="41.6" cy="41.2" r="0.9" fill="#fff" opacity="0.75"/>');
  p.push('<circle cx="56.6" cy="41.2" r="0.9" fill="#fff" opacity="0.75"/>');
  p.push('<ellipse cx="35.5" cy="45" rx="4.2" ry="2.8" fill="' + C.cheek + '" opacity="0.9"/>');
  p.push('<ellipse cx="64.5" cy="45" rx="4.2" ry="2.8" fill="' + C.cheek + '" opacity="0.9"/>');
  p.push('<path d="M45.4 45.8 Q50 48.2 54.6 45.8 Q50 52.8 45.4 45.8 Z" fill="' + C.lip + '"/>');

  // 帽子：毛线帽带绒球 / 宽檐遮阳帽
  if (d.hat === 'warm') {
    p.push('<path d="M28 27 Q29 4.5 50 4.5 Q71 4.5 72 27 Z" fill="' + C.hat + '"/>');
    p.push('<rect x="26" y="22" width="48" height="8" rx="4" fill="' + C.hat + '"/>');
    p.push('<rect x="26" y="25.4" width="48" height="1.8" fill="' + C.umbrella2 + '" opacity="0.55"/>');
    p.push('<circle cx="50" cy="6" r="5" fill="' + C.hat + '"/>');
  } else if (d.hat === 'sun') {
    p.push('<ellipse cx="50" cy="27" rx="23" ry="5.6" fill="' + C.hat + '"/>');
    p.push('<path d="M37.5 27 Q39.5 8.5 50 8.5 Q60.5 8.5 62.5 27 Z" fill="' + C.hat + '"/>');
    p.push('<rect x="38.4" y="22.2" width="23.2" height="4.6" rx="2.3" fill="' + C.scarf + '"/>');
  }

  // 下雨天手里来把小伞
  if (rain) {
    p.push('<g transform="translate(74 88) rotate(-10)">' +
      '<path d="M-13 -10 Q0 -28 13 -10 Z" fill="' + C.umbrella + '" stroke="' + edge + '" stroke-width="0.9"/>' +
      '<path d="M-13 -10 Q-6.5 -5 0 -10 Q6.5 -5 13 -10 Z" fill="' + C.umbrella + '" stroke="' + edge + '" stroke-width="0.9"/>' +
      '<line x1="0" y1="-28" x2="0" y2="-20" stroke="' + C.brow + '" stroke-width="1.8" stroke-linecap="round"/>' +
      '<line x1="0" y1="-10" x2="0" y2="10" stroke="' + C.brow + '" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M0 10 q0 4.6 -4.6 4.6" stroke="' + C.brow + '" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>');
  }

  p.push('</svg>');
  return p.join('');
}

function wxClock(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* 提示规则写在配置里：命中哪条说哪句，同组只留第一条（别把「冷」说两遍） */
function weatherHints(w) {
  const rules = CFG.weather.hints || [];
  const seen = {};
  const out = [];

  rules.forEach(function (r) {
    const v = w[r.key];
    if (typeof v !== 'number') return;
    if (typeof r.gte === 'number' && v < r.gte) return;
    if (typeof r.lte === 'number' && v > r.lte) return;

    const group = r.group || r.key;
    if (seen[group]) return;
    seen[group] = true;

    out.push(tpl(r.text, {
      p: Math.round(typeof w.pop === 'number' ? w.pop : 0),
      t: Math.round(v) + CFG.weather.unit
    }));
  });

  return out.slice(0, CFG.weather.maxHints || 2);
}

function readWeatherCache() {
  try {
    const c = JSON.parse(localStorage.getItem(WX_KEY) || 'null');
    if (!c || c.v !== CFG.weather.cacheVer || !c.at || Date.now() - c.at > CFG.weather.freshMs) return null;
    if ((c.placeKey || 'auto') !== wxPlaceId()) return null;   // 换了地点，旧缓存作废
    return c;
  } catch (e) { return null; }
}

function saveWeather(w) {
  try { localStorage.setItem(WX_KEY, JSON.stringify(Object.assign({ v: CFG.weather.cacheVer }, w))); } catch (e) {}
}

/* 上学 8 点 / 放学 17:30 两头温度：整点取自 hourly，17:30 用 17 点和 18 点的平均值。
   今天已经放过学，就看明天早上 —— 那才是现在该准备的那一趟出门。 */
function schoolOf(j) {
  const S = (CFG.weather && CFG.weather.school) || {};
  const hourly = (j && j.hourly) || {};
  const times = hourly.time || [];
  const temps = hourly.temperature_2m || [];
  const days = (j && j.daily && j.daily.time) || [];
  const inH = typeof S.inHour === 'number' ? S.inHour : 8;
  const outH = typeof S.outHour === 'number' ? S.outHour : 17;

  function at(idx, hh) {
    const day = days[idx];
    if (!day) return null;
    const k = times.indexOf(day + 'T' + (hh < 10 ? '0' + hh : hh) + ':00');
    return k >= 0 && typeof temps[k] === 'number' ? temps[k] : null;
  }

  function pair(idx) {
    const tin = at(idx, inH);
    let tout = at(idx, outH);
    if (S.outHalf) {
      const a = at(idx, outH);
      const b = at(idx, outH + 1);
      if (typeof a === 'number' && typeof b === 'number') tout = (a + b) / 2;
    }
    if (typeof tin !== 'number' || typeof tout !== 'number') return null;
    return { tin: tin, tout: tout, diff: Math.round(tout - tin) };
  }

  const idx = new Date().getHours() >= outH ? 1 : 0;
  let sc = pair(idx);
  let day = idx;
  if (!sc && idx === 1) { sc = pair(0); day = 0; }
  if (!sc) return null;
  sc.day = day;
  return sc;
}

/* 地点：默认跟着定位走，也可以自己指定一个区。大连南北狭长，金州比沙河口冷，
   所以坐标必须跟着选择走，缓存也要按地点分开存，别拿沙河口的数给金州用。 */
const WX_PLACE_KEY = 'wengu_place_v1';

function wxPlaces() {
  return (CFG.weather && CFG.weather.places) || [];
}

function wxPlaceId() {
  let id = '';
  try { id = localStorage.getItem(WX_PLACE_KEY) || ''; } catch (e) {}
  if (!id || id === 'auto') return 'auto';
  const list = wxPlaces();
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return id;
  return 'auto';
}

function wxPlaceOf(id) {
  const list = wxPlaces();
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

/* 指定了区就用区的坐标；auto 返回 null，交给定位 */
function wxFixedCoords() {
  const id = wxPlaceId();
  if (id === 'auto') return null;
  const p = wxPlaceOf(id);
  return p ? { lat: p.lat, lon: p.lon, place: p.name } : null;
}

function renderWxPlaces() {
  const box = document.getElementById('wxPlaces');
  if (!box) return;
  const cur = wxPlaceId();
  const items = [{ id: 'auto', name: T.wxPlaceAuto }].concat(wxPlaces());
  box.innerHTML = items.map(function (p) {
    return '<button type="button" class="wx-place" role="tab" data-id="' + esc(p.id) + '"' +
      (p.id === cur ? ' data-on="1" aria-selected="true"' : ' aria-selected="false"') + '>' +
      esc(p.name) + '</button>';
  }).join('');

  // 选中的那颗滚进视野（只横着滚，不动页面）
  const on = box.querySelector('[data-on="1"]');
  if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function wxPickPlace(id) {
  try { localStorage.setItem(WX_PLACE_KEY, id); } catch (e) {}
  try { localStorage.removeItem(WX_KEY); } catch (e) {}
  renderWxPlaces();
  loadWeather(true);
  const p = wxPlaceOf(id);
  toast(tpl(T.wxPlaceSwitched, { place: id === 'auto' ? T.wxPlaceAuto : (p ? p.name : id) }));
}

/* 有定位就用定位，没有就用配置里的默认城市（一天内只问一次定位） */
function geoCoords() {
  return new Promise(function (resolve) {
    const G = CFG.weather;
    try {
      const g = JSON.parse(localStorage.getItem(GEO_KEY) || 'null');
      if (g && Date.now() - g.at < G.geoMaxAgeMs) return resolve(g);
    } catch (e) {}

    if (!G.useGeo || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(function (pos) {
      const g = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
      try { localStorage.setItem(GEO_KEY, JSON.stringify(g)); } catch (e) {}
      resolve(g);
    }, function () { resolve(null); },
       { timeout: G.timeoutMs, maximumAge: G.geoMaxAgeMs });
  });
}

/* force = 用户点了刷新：跳过缓存、失败要出声 */
function loadWeather(force) {
  const G = CFG.weather;
  if (!G.enabled) return;

  const cached = force ? null : readWeatherCache();
  if (cached) { applyWeather(cached); return; }
  if (typeof fetch !== 'function') return;

  const fixed = wxFixedCoords();
  (fixed ? Promise.resolve(null) : geoCoords()).then(function (g) {
    const lat = fixed ? fixed.lat : (g ? g.lat : G.lat);
    const lon = fixed ? fixed.lon : (g ? g.lon : G.lon);
    const url = G.api + '?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) +
      '&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,wind_speed_10m_max' +
      '&hourly=temperature_2m' +
      '&forecast_days=2&wind_speed_unit=kmh&timezone=' + encodeURIComponent(G.timezone);

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, G.timeoutMs) : 0;

    return fetch(url, ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { return r.json(); })
      .then(function (j) {
        const cur = j && j.current;
        if (!cur || typeof cur.temperature_2m !== 'number') return;

        const daily = (j && j.daily) || {};
        const pick = function (k, i) {
          const arr = daily[k];
          return Array.isArray(arr) && typeof arr[i] === 'number' ? arr[i] : null;
        };
        const first = function (k) { return pick(k, 0); };
        const second = function (k) { return pick(k, 1); };

        const w = {
          temp: cur.temperature_2m,
          code: cur.weather_code,
          wind: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : null,
          wdir: typeof cur.wind_direction_10m === 'number' ? cur.wind_direction_10m : null,
          tmax: first('temperature_2m_max'),
          tmin: first('temperature_2m_min'),
          pop: first('precipitation_probability_max'),
          uv: first('uv_index_max'),
          // 明天：穿衣只看最低温（早上出门），最高温用来判断要不要提醒穿脱
          code2: second('weather_code'),
          t2max: second('temperature_2m_max'),
          t2min: second('temperature_2m_min'),
          pop2: second('precipitation_probability_max'),
          uv2: second('uv_index_max'),
          wind2: second('wind_speed_10m_max'),
          sc: schoolOf(j),
          place: fixed ? fixed.place : (g ? '' : G.place),
          placeKey: wxPlaceId(),
          at: Date.now()
        };
        applyWeather(w);
        saveWeather(w);
      })
      // 断网、被墙、参数错，都安静地不显示，不打扰计时；手动刷新时才提示一句
      .catch(function () { if (force) toast(T.wxFail); })
      .then(function () { if (timer) clearTimeout(timer); });
  });
}

/* 刷新按钮：清掉缓存重新拉一次 */
function initWeatherPage() {
  const btn = document.getElementById('wxRefresh');
  if (btn) {
    btn.addEventListener('click', function () {
      try { localStorage.removeItem(WX_KEY); } catch (e) {}
      loadWeather(true);
      btn.disabled = true;
      setTimeout(function () { btn.disabled = false; }, 1500);
    });
  }

  const box = document.getElementById('wxPlaces');
  if (box) {
    box.addEventListener('click', function (e) {
      const b = e.target.closest('.wx-place');
      if (!b) return;
      if (b.dataset.id === wxPlaceId()) return;
      wxPickPlace(b.dataset.id);
    });
  }
  renderWxPlaces();
}

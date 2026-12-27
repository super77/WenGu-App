/* 温故 WenGu · 课文抽背
 * 进度页顶上那张卡：一次抽一个分句，孩子把下一句说出来，再点开对照。
 * 为什么按「分句」而不是按「句」抽：《大自然的声音》第 2 段有一句 90 多字，
 * 整句背下来是任务，不是练习。按逗号切成半句，正好一次一口。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */

const RECITE_TEXTS = [
  {
    id: 'dzrdsy',
    pointId: 'chn-3a-u7-t1',
    title: '《大自然的声音》',
    sub: '三上 · 第21课 · 第2～3自然段',
    paras: [
      [
        '风，是大自然的音乐家。',
        '他会在森林里演奏他的手风琴。',
        '当他翻动树叶，树叶便像歌手一样，唱出各种不同的歌曲。',
        '不一样的树叶，有不一样的声音；不一样的季节，有不一样的音乐。',
        '当微风拂过，那声音轻轻柔柔的，好像呢喃细语，让人感受到大自然的温柔；',
        '当狂风吹起，整座森林都激动起来，合奏出一首雄伟的乐曲，那声音充满力量，令人感受到大自然的威力。'
      ],
      [
        '水，也是大自然的音乐家。',
        '下雨的时候，他喜欢玩打击乐器。',
        '小雨滴敲敲打打，一场热闹的音乐会便开始了。',
        '滴滴答答……叮叮咚咚……',
        '所有的树林，树林里的每片树叶；所有的房子，房子的屋顶和窗户，都发出不同的声音。',
        '当小雨滴汇聚起来，他们便一起唱着歌：',
        '小溪淙淙，流向河流；河流潺潺，流向大海；大海哗哗，汹涌澎湃。',
        '从一首轻快的山中小曲，唱到波澜壮阔的海洋大合唱。'
      ]
    ]
  },
  {
    id: 'qtdy',
    pointId: 'chn-3a-u2-t1',
    title: '《秋天的雨》',
    sub: '三上 · 第6课 · 第2自然段',
    paras: [
      [
        '秋天的雨，有一盒五彩缤纷的颜料。',
        '你看，它把黄色给了银杏树，黄黄的叶子像一把把小扇子，扇哪扇哪，扇走了夏天的炎热。',
        '它把红色给了枫树，红红的枫叶像一枚枚邮票，飘哇飘哇，邮来了秋天的凉爽。',
        '金黄色是给田野的，看，田野像金色的海洋。',
        '橙红色是给果树的，橘子、柿子你挤我碰，争着要人们去摘呢！',
        '菊花仙子得到的颜色就更多了，紫红的、淡黄的、雪白的……美丽的菊花在秋雨里频频点头。'
      ]
    ]
  },
  {
    id: 'sg',
    pointId: 'chn-3a-u8-t1',
    title: '《司马光》',
    sub: '三上 · 第24课 · 全文',
    paras: [
      [
        '群儿戏于庭，一儿登瓮，足跌没水中。',
        '众皆弃去，光持石击瓮破之，水迸，儿得活。'
      ]
    ]
  },
  {
    id: 'symst',
    pointId: 'chn-3a-u2-t2',
    title: '《铺满金色巴掌的水泥道》',
    sub: '三上 · 第5课 · 全文（选背）',
    paras: [
      [
        '一夜秋风，一夜秋雨。',
        '我背着书包去上学时，天开始放晴了。',
        '啊！多么明朗的天空。',
        '可是，地面还是潮湿的，不时还能看见一个亮晶晶的水洼，映着一角小小的蓝天。',
        '道路两旁的法国梧桐树，掉下了一片片金黄金黄的叶子。',
        '这一片片闪着雨珠的叶子，一掉下来，便紧紧地粘在湿漉漉的水泥道上了。',
        '我走在院墙外的水泥道上。',
        '水泥道像铺上了一块彩色的地毯。',
        '这是一块印着落叶图案的、闪闪发光的地毯，从脚下一直铺到很远很远的地方，一直到路的尽头……',
        '每一片法国梧桐树的落叶，都像一个金色的小巴掌，熨帖地、平展地粘在水泥道上。',
        '它们排列得并不规则，甚至有些凌乱，然而，这更增添了水泥道的美。',
        '我一步一步小心地走着，一片一片仔细地数着。',
        '我穿着一双棕红色的小雨靴。',
        '你瞧，这多像两只棕红色的小鸟，在秋天金黄的叶丛间，愉快地蹦跳着，歌唱着……',
        '要不是怕上课迟到，我会走得很慢很慢的。',
        '一夜秋风，一夜秋雨。',
        '当我背着书包去上学时，第一回觉得，门前的水泥道真美啊！'
      ]
    ]
  },
  {
    id: 'jsdcd',
    pointId: 'chn-3a-u5-t1',
    title: '《金色的草地》',
    sub: '三上 · 第16课 · 第3自然段（选背）',
    paras: [
      [
        '有一天，我起得很早去钓鱼，发现草地并不是金色的，而是绿色的。',
        '中午回家的时候，我看见草地是金色的。',
        '傍晚的时候，草地又变绿了。',
        '这是为什么呢？',
        '我来到草地上，仔细观察，发现蒲公英的花瓣是合拢的。',
        '原来，蒲公英的花就像我们的手掌，可以张开、合上。',
        '花朵张开时，花瓣是金色的，草地也是金色的；',
        '花朵合拢时，金色的花瓣被包住了，草地就变成绿色的了。'
      ]
    ]
  }
];

const RECITE_KEY = 'wengu_recite_v1';

let recTextIdx = 0;
let recUnits = [];      // 切好的分句
let recCur = -1;        // 当前抽到的下标
let recShown = false;   // 答案是不是已经点开了
let recStore = null;    // { [textId]: { ok: [..], bad: {idx:n} } }

/* 按标点切分句，标点留在句尾 —— 背的时候标点也是要背的 */
function reciteUnits(text) {
  const out = [];
  (text.paras || []).forEach(function (par, pi) {
    (par || []).forEach(function (line) {
      const parts = String(line).match(/[^，；：。？！]+[，；：。？！”’]?/g) || [line];
      parts.forEach(function (s) {
        const t = String(s).trim();
        if (t) out.push({ s: t, p: pi });
      });
    });
  });
  return out;
}

const RECITE_STORE_V = 2;

/* 老记录按「全文四段」存的下标，删掉第 1、4 段之后整体前移一句，
   落在被删段里的（末尾那些）直接丢掉，否则进度会虚高 */
function reciteMigrate(all) {
  const v = Number(all._v) || 1;
  if (v >= RECITE_STORE_V) return false;

  const total = reciteUnits(RECITE_TEXTS[0]).length;
  const fix = function (i) {
    const n = Number(i) - 1;
    return (n >= 0 && n < total) ? n : -1;
  };

  const one = all.dzrdsy;
  if (one && typeof one === 'object') {
    if (Array.isArray(one.ok)) {
      one.ok = one.ok.map(fix).filter(function (n) { return n >= 0; });
    }
    if (one.bad && typeof one.bad === 'object') {
      const nb = {};
      Object.keys(one.bad).forEach(function (k) {
        const n = fix(k);
        if (n >= 0) nb[n] = one.bad[k];
      });
      one.bad = nb;
    }
  }

  all._v = RECITE_STORE_V;
  return true;
}

function reciteLoad() {
  if (recStore) return recStore;
  try {
    const raw = localStorage.getItem(RECITE_KEY);
    recStore = raw ? JSON.parse(raw) : {};
  } catch (e) { recStore = {}; }
  if (!recStore || typeof recStore !== 'object') recStore = {};
  if (reciteMigrate(recStore)) reciteSave();
  return recStore;
}

function reciteSave() {
  try { localStorage.setItem(RECITE_KEY, JSON.stringify(recStore || {})); } catch (e) {}
}

function reciteBook(id) {
  const all = reciteLoad();
  const one = all[id];
  if (!one || typeof one !== 'object') {
    all[id] = { ok: [], bad: {} };
    return all[id];
  }
  if (!Array.isArray(one.ok)) one.ok = [];
  if (!one.bad || typeof one.bad !== 'object') one.bad = {};
  return one;
}

function reciteText() {
  return RECITE_TEXTS[recTextIdx] || RECITE_TEXTS[0];
}

/* 课文背诵列表里点「抽背」：切到这一篇，立刻抽一句，并把卡滚到眼前 */
function reciteSetText(pointId) {
  let idx = -1;
  for (let i = 0; i < RECITE_TEXTS.length; i++) {
    if (RECITE_TEXTS[i].pointId === pointId) { idx = i; break; }
  }
  if (idx < 0) return false;

  recTextIdx = idx;
  recUnits = reciteUnits(reciteText());
  recCur = -1;
  recShown = false;
  renderRecite();
  reciteDraw();

  const card = document.getElementById('recCard');
  if (card && card.scrollIntoView) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

function renderRecite() {
  const card = document.getElementById('recCard');
  if (!card) return;

  const text = reciteText();
  const book = reciteBook(text.id);
  const total = recUnits.length;

  const title = document.getElementById('recTitle');
  const sub = document.getElementById('recSub');
  const front = document.getElementById('recFront');
  const back = document.getElementById('recBack');
  const tip = document.getElementById('recTip');
  const prog = document.getElementById('recProg');
  const show = document.getElementById('recShow');
  const ok = document.getElementById('recOk');
  const no = document.getElementById('recNo');
  const draw = document.getElementById('recDraw');

  if (title) title.textContent = T.recTitle;
  if (sub) sub.textContent = text.title + ' · ' + text.sub;
  if (prog) prog.textContent = tpl(T.recProgress, { a: String(book.ok.length), n: String(total) });

  const has = recCur >= 0 && recCur < total;
  if (draw) draw.textContent = has ? T.recDrawNext : T.recDraw;

  if (!has) {
    if (front) { front.textContent = T.recIdle; front.className = 'rec-front idle'; }
    if (back) { back.hidden = true; back.textContent = ''; }
    if (tip) tip.textContent = T.recTip;
    [show, ok, no].forEach(function (b) { if (b) b.disabled = true; });
    return;
  }

  const cur = recUnits[recCur];
  const next = recUnits[recCur + 1];
  if (front) {
    front.className = 'rec-front';
    front.textContent = cur.s;
  }
  if (back) {
    back.hidden = !recShown;
    back.textContent = next ? next.s : T.recLastTip;
  }
  if (tip) tip.textContent = T.recTip;

  [show, ok, no].forEach(function (b) { if (b) b.disabled = false; });
  if (show) show.disabled = recShown || !next;
}

/* 抽一句：先把没背对的挑出来，再挑没背过的，最后才是背对过的 */
function reciteDraw() {
  const text = reciteText();
  const book = reciteBook(text.id);
  const total = recUnits.length;
  if (!total) return;

  const okSet = {};
  book.ok.forEach(function (i) { okSet[i] = 1; });

  const pool = [];
  for (let i = 0; i < total - 1; i++) {       // 最后一句没有「下一句」，不抽
    let w = 1;
    if (book.bad[i]) w = 4;                    // 没背下来的，权重高，常回来
    else if (okSet[i]) w = 0.25;               // 背对过的，偶尔抽查
    for (let k = 0; k < Math.round(w * 4); k++) pool.push(i);
  }
  if (!pool.length) return;

  let pick = pool[Math.floor(Math.random() * pool.length)];
  if (pool.length > 1 && pick === recCur) pick = pool[(pool.indexOf(pick) + 7) % pool.length];

  recCur = pick;
  recShown = false;
  renderRecite();
}

function reciteAnswer() {
  recShown = true;
  renderRecite();
}

function reciteMark(good) {
  if (recCur < 0) return;
  const text = reciteText();
  const book = reciteBook(text.id);

  if (good) {
    if (book.ok.indexOf(recCur) < 0) book.ok.push(recCur);
    delete book.bad[recCur];
  } else {
    book.bad[recCur] = (Number(book.bad[recCur]) || 0) + 1;
    const at = book.ok.indexOf(recCur);
    if (at >= 0) book.ok.splice(at, 1);
    recShown = true;                           // 没背下来就把答案摊开
  }
  reciteSave();

  toast(good ? T.recOkToast : T.recNoToast);
  if (good) {
    renderRecite();
    reciteDraw();
  } else {
    renderRecite();
  }
}

function initRecite() {
  const card = document.getElementById('recCard');
  if (!card) return;

  recUnits = reciteUnits(reciteText());
  reciteLoad();

  const draw = document.getElementById('recDraw');
  const show = document.getElementById('recShow');
  const ok = document.getElementById('recOk');
  const no = document.getElementById('recNo');

  if (draw) draw.addEventListener('click', reciteDraw);
  if (show) show.addEventListener('click', reciteAnswer);
  if (ok) ok.addEventListener('click', function () { reciteMark(true); });
  if (no) no.addEventListener('click', function () { reciteMark(false); });

  // 四个按钮的字也来自配置，别只绑事件不写字 —— 那样界面上就是四块空白
  if (show) show.textContent = T.recShow;
  if (ok) ok.textContent = T.recOk;
  if (no) no.textContent = T.recNo;

  renderRecite();
}
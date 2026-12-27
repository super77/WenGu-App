/* 温故 WenGu —— 把 wengu.app.js 按业务域拆成多个文件
 *
 *   node tools/split-app.js
 *
 * 为什么拆：单文件 8798 行，改一个功能要在里面翻几百行。
 * 怎么拆：只按行号切，一行代码都不改、不重排 —— 所以行为与拆分前完全一致，
 *         靠 67 条单测兜底。文件之间仍然是普通 <script>，共享同一个全局作用域
 *         （不是 ES module），所以顶层 function 跨文件照常调用，零构建不变。
 *
 * 重要：切点必须落在「区域分隔注释」前一行，且不能把函数体劈开。
 *       切完要同步改 index.html / sw.js / deploy.yml / tests/helpers/page.js。
 *
 * 只跑一次；已经拆过会直接退出。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'wengu.app.js');

/* 区间都是 1-based、含首尾。
 * 顺序 = 加载顺序，必须与原文件里的先后一致（顶层立即执行的语句靠这个顺序）。 */
const PARTS = [
  { file: 'wengu.data.js', name: '数据与配置', from: 1, to: 435,
    why: '配置引用、全局常量、主题色、旧数据规范化、本地存档' },
  { file: 'wengu.sync.js', name: '多端同步', from: 436, to: 1040,
    why: '直连 Supabase、状态与日历同步、登录闸门、离线外壳、上传下载' },
  { file: 'wengu.ui.js', name: '基础渲染', from: 1041, to: 1330,
    why: '格式化工具、记录写入、按钮网格、学习卡、功能面板' },
  { file: 'wengu.weather.js', name: '天气', from: 1331, to: 2063,
    why: '天气预报卡、穿衣建议、地点切换、在校天气' },
  { file: 'wengu.tabs.js', name: '页面切换', from: 2064, to: 2189,
    why: 'tab 切换与数据管理页' },
  { file: 'wengu.kp.js', name: '学习进度', from: 2190, to: 3086,
    why: '知识点清单、复习节奏、掌握度、错字、语音抽背' },
  { file: 'wengu.study.js', name: '学习记录', from: 3087, to: 3778,
    why: '按轮分段的计时、当前状态卡、今日汇总、记录列表' },
  { file: 'wengu.record.js', name: '记录编辑', from: 3779, to: 4062,
    why: '改名字、改起止、拆两段、删掉的弹窗，以及活动点击' },
  { file: 'wengu.calendar.js', name: '学习日历', from: 4063, to: 4799,
    why: '上学日推算、日历热力格、单日回看、日历设置' },
  { file: 'wengu.track.js', name: '计时与切换', from: 4800, to: 5296,
    why: '跨天收尾、开始/结束、每秒 tick、预计时长、家长记录面板' },
  { file: 'wengu.sound.js', name: '提醒与语音', from: 5297, to: 5614,
    why: '提示条、合成铃声、念给孩子听的语音' },
  { file: 'wengu.form.js', name: '学习命名', from: 5615, to: 6381,
    why: '手动输入、语音识别、项目库、换任务、拍照 OCR' },
  { file: 'wengu.today.js', name: '今日', from: 6382, to: 6956,
    why: '在校内容、考试、练习册和卷子、家长密码、视图',
    /* 扣掉 6691-6716：错题的两个规范化函数搬去 data.js，
       否则 data.js 顶层的 loadState() 执行时 normalizeMistakes 还没加载 */
    skip: [[6691, 6716]] },
  { file: 'wengu.homework.js', name: '作业', from: 6957, to: 7393,
    why: '扣分表、今日作业清单、历史作业、回顾作业' },
  { file: 'wengu.school.js', name: '在校', from: 7394, to: 7948,
    why: '上课/自习/午休/课后辅导的编辑与展示' },
  { file: 'wengu.report.js', name: '学习日报', from: 7949, to: 8685,
    why: '一天的统计、时间轴、圆环、生成图片与分享' },
  { file: 'wengu.app.js', name: '启动', from: 8686, to: 8798,
    why: '浮窗、初始化，最后调用 init()' },
];

/* 要搬进 data.js 的那两个函数（原位置 6691-6716） */
const MOVE = { from: 6691, to: 6716, into: 'wengu.data.js' };

function head(part) {
  return '/* 温故 WenGu · ' + part.name + '\n'
    + ' * ' + part.why + '。\n'
    + ' * 由 tools/split-app.js 从 wengu.app.js 按业务域拆出，请勿在两处同时改。\n'
    + ' * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。\n'
    + ' */\n';
}

function main() {
  const src = fs.readFileSync(SRC, 'utf8');
  const lines = src.split('\n');
  // 文件末尾有换行时 split 会多出一个空串，去掉，避免每个文件尾部多一行
  if (lines.length && lines[lines.length - 1] === '') lines.pop();

  if (lines.length !== 8798) {
    console.error('wengu.app.js 现在是 ' + lines.length + ' 行，脚本是按 8798 行写的，不敢乱切。');
    console.error('要么先撤掉手工改动，要么照着新行号改 PARTS 里的区间。');
    process.exit(1);
  }

  /* 切点自检：每个 from 必须是区域注释或空行之后的第一行语义内容 */
  const slots = PARTS.map(function (p) { return p.from; }).slice(1);
  const bad = slots.filter(function (n) {
    const line = lines[n - 1] || '';
    // 切点行应当是注释开头，或紧跟在函数体 "}" 之后的空行
    return !/^\/\*/.test(line) && !/^const |^let |^var |^function /.test(line);
  });
  if (bad.length) {
    console.error('这些切点看起来不在语句边界上：' + bad.join(', '));
    process.exit(1);
  }

  const moved = lines.slice(MOVE.from - 1, MOVE.to);
  const written = [];

  PARTS.forEach(function (p) {
    let body = [];

    if (p.skip) {
      // 区间里挖掉要搬走的那一段
      let cur = p.from;
      p.skip.forEach(function (s) {
        body = body.concat(lines.slice(cur - 1, s[0] - 1));
        cur = s[1] + 1;
      });
      body = body.concat(lines.slice(cur - 1, p.to));
    } else {
      body = lines.slice(p.from - 1, p.to);
    }

    // 第一个文件原来是「主程序」抬头，换成「数据与配置」
    if (p.from === 1) {
      // 去掉原来的两行抬头与紧随的空行
      while (body.length && (/^\/\* 温故 WenGu · 主程序/.test(body[0]) || body[0] === '')) body.shift();
    }

    // 把错题的规范化函数插到 loadState 之前（同文件内函数声明提升，放哪都行，
    // 但放在「旧数据兜底」这一片里更好找）
    let text = body.join('\n');
    if (p.file === MOVE.into) {
      const anchor = 'function loadState() {';
      if (text.indexOf(anchor) < 0) {
        console.error('data.js 里找不到 loadState()，搬家失败');
        process.exit(1);
      }
      text = text.replace(anchor, moved.join('\n') + '\n\n' + anchor);
    }

    const out = head(p) + text.replace(/^\n+/, '').replace(/\s+$/, '') + '\n';
    fs.writeFileSync(path.join(ROOT, p.file), out, 'utf8');
    written.push({ file: p.file, lines: out.split('\n').length - 1 });
  });

  console.log('已拆成 ' + written.length + ' 个文件：');
  written.forEach(function (w) {
    console.log('  ' + w.file.padEnd(22) + w.lines + ' 行');
  });
  console.log('\n接下来手工同步这几处：');
  console.log('  index.html 末尾的 <script> 顺序、<head> 里的 preload');
  console.log('  sw.js 的 SHELL 清单、.github/workflows/deploy.yml 的 cp 白名单');
  console.log('  tests/helpers/page.js 的 SCRIPTS、tools/check-deploy.js 的语法检查列表');
  console.log('然后 node tools/encode-config.js 统一换 ?v=，再 npm test');
}

main();
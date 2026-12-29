/* 温故 WenGu · 家庭成员
 * 一家人一个家：这台设备（妈妈）生成邀请码，另一台（爸爸）登录后输进去，
 * 两边看到的就是同一份数据。
 * 与其它文件共享全局作用域（普通 <script>，不是 ES module），加载顺序见 index.html 末尾。
 */

let famCode = '';       // 刚摇出来的码，留在界面上给家长念
let famBusy = false;

/* 换了家庭：本机的同步痕迹全清掉，让下一趟从云端整份重新拉。
   不清的话，旧家攒着的待推队列会被推到新家里去，等于把别人的账记到自己家 */
function cloudResetLocal() {
  try {
    Object.keys(localStorage).forEach(function (k) {
      if (k.indexOf('wengu_cloud_') !== 0) return;
      if (k === 'wengu_cloud_session_v1') return;   // 登录态留着
      if (k === 'wengu_cloud_family_v1') return;    // 家庭 id 由调用方自己写
      localStorage.removeItem(k);
    });
  } catch (e) {}

  cloudSnap = {};
  cloudStatusFp = '';
  cloudCalFp = '';
  cloudPinFp = '';
}

/* 缓存里的家庭 id。cloud.js 把它捂在模块里，只留了这个键，读它比再发一次请求快。
   注意存进去的是 JSON 字符串（"uuid" 带引号），不 parse 会原样把引号显示出来 */
function famCachedId() {
  try {
    const raw = localStorage.getItem('wengu_cloud_family_v1');
    if (!raw) return '';
    const v = JSON.parse(raw);
    return typeof v === 'string' ? v : '';
  } catch (e) { return ''; }
}

/* 管理页那张「家庭成员」卡片：说清楚现在绑没绑、怎么把另一个账号拉进来 */
function renderFamilyBox() {
  const rows = document.getElementById('famRows');
  const tip = document.getElementById('famTip');
  const gen = document.getElementById('famGenBtn');
  const join = document.getElementById('famJoinBtn');
  const input = document.getElementById('famCodeInput');
  const box = document.getElementById('famCode');
  if (!rows) return;

  const ready = cloud.enabled && cloud.hasSession();
  const ses = ready ? (cloud.session() || {}) : {};
  const signed = ses.email || '';

  if (!ready) {
    rows.innerHTML = admRow(T.admCloudRowUser, '—') +
      '<div class="adm-pend-line no">' + esc(cloud.enabled ? T.famNeedLogin : T.famUnset) + '</div>';
    if (gen) gen.disabled = true;
    if (join) join.disabled = true;
    if (input) input.disabled = true;
    if (tip) tip.textContent = '';
    return;
  }

  // 三行把「这个账号是谁、属于哪个家」说全，不用再去翻浏览器的本地存储
  const fid = famCachedId();
  rows.innerHTML =
    admRow(T.admCloudRowUser, esc(signed || '—')) +
    admRow(T.famRowUid, ses.uid ? '<code>' + esc(ses.uid) + '</code>' : esc('—')) +
    admRow(T.famRowFid, fid ? '<code>' + esc(fid) + '</code>' : esc(T.famRowFidNone));

  if (tip) tip.textContent = T.admFamilyTip;
  if (gen) gen.disabled = famBusy;
  if (join) join.disabled = famBusy;
  if (input) input.disabled = famBusy;

  if (box) {
    box.hidden = !famCode;
    if (famCode) box.innerHTML = '<span class="fam-code-k">' + esc(T.famCodeLabel) + '</span>' +
      '<b class="fam-code-v">' + esc(famCode) + '</b>' +
      '<span class="fam-code-tip">' + esc(T.famCodeTip) + '</span>';
  }
}

/* 生成邀请码 */
function onFamGen() {
  if (famBusy) return;
  famBusy = true;
  renderFamilyBox();

  const btn = document.getElementById('famGenBtn');
  if (btn) btn.textContent = T.famGenerating;

  cloud
    .createInvite(24)
    .then(function (code) {
      famCode = code || '';
      toast(T.famCodeMade);
    })
    .catch(function (e) {
      const msg = String((e && e.message) || e);
      // 还没绑家庭：这不是故障，是这个账号还没进家
      toast(msg.indexOf('还没加入家庭') >= 0 ? T.famNoFamily : tpl(T.famGenFail, { msg: msg }));
    })
    .then(function () {
      famBusy = false;
      if (btn) btn.textContent = T.famGenerate;
      renderFamilyBox();
    });
}

/* 凭码加入，成功后把这台设备整份对齐成那个家的数据 */
function onFamJoin() {
  if (famBusy) return;

  const input = document.getElementById('famCodeInput');
  const code = String((input && input.value) || '').trim().toUpperCase();
  if (!code) {
    toast(T.famNeedCode);
    if (input) input.focus();
    return;
  }

  famBusy = true;
  renderFamilyBox();

  const btn = document.getElementById('famJoinBtn');
  if (btn) btn.textContent = T.famJoining;

  cloud
    .joinFamily(code)
    .then(function (fid) {
      if (!fid) throw new Error(T.famJoinFailEmpty);
      cloudResetLocal();
      if (input) input.value = '';
      famCode = '';
      toast(T.famJoined);
      // 全量拉一遍：加入之前这台设备的数据不该留在屏幕上
      return cloudSync();
    })
    .then(function () {
      renderAll();
    })
    .catch(function (e) {
      const msg = String((e && e.message) || e);
      toast(tpl(T.famJoinFail, { msg: msg }));
    })
    .then(function () {
      famBusy = false;
      if (btn) btn.textContent = T.famJoin;
      renderFamilyBox();
      renderHubBox();
    });
}

function initFamily() {
  const gen = document.getElementById('famGenBtn');
  if (gen) {
    gen.textContent = T.famGenerate;
    gen.addEventListener('click', onFamGen);
  }

  const join = document.getElementById('famJoinBtn');
  if (join) {
    join.textContent = T.famJoin;
    join.addEventListener('click', onFamJoin);
  }

  const input = document.getElementById('famCodeInput');
  if (input) {
    input.placeholder = T.famCodePlaceholder;
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') onFamJoin();
    });
  }

  renderFamilyBox();
  initMemberBox();
  initSignupBox();
}

/* ===================== 用户管理 =====================
 * 这张卡只给管理员看：家里有哪些账号、谁被提成了管理员、把谁请出去。
 * 没有管理员标记的账号连卡片都不渲染 —— 少一个入口就少一次误操作。
 */

let memRows = null;     // null = 还没拉过
let memBusy = '';       // 正在等哪一行，避免连点

function memSelf() {
  const s = cloud.session() || {};
  return s.uid || '';
}

/* 列表里的时间只到「几月几号」，不需要精确到分 */
function memDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return (d.getMonth() + 1) + '/' + d.getDate();
}

function memMailOf(uid) {
  const hit = (memRows || []).filter(function (r) { return r.user_id === uid; })[0];
  return (hit && hit.email) || uid;
}

function renderMemberBox() {
  // 名单是异步回来的，页面已经关掉时别再摸 DOM
  if (typeof document === 'undefined' || !document || !document.getElementById) return;
  const card = document.getElementById('memCard');
  const box = document.getElementById('memList');
  if (!card || !box) return;

  const me = memSelf();
  const rows = memRows || [];
  const mine = rows.filter(function (r) { return r.user_id === me; })[0];
  const amAdmin = !!(mine && mine.is_admin);

  if (!me || !amAdmin) { card.hidden = true; box.innerHTML = ''; return; }
  card.hidden = false;

  if (!rows.length) {
    box.innerHTML = '<div class="mem-row"><div class="mem-main"><span class="mem-meta">' +
      esc(T.memEmpty) + '</span></div></div>';
    return;
  }

  box.innerHTML = rows.map(function (r) {
    const self = r.user_id === me;
    const meta = [r.is_admin ? T.memRoleAdmin : T.memRoleMember];
    if (r.joined_at) meta.push(tpl(T.memJoined, { d: memDay(r.joined_at) }));
    if (self) meta.push(T.memSelf);

    const dis = memBusy ? ' disabled' : '';
    const acts = self ? '' :
      '<button class="mem-btn' + (r.is_admin ? ' on' : '') + '" data-uid="' + esc(r.user_id) +
        '" data-act="' + (r.is_admin ? 'demote' : 'promote') + '"' + dis + '>' +
        (r.is_admin ? T.memSetMember : T.memSetAdmin) + '</button>' +
      '<button class="mem-btn danger" data-uid="' + esc(r.user_id) + '" data-act="kick"' + dis + '>' +
        T.memKick + '</button>';

    return '<div class="mem-row' + (self ? ' me' : '') + '">' +
      '<div class="mem-main">' +
        '<b class="mem-mail">' + esc(r.email || r.user_id) + '</b>' +
        '<span class="mem-meta">' + esc(meta.join(' · ')) + '</span>' +
      '</div>' +
      (acts ? '<div class="mem-acts">' + acts + '</div>' : '') +
      '</div>';
  }).join('');
}

/* 名单是异步拿的：渲染先跑（卡片可能还是隐藏的），拿到再补一次 */
function loadMembers() {
  // 没配库、或者这台设备还没登录：一个字都不往库里发
  if (!cloud.enabled || !cloud.hasSession()) {
    memRows = null; renderMemberBox(); return;
  }
  cloud
    .listMembers()
    .then(function (rows) { memRows = rows || []; renderMemberBox(); })
    .catch(function () { memRows = null; renderMemberBox(); });
}

function onMemAct(e) {
  const btn = e.target.closest ? e.target.closest('[data-act]') : null;
  if (!btn || memBusy) return;

  const uid = btn.getAttribute('data-uid');
  const act = btn.getAttribute('data-act');
  const mail = memMailOf(uid);

  if (act === 'kick' && !window.confirm(tpl(T.memKickAsk, { m: mail }))) return;

  memBusy = act;
  renderMemberBox();

  const job = act === 'kick'
    ? cloud.removeMember(uid).then(function () { toast(T.memKickDone); })
    : cloud.setMemberAdmin(uid, act === 'promote').then(function () {
        toast(act === 'promote' ? T.memSetAdminDone : T.memSetMemberDone);
      });

  job
    .catch(function (err) {
      toast(tpl(T.memFail, { msg: String((err && err.message) || err) }));
    })
    .then(function () {
      memBusy = '';
      // 改完重新拉一遍：权限变了，按钮该跟着变
      return cloud.listMembers().then(function (rows) { memRows = rows || []; }).catch(function () {});
    })
    .then(function () {
      renderMemberBox();
      // 管理员身份可能被自己改了 → 家庭卡片那三行的可见性也跟着重画
      renderFamilyBox();
    });
}

function initMemberBox() {
  const box = document.getElementById('memList');
  if (box) box.addEventListener('click', onMemAct);

  const mail = document.getElementById('memMailInput');
  const pwd = document.getElementById('memPwdInput');
  const gen = document.getElementById('memPwdGenBtn');
  const add = document.getElementById('memAddBtn');

  if (mail) mail.placeholder = T.memAddMailPh;
  if (pwd) pwd.placeholder = T.memAddPwdPh;
  if (gen) {
    gen.textContent = T.memAddGen;
    gen.addEventListener('click', onMemGenPwd);
  }
  if (add) {
    add.textContent = T.memAddBtn;
    add.addEventListener('click', onMemAdd);
  }
  if (pwd) {
    pwd.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') onMemAdd();
    });
  }

  renderMemberBox();
  loadMembers();
}

/* ===================== 管理员手动加成员 =====================
 * 不用邀请码：管理员填邮箱 + 初始密码，前端走官方 signup 建号（密码由 GoTrue 自己 hash），
 * 回来调库里的 admin_bind_member 绑进这个家。
 * 建号那张票刻意不落盘 —— 落了就等于把管理员的会话换成新成员的。
 */

let memAddBusy = false;

const MEM_PWD_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';   // 去掉 0/O、1/l/I 这些念不清的

function addFamilyMember(email, password, needConfirm) {
  return cloud.addMember(email, password, needConfirm);
}

/* 「需要邮件确认」这个勾：默认不勾 = 直接建一个能用的号，不折腾邮件 */
function memNeedConfirm() {
  const el = document.getElementById('memConfirmChk');
  return !!(el && el.checked);
}

function memRandomPwd(n) {
  const len = n || 8;
  let out = '';
  for (let i = 0; i < len; i++) {
    out += MEM_PWD_CHARS[Math.floor(Math.random() * MEM_PWD_CHARS.length)];
  }
  return out;
}

function onMemGenPwd() {
  const pwd = document.getElementById('memPwdInput');
  if (!pwd) return;
  pwd.value = memRandomPwd(8);
  pwd.focus();
  pwd.select && pwd.select();
}

/* 建完把「账号 / 初始密码 / 下一步」摆出来，家长照着抄给成员就行 */
function memAddShow(email, pwd, tip) {
  const box = document.getElementById('memAddOut');
  if (!box) return;
  box.hidden = false;
  box.innerHTML =
    '<div class="mem-add-line"><span class="mem-add-k">' + esc(T.memAddAccLabel) + '</span>' +
      '<code class="mem-add-v">' + esc(email) + '</code></div>' +
    '<div class="mem-add-line"><span class="mem-add-k">' + esc(T.memAddPwdLabel) + '</span>' +
      '<code class="mem-add-v">' + esc(pwd) + '</code></div>' +
    '<div class="mem-add-note">' + esc(tip) + '</div>';
}

function onMemAdd() {
  if (memAddBusy) return;

  const mail = document.getElementById('memMailInput');
  const pwd = document.getElementById('memPwdInput');
  const btn = document.getElementById('memAddBtn');
  const email = String((mail && mail.value) || '').trim();
  const password = String((pwd && pwd.value) || '');

  if (!email) {
    toast(T.memAddNoMail);
    if (mail) mail.focus();
    return;
  }
  if (password.length < 6) {
    toast(T.memAddPwdShort);
    if (pwd) pwd.focus();
    return;
  }

  memAddBusy = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = T.memAddBusy;
  }

  cloud
    .addMember(email, password, memNeedConfirm())
    .then(function (r) {
      let tip;
      if (r.noMail) tip = tpl(T.memAddNoMailTip, { m: email });
      else if (r.existed) tip = tpl(T.memAddReuse, { m: email });
      else tip = r.confirmed ? tpl(T.memAddOk, { m: email }) : tpl(T.memAddConfirm, { m: email });

      memAddShow(email, password, tip);
      if (mail) mail.value = '';
      if (pwd) pwd.value = '';
      toast(T.memAddDone);

      // 名单重拉：新成员该立刻出现在列表里
      return cloud.listMembers()
        .then(function (rows) { memRows = rows || []; })
        .catch(function () {});
    })
    .catch(function (e) {
      const raw = String((e && e.message) || e) || '未知错误';
      // 库函数还没部署时网关只回一句 schema cache，直接抛给家长看不懂，换成能照做的话
      if (/PGRST202|schema cache|admin_find_user|admin_bind_member/i.test(raw)) {
        toast(T.memAddFailNoFn);
        return;
      }
      if ((e && e.code === 'P0003') || /P0003|另一个家/.test(raw)) {
        toast(tpl(T.memAddFailOther, { m: email }));
        return;
      }
      // Supabase 免费额度每小时只让发几封确认邮件，超过就整条请求被拒
      if (/rate limit|too many|email rate/i.test(raw)) {
        toast(T.memAddRate);
        return;
      }
      toast(tpl(T.memAddFail, { msg: raw.length > 90 ? raw.slice(0, 88) + '…' : raw }));
    })
    .then(function () {
      memAddBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = T.memAddBtn;
      }
      renderMemberBox();
    });
}

/* ===================== 新家申请：审批 =====================
 * 别人在登录页填邮箱密码提交申请，账号当下就建好了，但没有家庭 —— 一条数据都看不到。
 * 审批人（config 里 cloud.approverEmail 那个账号）在管理页看到这条，批了才给他建一个新家，
 * 并把他设成这个家的管理员。不是审批人的账号调接口会被库拒掉，卡片就不会出现。
 */

let suRows = null;      // null = 没权限或还没拉到；数组 = 待审清单
let suBusy = false;

function approverEmailText() {
  try { return (WG.cloud && WG.cloud.approverEmail) || '管理员'; } catch (e) { return '管理员'; }
}

function renderSignupBox() {
  // 名单异步回来时页面可能已经关了，别摸 DOM
  if (typeof document === 'undefined' || !document || !document.getElementById) return;
  const card = document.getElementById('suCard');
  const box = document.getElementById('suList');
  const badge = document.getElementById('suBadge');
  const tip = document.getElementById('suTip');
  if (!card || !box) return;

  const rows = suRows;
  if (!rows) { card.hidden = true; box.innerHTML = ''; return; }
  card.hidden = false;

  if (badge) {
    badge.textContent = rows.length ? tpl(T.admCount, { n: rows.length }) : '';
    badge.hidden = !rows.length;
  }
  if (tip) tip.textContent = tpl(T.suCardAsk, { m: approverEmailText() });

  if (!rows.length) {
    box.innerHTML = '<div class="mem-row"><div class="mem-main"><span class="mem-meta">' +
      esc(T.suCardEmpty) + '</span></div></div>';
    return;
  }

  box.innerHTML = rows.map(function (r) {
    const dis = suBusy ? ' disabled' : '';
    const uid = esc(r.user_id);
    return '<div class="mem-row">' +
      '<div class="mem-main">' +
        '<b class="mem-mail">' + esc(r.email || r.user_id) + '</b>' +
        '<span class="mem-meta">' + esc(memDay(r.asked_at)) + '</span>' +
      '</div>' +
      '<div class="mem-acts">' +
        '<button class="mem-btn on" data-uid="' + uid + '" data-act="approve"' + dis + '>' + T.suApprove + '</button>' +
        '<button class="mem-btn danger" data-uid="' + uid + '" data-act="reject"' + dis + '>' + T.suReject + '</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

function loadSignups() {
  const card = document.getElementById('suCard');
  if (!card) return;
  if (!cloud.enabled || !cloud.hasSession()) { suRows = null; renderSignupBox(); return; }

  cloud.listSignups()
    .then(function (rows) { suRows = rows || []; renderSignupBox(); })
    .catch(function () { suRows = null; renderSignupBox(); });   // P0004 = 不是审批人
}

function onSignupAct(e) {
  const btn = e.target.closest ? e.target.closest('[data-act]') : null;
  if (!btn || suBusy) return;

  const uid = btn.getAttribute('data-uid');
  const act = btn.getAttribute('data-act');
  const row = (suRows || []).filter(function (r) { return r.user_id === uid; })[0] || {};
  const mail = row.email || uid;

  if (act === 'approve' && !window.confirm(tpl(T.suApproveAsk, { m: mail }))) return;
  if (act === 'reject' && !window.confirm(tpl(T.suRejectAsk, { m: mail }))) return;

  suBusy = true;
  renderSignupBox();

  const job = act === 'approve' ? cloud.approveSignup(uid) : cloud.rejectSignup(uid);
  job
    .then(function () {
      toast(act === 'approve'
        ? tpl(T.suApproved, { m: mail })
        : tpl(T.suRejectedDone, { m: mail }));
    })
    .catch(function (err) {
      const raw = String((err && err.message) || err);
      toast(/PGRST202|schema cache/i.test(raw) ? T.suActFail : (raw || T.suActFail));
    })
    .then(function () {
      suBusy = false;
      loadSignups();
    });
}

function initSignupBox() {
  const box = document.getElementById('suList');
  if (box) box.addEventListener('click', onSignupAct);
  renderSignupBox();
  loadSignups();
}
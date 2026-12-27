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
}
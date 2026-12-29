'use strict';

/**
 * 温故 · 云端数据层
 *
 * 页面是零构建的纯静态页，所以这里不用 npm 包、不引入 SDK：
 * 直接对 Supabase 的 REST 和 Auth 端点发 fetch。整个文件不碰 DOM，
 * 只管「state 怎么拆成行、行怎么拼回 state、请求怎么发」。
 *
 * 三条设计底线，和 App 原来的离线优先路线一致：
 *
 * 1. 本地永远是权威。这里只负责把本地的东西推上去、把云端的拉下来，
 *    从不在网络失败时丢数据 —— 失败就排队，回来再发。
 * 2. 删除要留痕。行级同步下，一条记录被删掉，别的设备拉到的还是旧行，
 *    会当成「云端有、本地没有」补回来。所以删除一律写 deleted_at，不物理删。
 * 3. 请求都带登录态。RLS 靠 auth.uid()，没有 token 就是空结果，
 *    所以没登录时整个模块静默不动，页面照常用本地数据。
 *
 * 对外只有 window.WGCloud 一个入口。
 */

(function (global) {
  /* 行级表。app_state 单独处理：它一行装零碎状态，不是列表。 */
  const TABLES = ['lesson_record', 'homework', 'note', 'school_day', 'mistake', 'knowledge', 'learning_item'];

  /* 拉取时往回多看几秒：updated_at 是毫秒级的，两台设备同刻写会并列，
     严格用 gt 可能漏掉并列的那条。多拉一点，按 id 去重即可。 */
  const WATERMARK_SLACK_MS = 5000;

  /* 一页多少行。Supabase 默认上限也是 1000，别指望一次拿完。 */
  const PAGE_SIZE = 1000;

  const QUEUE_KEY = 'wengu_cloud_queue_v1';
  const WATERMARK_KEY = 'wengu_cloud_wm_v1';
  const SESSION_KEY = 'wengu_cloud_session_v1';
  const FAMILY_KEY = 'wengu_cloud_family_v1';

  /* ------------------------------------------------------------------ 行映射 */

  /* 每行都带一份 raw（原始对象）。前端以后加字段、这边没建列，
     数据仍然不会丢，事后补迁移回填即可。 */

  function recToRow(r) {
    return {
      id: r.id,
      key: r.key,
      name: r.name || '',
      start_ms: r.start,
      end_ms: r.end,
      seconds: r.seconds || 0,
      sess: r.sess || 0,
      est: r.est || 0,
      submitted: !!r.submitted,
      checked: !!r.checked,
      habits: plain(r.habits),          // 奖励与犯错：{ 习惯 key: 次数 }
      habit_fix: plain(r.habitFix),      // 坏习惯的处理办法
      photos: Array.isArray(r.photos) ? r.photos : [],
      coach: !!r.coach,                  // 这段学习是家长陪着的
      raw: r,
    };
  }

  function recFromRow(row) {
    const base = plain(row.raw);
    const rec = {
      id: num(row.id),
      key: row.key,
      start: num(row.start_ms),
      end: num(row.end_ms),
      seconds: num(row.seconds),
    };
    if (row.name) rec.name = row.name;
    if (row.sess) rec.sess = num(row.sess);
    if (row.est) rec.est = num(row.est);
    if (row.submitted) rec.submitted = true;
    if (row.checked) rec.checked = true;
    // 习惯/处理办法/照片：列上有就用列，列还空着就退回 raw（没回填干净的老行）
    const habits = Object.keys(plain(row.habits)).length ? plain(row.habits) : plain(base.habits);
    if (Object.keys(habits).length) rec.habits = habits;
    const fix = Object.keys(plain(row.habit_fix)).length ? plain(row.habit_fix) : plain(base.habitFix);
    if (Object.keys(fix).length) rec.habitFix = fix;
    const photos = (Array.isArray(row.photos) && row.photos.length)
      ? row.photos
      : (Array.isArray(base.photos) ? base.photos : []);
    if (photos.length) rec.photos = photos;
    if (row.coach || base.coach) rec.coach = true;
    // raw 里可能有后来加的字段，先铺开再用列值覆盖，两边都不丢
    return Object.assign(base, rec);
  }

  function hwToRow(h) {
    return {
      id: h.id,
      title: h.title,
      subject: h.subject || '',
      status: h.status || 'todo',
      missing: !!h.missing,
      cat: h.cat || '',
      at_ms: h.at,
      from_day: h.fromDay || null,
      auto: h.auto || '',
      raw: h,
    };
  }

  function hwFromRow(row) {
    const base = plain(row.raw);
    return Object.assign(base, {
      id: num(row.id),
      title: row.title,
      subject: row.subject || '',
      status: row.status || 'todo',
      missing: !!row.missing,
      cat: row.cat || '',
      at: num(row.at_ms),
      updated: base.updated || num(row.at_ms),
      fromDay: row.from_day || '',
      auto: row.auto || '',
    });
  }

  function noteToRow(n) {
    return {
      id: n.id,
      type: n.type || 'study',
      name: n.name,
      extra: n.extra || '',
      memo: n.memo || '',
      at_ms: n.at,
      done: !!n.done,
      checked: !!n.checked,
      fixed: !!n.fixed,
      deducts: Array.isArray(n.deducts) ? n.deducts : [],
      fix: n.fix || '',                         // 处理办法：一段手写的字
      photos: Array.isArray(n.photos) ? n.photos : [],
      raw: n,
    };
  }

  function noteFromRow(row) {
    const base = plain(row.raw);
    const rowPhotos = Array.isArray(row.photos) ? row.photos : [];
    return Object.assign(base, {
      id: num(row.id),
      type: row.type || 'study',
      name: row.name,
      extra: row.extra || '',
      memo: row.memo || '',
      at: num(row.at_ms),
      done: !!row.done,
      checked: !!row.checked,
      fixed: !!row.fixed,
      deducts: Array.isArray(row.deducts) ? row.deducts : [],
      fix: row.fix || base.fix || '',
      photos: rowPhotos.length ? rowPhotos : (Array.isArray(base.photos) ? base.photos : []),
    });
  }

  function schoolToRow(s) {
    return {
      id: s.id,
      slot: s.slot || 'class',
      subject: s.subject || '',
      what: s.what || '',
      at_ms: s.at,
      raw: s,
    };
  }

  function schoolFromRow(row) {
    const base = plain(row.raw);
    return Object.assign(base, {
      id: num(row.id),
      slot: row.slot || 'class',
      subject: row.subject || '',
      what: row.what || '',
      at: num(row.at_ms),
    });
  }

  function mistakeToRow(m) {
    return {
      id: m.id,
      title: m.title,
      subject: m.subject || '',
      why: m.why || '',
      fix: m.fix || '',
      fixed: !!m.fixed,
      at_ms: m.at,
      raw: m,
    };
  }

  function mistakeFromRow(row) {
    const base = plain(row.raw);
    return Object.assign(base, {
      id: num(row.id),
      title: row.title,
      subject: row.subject || '',
      why: row.why || '',
      fix: row.fix || '',
      fixed: !!row.fixed,
      at: num(row.at_ms),
    });
  }

  function knowledgeToRow(pointId, k) {
    return {
      point_id: pointId,
      level: clampLevel(k.level),
      streak: num(k.streak),
      pass: num(k.pass),
      fail: num(k.fail),
      last_at_ms: num(k.lastAt),
      next_at_ms: num(k.nextAt),
      chars: plain(k.chars),
      segs: plain(k.segs),
      drill: plain(k.drill),
      log: Array.isArray(k.log) ? k.log : [],
      raw: k,
    };
  }

  function knowledgeFromRow(row) {
    const base = plain(row.raw);
    const out = {
      level: clampLevel(row.level),
      streak: num(row.streak),
      pass: num(row.pass),
      fail: num(row.fail),
      lastAt: num(row.last_at_ms),
      log: Array.isArray(row.log) ? row.log : [],
    };
    if (num(row.next_at_ms)) out.nextAt = num(row.next_at_ms);
    if (isObj(row.chars) && Object.keys(row.chars).length) out.chars = row.chars;
    if (isObj(row.segs) && Object.keys(row.segs).length) out.segs = row.segs;
    if (isObj(row.drill) && Object.keys(row.drill).length) out.drill = row.drill;
    return Object.assign(base, out);
  }

  function itemToRow(it) {
    return {
      name: it.name,
      cat: it.cat || '',
      at_ms: num(it.at),
      n: Math.max(1, num(it.n) || 1),
    };
  }

  function itemFromRow(row) {
    return {
      name: row.name,
      cat: row.cat || '',
      at: num(row.at_ms),
      n: Math.max(1, num(row.n) || 1),
    };
  }

  /* 整份 state -> 各表的行。不传 family_id，由客户端统一注入。 */
  function rowsFromState(state) {
    const s = state || {};
    const out = {};
    out.lesson_record = (s.records || []).map(recToRow);
    out.homework = (s.homework || []).map(hwToRow);
    out.note = (s.notes || []).map(noteToRow);
    out.school_day = (s.school || []).map(schoolToRow);
    out.mistake = (s.mistakes || []).map(mistakeToRow);
    out.knowledge = Object.keys(s.knowledge || {}).map(function (id) {
      return knowledgeToRow(id, s.knowledge[id]);
    });
    out.learning_item = (s.items || []).map(itemToRow);
    return out;
  }

  /**
   * 拉回来的行 -> 合并进本地 state（就地改，返回 state）。
   *
   * 合并规则：同一条（同 id / 同知识点 / 同内容名）云端覆盖本地，
   * 因为云端那份是「最后一次成功写上去的」，本地没推成功的改动在队列里，
   * 会在这之后补推上去，不会丢。
   * 带 deleted_at 的行从本地删掉 —— 这就是删除能传播到别的设备的原因。
   */
  function mergeIntoState(state, rows) {
    const s = state || {};
    const r = rows || {};

    s.records = mergeList(s.records, r.lesson_record, recFromRow, function (x) { return x.id; });
    s.homework = mergeList(s.homework, r.homework, hwFromRow, function (x) { return x.id; });
    s.notes = mergeList(s.notes, r.note, noteFromRow, function (x) { return x.id; });
    s.school = mergeList(s.school, r.school_day, schoolFromRow, function (x) { return x.id; });
    s.mistakes = mergeList(s.mistakes, r.mistake, mistakeFromRow, function (x) { return x.id; });
    s.items = mergeList(s.items, r.learning_item, itemFromRow, function (x) { return x.name; });

    s.knowledge = s.knowledge || {};
    (r.knowledge || []).forEach(function (row) {
      if (row.deleted_at) {
        delete s.knowledge[row.point_id];
        return;
      }
      s.knowledge[row.point_id] = knowledgeFromRow(row);
    });

    return s;
  }

  function mergeList(local, rows, fromRow, keyOf) {
    const list = Array.isArray(local) ? local.slice() : [];
    if (!Array.isArray(rows) || !rows.length) return list;

    const index = {};
    list.forEach(function (item, i) { index[keyOf(item)] = i; });

    rows.forEach(function (row) {
      const key = keyOf(fromRow(row));
      if (row.deleted_at) {
        if (key in index) {
          list[index[key]] = null;      // 先挖空，最后统一压紧
          delete index[key];
        }
        return;
      }
      const value = fromRow(row);
      if (key in index) list[index[key]] = value;
      else {
        index[key] = list.length;
        list.push(value);
      }
    });

    return list.filter(Boolean);
  }

  /* ------------------------------------------------------------------ 镜像 */

  /**
   * 把云端这份「复制」到本地：云端为准。
   *
   * 和 mergeIntoState 的区别是「谁说了算」：
   *   merge  —— 并集，本地多出来的留着（适合离线攒了一堆要往上推）
   *   mirror —— 云端是唯一真相，本地独有的行丢掉（适合「有网就用云端」）
   *
   * 两条保护，缺一条就会把人数据清掉：
   *   1. 云端这张表一行有效数据都没有时，本地不动 —— 新库、首次登录、
   *      RLS 读不到，都长这样，绝不能当成「云端说全删了」
   *   2. 本地相对顺序保留，云端新增的接在末尾（和 push 的习惯一致）
   */
  function mirrorIntoState(state, rows) {
    const s = state || {};
    const r = rows || {};

    s.records = mirrorList(s.records, r.lesson_record, recFromRow, function (x) { return x.id; });
    s.homework = mirrorList(s.homework, r.homework, hwFromRow, function (x) { return x.id; });
    s.notes = mirrorList(s.notes, r.note, noteFromRow, function (x) { return x.id; });
    s.school = mirrorList(s.school, r.school_day, schoolFromRow, function (x) { return x.id; });
    s.mistakes = mirrorList(s.mistakes, r.mistake, mistakeFromRow, function (x) { return x.id; });
    s.items = mirrorList(s.items, r.learning_item, itemFromRow, function (x) { return x.name; });

    const liveK = (r.knowledge || []).filter(function (x) { return !x.deleted_at; });
    if (liveK.length) {
      s.knowledge = {};
      liveK.forEach(function (row) { s.knowledge[row.point_id] = knowledgeFromRow(row); });
    }

    return s;
  }

  function mirrorList(local, rows, fromRow, keyOf) {
    const list = Array.isArray(local) ? local : [];
    const remote = (Array.isArray(rows) ? rows : []).filter(function (x) { return !x.deleted_at; });
    if (!remote.length) return list;        // 云端空：别动本地

    const byKey = new Map();
    remote.forEach(function (row) {
      const v = fromRow(row);
      byKey.set(String(keyOf(v)), v);
    });

    const out = [];
    list.forEach(function (item) {
      const k = String(keyOf(item));
      if (byKey.has(k)) { out.push(byKey.get(k)); byKey.delete(k); }   // 云端有：用云端的
    });
    byKey.forEach(function (v) { out.push(v); });                      // 云端新增：接在后面
    return out;
  }

  /* ------------------------------------------------------------------ 小工具 */

/* 行指纹：内容一变指纹就变，用来算增量。
   只占几十个字符，几千行也存得下 localStorage。 */
function fingerprint(row) {
  const s = JSON.stringify(row);
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return s.length.toString(36) + '-' + h.toString(36);
}

/**
 * 比出「这一轮要发什么」：当前行 vs 上次推成功的快照。
 *
 * 推 upsert 只看内容有没有变；删除靠「快照里有、现在没了」反推 ——
 * 这样断网期间增删改都只记在本地，联网后一次算清楚，不用额外的操作日志。
 */
function diffRows(rows, snap) {
  const upserts = [];
  const deletes = [];

  Object.keys(rows || {}).forEach(function (table) {
    const col = keyColumn(table);
    const before = (snap && snap[table]) || {};
    const seen = {};

    (rows[table] || []).forEach(function (row) {
      const key = String(row[col]);
      seen[key] = true;
      const fp = fingerprint(row);
      if (before[key] !== fp) upserts.push({ table: table, key: key, fp: fp, row: row });
    });

    Object.keys(before).forEach(function (key) {
      if (!seen[key]) deletes.push({ table: table, key: key });
    });
  });

  return { upserts: upserts, deletes: deletes };
}

  function plain(v) {
    return isObj(v) ? Object.assign({}, v) : {};
  }
  function isObj(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function num(v) {
    const n = Number(v);
    return isFinite(n) ? n : 0;
  }
  function clampLevel(v) {
    const n = Math.round(num(v));
    return n < 0 ? 0 : n > 3 ? 3 : n;
  }

  /* --------------------------------------------------------------- 客户端 */

  /**
   * @param {object} cfg
   * @param {string} cfg.url     Supabase 项目地址，如 https://xxx.supabase.co
   * @param {string} cfg.key     publishable key（可公开，安全靠 RLS）
   * @param {string} [cfg.familyId] 家庭 id。不填就在登录后自己查 family_member
   * @param {function} [cfg.fetch] 注入 fetch（测试用），默认用全局 fetch
   * @param {object} [cfg.storage] 注入 localStorage（测试用）
   */
  function createCloud(cfg) {
    const conf = cfg || {};
    const base = String(conf.url || '').replace(/\/+$/, '');
    const apiKey = conf.key || '';
    const store = conf.storage || global.localStorage;
    const doFetch = conf.fetch || function (url, init) {
      // 每次现取：测试里换掉 window.fetch 之后才能生效
      if (typeof global.fetch !== 'function') throw new Error('cloud: 这个环境没有 fetch');
      return global.fetch(url, init);
    };
    let familyId = conf.familyId || '';

    function read(key, fallback) {
      try {
        const raw = store.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) {
        return fallback;
      }
    }
    function write(key, value) {
      try {
        store.setItem(key, JSON.stringify(value));
      } catch (e) { /* 存不下就算了，下次再来 */ }
    }

    const enabled = !!(base && apiKey && doFetch);

    function session() {
      return read(SESSION_KEY, null);
    }
    function hasSession() {
      const s = session();
      return !!(s && s.access_token && s.refresh_token);
    }

    async function authPost(grant, body) {
      const res = await doFetch(base + '/auth/v1/token?grant_type=' + grant, {
        method: 'POST',
        headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(errText(data, res.status));
      return data;
    }

    /* 换来的票统一从这里落盘：uid 要留住，
       否则刷新一次 token 就查不到自己属于哪个家了。 */
    function saveSession(data, prev) {
      const old = prev || {};
      const s = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || old.refresh_token,
        expires_at: Date.now() + (num(data.expires_in) || 3600) * 1000,
        email: (data.user && data.user.email) || old.email || '',
        uid: (data.user && data.user.id) || old.uid || '',
      };
      write(SESSION_KEY, s);
      return s;
    }

    /** 邮箱 + 密码登录；成功后 token 存本地，之后 kid 视图也靠它静默同步。 */
    async function signIn(email, password) {
      const data = await authPost('password', { email: email, password: password });
      const s = saveSession(data);
      s.email = s.email || email;
      return s;
    }

    async function signOut() {
      const s = session();
      write(SESSION_KEY, null);
      write(FAMILY_KEY, null);
      familyId = conf.familyId || '';
      if (!s || !s.access_token) return;
      try {
        await doFetch(base + '/auth/v1/logout', {
          method: 'POST',
          headers: authHeaders(s.access_token),
        });
      } catch (e) { /* 退不掉也不用管，本地已经清了 */ }
    }

    /** 快过期（或已过期）就先换一张，避免每次请求都 401 再重试。 */
    async function ensureToken() {
      const s = session();
      if (!s || !s.refresh_token) return null;
      if (s.access_token && s.expires_at && s.expires_at - 60000 > Date.now()) return s.access_token;

      const next = saveSession(await authPost('refresh_token', { refresh_token: s.refresh_token }), s);
      return next.access_token;
    }

    /**
     * 家庭 id 不让人手填：填错了 RLS 只会返回空结果，看起来像「云端没数据」，
     * 排查起来很费劲。登录后从 family_member 查一次，然后缓存住。
     */
    async function ensureFamily() {
      if (familyId) return familyId;

      const cached = read(FAMILY_KEY, null);
      if (cached) { familyId = cached; return familyId; }

      const uid = (session() || {}).uid;
      if (!uid) throw new Error('cloud: 先登录才知道是哪个家');

      const rows = await rest(
        'GET',
        'family_member?select=family_id&user_id=eq.' + encodeURIComponent(uid) + '&limit=1'
      );
      if (!Array.isArray(rows) || !rows.length) {
        throw new Error('cloud: 这个账号还没绑到任何家庭');
      }

      familyId = rows[0].family_id;
      write(FAMILY_KEY, familyId);
      return familyId;
    }

    /** 调数据库里的函数（create_family_invite / join_family / my_family_id 那几个） */
    async function rpc(name, args) {
      if (!enabled) throw new Error('cloud: 没配置');
      const token = await ensureToken();
      if (!token) throw new Error('cloud: 没登录');

      const body = JSON.stringify(args || {});
      const go = function (tk) {
        return doFetch(base + '/rest/v1/rpc/' + name, {
          method: 'POST',
          headers: authHeaders(tk),
          body: body,
        });
      };

      let res = await go(token);
      if (res.status === 401) {
        const fresh = saveSession(
          await authPost('refresh_token', { refresh_token: (session() || {}).refresh_token }),
          session()
        );
        res = await go(fresh.access_token);
      }

      const data = await readJson(res);
      if (!res.ok) {
        // 把库函数的 errcode（P0005 之类）也挂到 Error 上：调用方要按错误类型分支，
        // 靠匹配中文 message 太脆
        const err = new Error(errText(data, res.status));
        err.code = (data && (data.code || data.error_code)) || '';
        err.status = res.status;
        throw err;
      }
      return data;
    }

    /** 我在哪个家。没加入过就返回 null —— 界面要拿这个 null 去提示「先绑家庭」 */
    async function myFamily(force) {
      if (familyId && !force) return familyId;
      if (!force) {
        const cached = read(FAMILY_KEY, null);
        if (cached) { familyId = cached; return familyId; }
      }

      const fid = await rpc('my_family_id', {});
      familyId = fid || '';
      write(FAMILY_KEY, familyId || null);
      return familyId || null;
    }

    /** 摇一个邀请码，另一台设备输进去就绑进这个家 */
    async function createInvite(hours) {
      const code = await rpc('create_family_invite', { ttl_hours: hours || 24 });
      return String(code || '');
    }

    /** 凭邀请码把当前账号绑进那个家，返回家庭 id */
    async function joinFamily(code) {
      const fid = await rpc('join_family', { p_code: String(code || '').trim() });
      if (fid) {
        familyId = fid;
        write(FAMILY_KEY, fid);
      }
      return fid || '';
    }

    /** 这个家有哪些账号。邮箱只有库里的 security definer 函数读得到 */
    async function listMembers() {
      const rows = await rpc('list_family_members', {});
      return Array.isArray(rows) ? rows : [];
    }

    /** 给另一个账号开/关管理员。只有管理员能调 */
    async function setMemberAdmin(uid, admin) {
      await rpc('set_family_admin', { p_user: uid, p_admin: !!admin });
    }

    /** 把一个账号移出家庭。删的是成员关系，不是账号，也不是孩子的历史数据 */
    async function removeMember(uid) {
      await rpc('remove_family_member', { p_user: uid });
    }

    /**
     * 建一个账号，但不接管当前登录态。
     * 管理员替家里新成员建号时用：signup 成功会返回一张票，这里刻意不落盘，
     * 落盘就等于把管理员的会话换成新成员的，家庭列表当场全变。
     * confirmed=false 表示项目开着邮箱确认，成员还得去点一下邮件才能登录。
     */
    async function signUpSilent(email, password) {
      if (!enabled) throw new Error('cloud: 没配置');
      const res = await doFetch(base + '/auth/v1/signup', {
        method: 'POST',
        headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        const err = new Error(errText(data, res.status));
        err.code = (data && (data.code || data.error_code)) || '';
        err.status = res.status;
        throw err;
      }
      const user = (data && data.user) || data || {};
      return {
        uid: user.id || '',
        confirmed: !!(user.email_confirmed_at || user.confirmed_at || (data && data.access_token)),
      };
    }

    /** 管理员按邮箱找账号 id；没这个邮箱返回 '' */
    async function findUserByEmail(email) {
      const uid = await rpc('admin_find_user', { p_email: String(email || '').trim() });
      return uid || '';
    }

    /** 把某个账号绑进当前家，返回家庭 id */
    async function bindMember(uid) {
      const fid = await rpc('admin_bind_member', { p_user: uid });
      return fid || '';
    }

    /**
     * 管理员一步加成员：建号（邮箱已注册就复用）→ 绑进家。
     * needConfirm=true 走官方 signup，按项目设置发确认邮件；
     * needConfirm=false 走库里的 admin_create_member，直接建一个已确认的号，
     * 不发信、不受 Supabase 每小时几封的邮件额度限制，成员拿初始密码就能登。
     * 返回 { uid, confirmed, existed, familyId }
     */
    async function addMember(email, password, needConfirm) {
      const mail = String(email || '').trim();
      const pwd = String(password || '');
      if (!mail) throw new Error('先填要添加的邮箱');
      if (pwd.length < 6) throw new Error('初始密码至少 6 位');

      // 先说「不用确认」这条：库函数不在（迁移没部署）或邮箱已被占，
      // 都安静地落到下面那条官方路径上，别让家长卡在这里
      if (needConfirm === false) {
        try {
          const made = await rpc('admin_create_member', { p_email: mail, p_password: pwd });
          if (made) {
            const fid = await bindMember(made);
            return { uid: made, confirmed: true, existed: false, familyId: fid, noMail: true };
          }
        } catch (e) {
          const msg = String((e && e.message) || e);
          const code = (e && e.code) || '';
          const retry = code === 'P0005' || /PGRST202|schema cache|已经有账号/.test(msg);
          if (!retry) throw e;          // 不是管理员、密码太短这类，照实报
        }
      }

      let uid = '';
      let confirmed = false;
      let existed = false;

      try {
        const made = await signUpSilent(mail, pwd);
        uid = made.uid;
        confirmed = made.confirmed;
        // 邮箱已经注册过时，Supabase 会「假装成功」回一个并不在 auth.users 里的 id，
        // 拿它去绑家会撞 family_member 的外键。以库里查到的真实 uid 为准。
        const real = await findUserByEmail(mail).catch(function () { return ''; });
        if (real && real !== uid) {
          uid = real;
          existed = true;
          confirmed = true;
        } else if (real) {
          uid = real;
        }
        if (!uid) throw new Error('这个邮箱建号没拿到账号 id');
      } catch (e) {
        // 这个邮箱早就注册过：不当作失败，改成把老账号拉进家
        const msg = String((e && e.message) || e);
        const dup = /already|registered|exists/i.test(msg) || (e && e.code === 'user_already_exists');
        if (!dup) throw e;
        existed = true;
        uid = await findUserByEmail(mail);
        // 老账号当年能注册成功并确认过，否则它根本登不进来
        confirmed = true;
        if (!uid) throw new Error('这个邮箱已有账号，但查不到它');
      }

      const fid = await bindMember(uid);
      return { uid: uid, confirmed: confirmed, existed: existed, familyId: fid };
    }

    /* ---------------- 注册新家：申请 → 审批 ---------------- */

    /* 提交申请时还没登录，rpc() 会因为没 token 直接抛错，所以单独走一条 anon 通道：
       只带 apikey，不带 Authorization */
    async function rpcAnon(name, args) {
      if (!enabled) throw new Error('cloud: 没配置');
      const res = await doFetch(base + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {}),
      });
      const data = await readJson(res);
      if (!res.ok) {
        const err = new Error(errText(data, res.status));
        err.code = (data && (data.code || data.error_code)) || '';
        err.status = res.status;
        throw err;
      }
      return data;
    }

    /** 提交注册申请：立刻建一个能登录的号，挂一条 pending 等审批人批 */
    async function requestSignup(email, password) {
      const mail = String(email || '').trim();
      const pwd = String(password || '');
      if (!mail) throw new Error('先填邮箱');
      if (pwd.length < 6) throw new Error('密码至少 6 位');
      return rpcAnon('request_family_signup', { p_email: mail, p_password: pwd });
    }

    /** 我自己的申请到哪一步了；没提交过返回 null */
    async function mySignup() {
      if (!hasSession()) return null;
      try {
        const rows = await rpc('my_signup', {});
        return Array.isArray(rows) && rows.length ? rows[0] : null;
      } catch (e) {
        return null;      // 函数没部署或读不到：当没申请过，别用这个挡住正常登录
      }
    }

    /** 审批人看还没批的申请；没权限时库那边抛 P0004 */
    async function listSignups() {
      return rpc('list_family_signups', {});
    }

    /** 批准：建一个新家、把申请人设成管理员，返回新家庭 id */
    async function approveSignup(uid) {
      return rpc('approve_family_signup', { p_user: uid });
    }

    /** 拒掉一条申请 */
    async function rejectSignup(uid) {
      return rpc('reject_family_signup', { p_user: uid });
    }

    function authHeaders(token) {
      const h = { apikey: apiKey, 'Content-Type': 'application/json' };
      if (token) h.Authorization = 'Bearer ' + token;
      return h;
    }

    /** 统一的 REST 调用：自动带 token，401 时换一次再重试。
     *  opts.keepalive：页面正在关掉时用，浏览器会把这一个请求发完再走。
     *  keepalive 有 64KB 上限，超了整条请求直接失败，所以只在体量小的时候开。 */
    async function rest(method, path, body, extraHeaders, opts) {
      if (!enabled) throw new Error('cloud: 没配置');
      const token = await ensureToken();
      if (!token) throw new Error('cloud: 没登录');

      const headers = Object.assign(authHeaders(token), extraHeaders || {});
      const init = { method: method, headers: headers };
      if (body !== undefined) init.body = JSON.stringify(body);
      if (opts && opts.keepalive && typeof init.body === 'string' && init.body.length < 60000) {
        init.keepalive = true;
      }

      let res = await doFetch(base + '/rest/v1/' + path, init);

      if (res.status === 401) {
        const fresh = saveSession(
          await authPost('refresh_token', { refresh_token: (session() || {}).refresh_token }),
          session()
        );
        init.headers = Object.assign(authHeaders(fresh.access_token), extraHeaders || {});
        res = await doFetch(base + '/rest/v1/' + path, init);
      }

      const data = await readJson(res);
      if (!res.ok) throw new Error(errText(data, res.status));
      return data;
    }

    /* 批量 upsert。冲突键是主键，所以不用传 on_conflict。 */
    async function upsert(table, rows, opts) {
      if (!rows || !rows.length) return 0;
      const fid = await ensureFamily();
      const payload = rows.map(function (row) {
        return Object.assign({ family_id: fid }, row);
      });
      await rest('POST', table, payload, { Prefer: 'resolution=merge-duplicates,return=minimal' }, opts);
      return rows.length;
    }

    /**
     * 软删除。id 表用 id 列，learning_item 用 name，knowledge 用 point_id。
     * 一次 PATCH 打完同一张表的一批，避免一条一个请求。
     */
    async function softDelete(table, keys, opts) {
      if (!keys || !keys.length) return 0;
      const fid = await ensureFamily();
      const column = keyColumn(table);
      const list = keys.map(function (k) { return String(k); }).join(',');
      const path = table + '?family_id=eq.' + encodeURIComponent(fid) +
        '&' + column + '=in.(' + list.split(',').map(encodeURIComponent).join(',') + ')';
      await rest('PATCH', path, { deleted_at: new Date().toISOString() }, { Prefer: 'return=minimal' }, opts);
      return keys.length;
    }

    /* --------------------------------------------------------------- 照片 */

    /* 照片放 wengu-photo 私有桶，路径约定 {家庭 id}/{记录 id}/{随机名}.jpg。
       读的时候要现签一个临时地址：桶是私有的，链接过期就失效。 */

    function photoBase() {
      return base + '/storage/v1';
    }

    function encodePath(path) {
      return String(path || '').split('/').map(encodeURIComponent).join('/');
    }

    /** 传一张照片，失败就抛错（调用方决定是重试还是排队） */
    async function uploadPhoto(path, blob) {
      if (!enabled) throw new Error('cloud: 没配置');
      const token = await ensureToken();
      if (!token) throw new Error('cloud: 没登录');

      const res = await doFetch(photoBase() + '/object/wengu-photo/' + encodePath(path), {
        method: 'POST',
        headers: {
          apikey: apiKey,
          Authorization: 'Bearer ' + token,
          'Content-Type': (blob && blob.type) || 'image/jpeg',
          'x-upsert': 'true',
          'cache-control': '31536000',
        },
        body: blob,
      });

      if (!res.ok) {
        const text = await res.text().catch(function () { return ''; });
        throw new Error('photo: HTTP ' + res.status + ' ' + String(text).slice(0, 120));
      }
      return path;
    }

    /** 拿一个临时可访问的地址（默认 1 小时） */
    async function photoUrl(path, expiresIn) {
      if (!enabled) throw new Error('cloud: 没配置');
      const token = await ensureToken();
      if (!token) throw new Error('cloud: 没登录');

      const res = await doFetch(photoBase() + '/object/sign/wengu-photo/' + encodePath(path), {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({ expiresIn: expiresIn || 3600 }),
      });

      const data = await readJson(res);
      if (!res.ok) throw new Error(errText(data, res.status));
      const rel = (data && (data.signedURL || data.signedUrl)) || '';
      if (!rel) throw new Error('photo: 没拿到地址');
      return rel.charAt(0) === '/' ? photoBase() + rel : rel;
    }

    /** 删掉一张照片文件。删不掉也不影响记录，最多留个孤儿文件 */
    async function removePhoto(path) {
      if (!enabled) throw new Error('cloud: 没配置');
      const token = await ensureToken();
      if (!token) throw new Error('cloud: 没登录');

      const res = await doFetch(photoBase() + '/object/wengu-photo/' + encodePath(path), {
        method: 'DELETE',
        headers: { apikey: apiKey, Authorization: 'Bearer ' + token },
      });
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(function () { return ''; });
        throw new Error('photo: HTTP ' + res.status + ' ' + String(text).slice(0, 120));
      }
      return true;
    }

    /**
     * 增量拉取。
     * 注意这里带上了软删除的行 —— 删除要靠它们传播，拉完再由 mergeIntoState 剔除。
     *
     * 每页 1000 行。第一次登录要把全部历史搬过来，超过一页就继续翻，
     * 否则会静默截断（前 1000 条进来了，后面的永远看不见）。
     */
    async function pull(sinceIso) {
      const fid = await ensureFamily();
      const out = {};
      const floor = sinceIso
        ? new Date(new Date(sinceIso).getTime() - WATERMARK_SLACK_MS).toISOString()
        : new Date(0).toISOString();

      for (const table of TABLES) {
        const rows = [];
        let offset = 0;

        for (;;) {
          const path = table + '?select=*' +
            '&family_id=eq.' + encodeURIComponent(fid) +
            '&updated_at=gte.' + encodeURIComponent(floor) +
            '&order=updated_at.asc,' + keyColumn(table) + '.asc' +
            '&limit=' + PAGE_SIZE + '&offset=' + offset;
          const page = await rest('GET', path);
          const list = Array.isArray(page) ? page : [];
          rows.push.apply(rows, list);
          if (list.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }

        out[table] = rows;
      }

      return out;
    }

    /** app_state：整块 jsonb，一行。装「现在在干什么」这类全家共用的状态。 */
    async function getAppState() {
      const fid = await ensureFamily();
      const rows = await rest('GET', 'app_state?select=data,rev&family_id=eq.' + encodeURIComponent(fid));
      if (!Array.isArray(rows) || !rows.length) return null;
      return rows[0];
    }

    /** 只写传进来的那几个键，其它键原样留着（将来 app_state 里还会有别的东西） */
    async function putAppState(patch) {
      const fid = await ensureFamily();
      const cur = await getAppState();
      const data = Object.assign({}, (cur && cur.data) || {}, patch || {});
      await rest('POST', 'app_state', [{ family_id: fid, data: data }], {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      });
      return data;
    }

    /* ------------------------------------------------------------- 待发队列 */

    /**
     * 断网时的写入先落这里，联网后按顺序补发。
     * 队列只存「要做什么」，不存整份 state —— 省空间，也不会和本地数据打架。
     */
    function queue() {
      const q = read(QUEUE_KEY, []);
      return Array.isArray(q) ? q : [];
    }
    function enqueue(op) {
      const q = queue();
      q.push(op);
      write(QUEUE_KEY, q);
      return q.length;
    }
    function pendingCount() {
      return queue().length;
    }

    /** 把队列里的操作按顺序发出去；中途失败就停，剩下的留着下次。 */
    async function flush() {
      const q = queue();
      if (!q.length) return 0;

      let done = 0;
      while (q.length) {
        const op = q[0];
        try {
          if (op.op === 'upsert') await upsert(op.table, op.rows);
          else if (op.op === 'delete') await softDelete(op.table, op.keys);
        } catch (e) {
          break;                       // 网络或权限问题，剩下的留到下次
        }
        q.shift();
        done += 1;
        write(QUEUE_KEY, q);
      }
      return done;
    }

    function watermark() {
      return read(WATERMARK_KEY, null);
    }
    function setWatermark(iso) {
      if (iso) write(WATERMARK_KEY, iso);
    }

    return {
      enabled: enabled,
      hasSession: hasSession,
      session: session,
      signIn: signIn,
      signOut: signOut,
      ensureToken: ensureToken,
      ensureFamily: ensureFamily,
      myFamily: myFamily,
      createInvite: createInvite,
      joinFamily: joinFamily,
      listMembers: listMembers,
      setMemberAdmin: setMemberAdmin,
      removeMember: removeMember,
      addMember: addMember,
      signUpSilent: signUpSilent,
      findUserByEmail: findUserByEmail,
      bindMember: bindMember,
      requestSignup: requestSignup,
      mySignup: mySignup,
      listSignups: listSignups,
      approveSignup: approveSignup,
      rejectSignup: rejectSignup,
      rpc: rpc,
      upsert: upsert,
      softDelete: softDelete,
      uploadPhoto: uploadPhoto,
      photoUrl: photoUrl,
      removePhoto: removePhoto,
      pull: pull,
      getAppState: getAppState,
      putAppState: putAppState,
      enqueue: enqueue,
      flush: flush,
      queue: queue,
      pendingCount: pendingCount,
      watermark: watermark,
      setWatermark: setWatermark,
    };
  }

  /** 主键列名：别的表都叫 id，这两张表不是。 */
  function keyColumn(table) {
    if (table === 'learning_item') return 'name';
    if (table === 'knowledge') return 'point_id';
    return 'id';
  }

  async function readJson(res) {
    try {
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch (e) {
      return null;
    }
  }

  function errText(data, status) {
    if (data && (data.message || data.error_description || data.msg)) {
      return data.message || data.error_description || data.msg;
    }
    if (data && data.code) return String(data.code) + ' (HTTP ' + status + ')';
    return 'HTTP ' + status;
  }

  global.WGCloud = {
    TABLES: TABLES,
    rowsFromState: rowsFromState,
    mergeIntoState: mergeIntoState,
    mirrorIntoState: mirrorIntoState,
    createCloud: createCloud,
    fingerprint: fingerprint,
    diffRows: diffRows,
    keyColumn: keyColumn,
  };
})(typeof window !== 'undefined' ? window : globalThis);
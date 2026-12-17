/*
 * 温故 WenGu · 本机小服务
 *
 * 两件事：
 *   1. 把 index.html 等静态文件发给浏览器（和以前一样）
 *   2. 顺手当「文件版数据库」：数据存在 data/wengu-state.json，
 *      前端每次保存 POST 过来写盘，每天留一份快照（保留最近 30 天）
 *
 * 用法：node tools/serve.js        默认端口 8765
 *      PORT=9000 node tools/serve.js
 *
 * 注意：监听 0.0.0.0，同一个 WiFi 下的手机、平板都能打开。
 *      不要把 8765 端口映射到公网，这个接口没有密码。
 */
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const STATE_FILE = path.join(DATA_DIR, "wengu-state.json");
const PORT = Number(process.env.PORT || 8765);
const KEEP_DAYS = 30;
const MAX_BODY = 8 * 1024 * 1024;          // 8 MB，够放好多年的记录

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

/* ===================== 磁盘上的数据 ===================== */

/* 现状：{ rev, savedAt, data }，data 就是前端整份 state */
function readStore() {
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8");
    const box = JSON.parse(raw);
    if (!box || typeof box !== "object") return { rev: 0, savedAt: "", data: null };
    return {
      rev: Number(box.rev) || 0,
      savedAt: typeof box.savedAt === "string" ? box.savedAt : "",
      data: box.data && typeof box.data === "object" ? box.data : null
    };
  } catch (e) {
    return { rev: 0, savedAt: "", data: null };   // 没文件 / 文件坏了：当成空的，不炸
  }
}

/* 原子写：先写 .tmp 再 rename，断电也不会留下半个文件 */
function writeStore(box) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(box, null, 2), "utf8");
  fs.renameSync(tmp, STATE_FILE);
}

function dayKey(d) {
  const p = function (n) { return n < 10 ? "0" + n : "" + n; };
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/* 每天第一笔保存时留一份当天快照，顺手删掉 30 天前的 */
function snapshot(data) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const file = path.join(BACKUP_DIR, "wengu-" + dayKey(new Date()) + ".json");
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
      console.log("[snapshot] " + path.basename(file));
    }

    const keep = [];
    const today = new Date();
    for (let i = 0; i < KEEP_DAYS; i += 1) {
      const d = new Date(today.getTime() - i * 86400000);
      keep.push("wengu-" + dayKey(d) + ".json");
    }
    fs.readdirSync(BACKUP_DIR).forEach(function (name) {
      if (!/^wengu-\d{4}-\d{2}-\d{2}\.json$/.test(name)) return;
      if (keep.indexOf(name) >= 0) return;
      fs.unlinkSync(path.join(BACKUP_DIR, name));
      console.log("[snapshot] 清理 " + name);
    });
  } catch (e) {
    console.warn("[snapshot] 失败", e.message);
  }
}

/* ===================== HTTP ===================== */

function sendJson(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": buf.length,
    "Cache-Control": "no-store"
  });
  res.end(buf);
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on("data", function (c) {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", function () { resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", reject);
  });
}

/* ---------- 数据接口 ---------- */

async function handleState(req, res) {
  if (req.method === "GET") {
    const box = readStore();
    sendJson(res, 200, { rev: box.rev, savedAt: box.savedAt, data: box.data });
    return;
  }

  if (req.method !== "POST") { sendJson(res, 405, { error: "method" }); return; }

  let body = null;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    sendJson(res, 400, { error: "bad json" });
    return;
  }
  if (!body || typeof body !== "object" || !body.data || typeof body.data !== "object") {
    sendJson(res, 400, { error: "bad payload" });
    return;
  }

  const cur = readStore();

  // 版本号对不上：别覆盖，把最新的还回去，让前端先合并
  if (Number(body.rev) !== cur.rev) {
    sendJson(res, 409, { rev: cur.rev, savedAt: cur.savedAt, data: cur.data });
    return;
  }

  const next = { rev: cur.rev + 1, savedAt: new Date().toISOString(), data: body.data };
  try {
    writeStore(next);
  } catch (e) {
    console.error("[state] 写盘失败", e.message);
    sendJson(res, 500, { error: "write failed" });
    return;
  }

  snapshot(body.data);
  sendJson(res, 200, { ok: true, rev: next.rev, savedAt: next.savedAt });
}

/* ---------- 静态文件 ---------- */

function serveStatic(req, res) {
  let pathname = "/";
  try {
    pathname = decodeURIComponent((req.url || "/").split("?")[0]);
  } catch (e) {
    pathname = "/";
  }
  if (pathname === "/") pathname = "/index.html";

  // data/ 里是她的真实记录，不通过静态路径暴露
  if (pathname.indexOf("/data/") === 0) { res.writeHead(404); res.end("404"); return; }

  const file = path.join(ROOT, path.normalize(pathname));
  if (file.indexOf(ROOT) !== 0) { res.writeHead(404); res.end("404"); return; }   // 挡住 ../

  fs.readFile(file, function (err, buf) {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404"); return; }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(buf);
  });
}

const server = http.createServer(function (req, res) {
  const url = req.url || "/";
  if (url.split("?")[0] === "/api/state") {
    handleState(req, res).catch(function (e) {
      console.error("[api] 出错", e && e.message);
      sendJson(res, 500, { error: "server" });
    });
    return;
  }
  serveStatic(req, res);
});

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach(function (name) {
    (nets[name] || []).forEach(function (n) {
      if (n.family === "IPv4" && !n.internal) out.push(n.address);
    });
  });
  return out;
}

server.listen(PORT, "0.0.0.0", function () {
  const box = readStore();
  console.log("温故已启动 · 端口 " + PORT);
  console.log("  本机       http://127.0.0.1:" + PORT + "/index.html");
  lanAddresses().forEach(function (ip) {
    console.log("  同一 WiFi  http://" + ip + ":" + PORT + "/index.html");
  });
  console.log("  数据       " + STATE_FILE + (box.rev ? "（rev " + box.rev + "）" : "（还没有，等第一笔保存）"));
  console.log("  快照       " + BACKUP_DIR + "（留最近 " + KEEP_DAYS + " 天）");
});

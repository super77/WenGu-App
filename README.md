# 温故 WenGu

三年级女儿的学业记录 Web App：点一个项目就开始计时，学完记一笔；作业、「在校」和「居家学习」两条线分开记，进度和日历自动汇总。

页面本身**零构建、零运行时依赖**——`index.html` + 一个 CSS + 四个 JS，纯静态托管在 GitHub Pages 上。数据直连 **Supabase**（Postgres + Auth + RLS），没有自建后台。

## 七个页面

| tab | 干什么 |
| --- | --- |
| **居家学习**（首页） | 状态卡（这一轮学到哪了）+ 学习区（点项目计时、设预计时长、看历史作业、分次记录）+ 活动网格（休息/上厕所/眼保健操等） |
| **在校** | 今天的作业清单，可切「只看今天 / 看历史作业」 |
| **记录** | 所有计时记录，可改可删、导出日报图 |
| **日历** | 按天看学了什么，点某天进详情 |
| **进度** | 知识点掌握度（81 条知识点 + 16 个母题） |
| **天气** | 当前天气与两天预报（Open-Meteo，不需要 key） |
| **管理** | 浏览器与云端各有多少条、还有多少没上传，两个按钮：上传 / 下载 |

## 跑起来

只有一条路：**静态文件 + 云端数据库**。

```powershell
python -m http.server 8765 --bind 0.0.0.0
```

打开 `http://127.0.0.1:8765/index.html`，用邮箱密码登录（账号在 Supabase → Authentication → Users 里建），登录后数据直接读写云端。

**页面一打开就要求登录**，这是有意的：RLS 只认 `auth.uid()`，没有会话的写入会被数据库拒绝。孩子模式下记的东西也一样——先登录，再记，全部落到云端。

`tools/config.plain.js` 里的 `cloud.url` / `cloud.key` 留空时，登录闸门会自动放行，退化成「纯本机」模式（数据只在 localStorage，不进云端）。这样配置没填也不会把人锁在登录框外面。

### 数据库

建库、迁移、RLS、seed 全在并排的 `WenGu-Ddl` 仓库里，用 Supabase CLI 推：

```powershell
cd G:\workspace\WenGu-Ddl
supabase db push --db-url "$env:SUPABASE_DB_URL"
```

连接串要用 **Session pooler**（`aws-N-<region>.pooler.supabase.com:5432`，用户名 `postgres.<ref>`）：Supabase 免费版的直连域名只解析 IPv6，GitHub runner 只有 IPv4，直连必挂。

## 数据怎么走

```
点一下开始            → 内存 state
改完任何东西          → saveState()
   ├─ localStorage    wengu_activity_v1（断网也不丢）
   └─ cloudTouch()    打标记，下一拍推云端
cloudFlush()          → diff 出变更行 → upsert / 软删除
cloudSync()           → 先推后拉（反过来会被服务器旧数据盖掉）
```

| 东西 | 在哪 |
| --- | --- |
| 业务数据 | 浏览器 `localStorage` 的 `wengu_activity_v1` + 云端 7 张行级表 |
| 上次推送快照 | `wengu_cloud_snap_v1`（用来算 diff，不推整份） |
| 拉取水位 | `wengu_cloud_wm_v1`（`updated_at >= 水位 - 5s`，满 1000 行继续翻页） |
| 断网队列 | `wengu_cloud_queue_v1` |
| 会话 | `wengu_cloud_session_v1`（refresh_token 换票） |
| 归属家庭 | `wengu_cloud_family_v1`（登录后从 `family_member` 查一次缓存） |

云端表结构要点：时间只存毫秒整数（`*_ms bigint`）；`day` 字段由触发器按固定 +08:00 纯算术算；id 由前端生成；每表留一份 `raw jsonb` 兜未来字段；删除是**软删除**（`deleted_at`），否则跨设备删除会复活。

## 离线

`sw.js` 把外壳存一份，装过之后断网也能打开、能记录，联网后自动把增量补上去。

- 页面导航 network-first（3 秒没回就用缓存）；带 `?v=` 的资源 cache-first；其余 stale-while-revalidate
- 跨域请求（天气、Supabase）一律不管，交给页面自己兜
- `SHELL` 清单里那几个脚本**必须带 `?v=`**，否则缓存键对不上，断网首开因为 `WGCloud` 未定义直接白屏
- 只在安全上下文（`https` / `localhost` / `127.0.0.1`）注册；http 局域网下浏览器不允许，静默跳过

## 目录结构

```
WenGu-App/
├── index.html                  # 只留结构，文案/配置全部从配置层读
├── wengu.data.js               # 配置引用、常量、旧数据规范化、本地存档
├── wengu.sync.js               # 直连 Supabase：同步、登录闸门、离线、上传下载
├── wengu.ui.js                 # 格式化工具、记录写入、按钮网格、学习卡
├── wengu.weather.js            # 天气卡、穿衣建议、地点切换
├── wengu.tabs.js               # tab 切换与数据管理页
├── wengu.kp.js                 # 学习进度：知识点、复习节奏、掌握度、抽背
├── wengu.study.js              # 按轮分段计时、当前状态卡、今日汇总
├── wengu.record.js             # 记录编辑弹窗、活动点击
├── wengu.calendar.js           # 上学日推算、日历热力格、单日回看
├── wengu.track.js              # 跨天收尾、开始/结束、tick、预计时长
├── wengu.sound.js              # 提示条、合成铃声、念给孩子听
├── wengu.form.js               # 学习命名、语音识别、项目库、拍照 OCR
├── wengu.today.js              # 在校内容、考试、卷子、家长密码、视图
├── wengu.homework.js           # 扣分表、今日作业、历史作业、回顾作业
├── wengu.school.js             # 上课 / 自习 / 午休 / 课后辅导
├── wengu.report.js             # 学习日报：统计、时间轴、圆环、出图
├── wengu.app.js                # 浮窗与启动，最后调用 init()
├── wengu.cloud.js              # 云端数据层：行映射、Auth、REST、断网队列、分页拉取
├── wengu.css                   # 全部样式
├── wengu.config.js             # 生成的加密配置（勿手改）
├── wengu.knowledge.js          # 生成的知识点库（勿手改）
├── 404.html                    # 自定义 404，文案同样来自配置层
├── sw.js                       # 离线外壳
├── manifest.webmanifest        # 装到主屏后按独立窗口打开
├── icon-*.png favicon-32.png   # 主屏图标 / favicon
├── .nojekyll                   # 关掉 GitHub Pages 的 Jekyll
├── tools/
│   ├── config.plain.js         # 配置明文源（gitignore，不进仓库）
│   ├── knowledge.plain.js      # 知识点明文源（gitignore）
│   ├── encode-config.js        # 生成上面两个加密文件 + 刷新所有 ?v=
│   ├── split-app.js            # 把 wengu.app.js 按业务域拆成上面那 17 个文件
│   ├── smoke-test.js           # 冒烟：配置同步、语法、文案 key
│   └── check-deploy.js         # 部署前自检（含 sw.js 清单核对）
├── tests/
│   ├── helpers/page.js         # 把真页面装进 jsdom 的工具
│   └── unit/*.test.js          # 12 个文件、67 个用例
├── docs/学习进度.md
└── .github/workflows/          # deploy.yml（推 main / init-tabs 发布）+ ci.yml（PR 检查）
```

那 17 个文件都是**普通 `<script>`、共享同一个全局作用域**（不是 ES module），所以顶层函数跨文件照常调用，零构建不变。代价是**加载顺序不能调**：后面文件的顶层代码依赖前面文件已经执行完，`index.html` 末尾的顺序就是执行顺序。
├── docs/学习进度.md
└── .github/workflows/          # deploy.yml（推 main / init-tabs 发布）+ ci.yml（PR 检查）
```

根目录那几个 `_preview-*.html` 是早期的版式预览稿，已在 `.gitignore` 里，不属于站点产物，可以随时删。

## 配置与文案：只有一个来源

页面里**不允许出现写死的文案、时长、颜色、版式数字**，全部集中在 `tools/config.plain.js`（知识点在 `tools/knowledge.plain.js`）。

`index.html` 只留结构，静态文案用 `data-s` 标出，脚本启动时统一填：

```html
<span class="summary-label" data-s="text.summaryLabel"></span>
<input id="nameInput" data-s-attr="placeholder" data-s="text.placeholder">
```

### 改完必须跑 encode-config

```powershell
node tools/encode-config.js          # 重新生成两个加密文件
node tools/encode-config.js --dump   # 需要时把密文解回明文查看
```

它干两件事：

1. 明文 → **JSON → 伪随机流异或（FNV-1a 播种的 xorshift32）→ Base64**，头部带 `WG1|` 校验标记，解不开直接抛错。
2. 把 `index.html` 里的 `?v=` 换成新版本号。

**第 2 步很重要**：带 `?v=` 的资源给的是长缓存（GitHub Pages 的 CDN 也一样），漏跑这一步，浏览器和 iPad 会一直吃旧文件，页面看起来「改了没生效」。

### 「加密」的边界

它挡的是「右键查看源码就能读到全部文案」「在仓库里搜到 key」这类顺手操作，属于**混淆级**保护。前端代码在用户浏览器里一定会被读到——Supabase 的 publishable key 本来就设计成可公开（真正的边界是 RLS），但别的第三方 key（比如大模型 API）不能放前端。

## 日常工作流

```powershell
node --check wengu.app.js          # 语法；拆开后每个文件都要过一遍：
                                   # Get-ChildItem wengu.*.js | % { node --check $_.Name }
node tools/encode-config.js        # 重生成配置 + 刷 ?v=（漏了会吃旧缓存）
node tools/smoke-test.js           # 配置同步、文案 key、外链脚本
node tools/check-deploy.js         # 部署前自检
npm test                           # 52 个用例
```

## 测试

```powershell
npm test              # 全部
npm run test:unit     # 只跑 tests/unit
```

做法是 `tests/helpers/page.js` 用 jsdom 把**真页面**装起来（`index.html` + 二十个脚本，顺序和浏览器一致），脚本里都是顶层函数声明，所以 `window.fmtClock` 这类能直接调；交互类用例走真实 DOM 点击，不直接改内部变量。注入的 `fetch` 一律 reject——用例不许碰真网络。

拆成多文件后，加载器把二十个脚本**拼成一段再 eval**：浏览器里多个 `<script>` 共享同一个全局词法环境（顶层 `const` 互相可见），而连续 eval 是各算各的，拆着 eval 会报 `CFG is not defined`。

| 文件 | 覆盖什么 |
| --- | --- |
| `cloud-rows.test.js`（7） | state ↔ 数据行的双向映射 |
| `cloud-sync.test.js`（14） | 登录、增量推送、软删除、分页拉取、断网队列、401 换票 |
| `cloud-diff.test.js`（6） | 指纹与 diff |
| `cloud-gate.test.js`（3） | 登录闸门：配置未填时放行、填了就要求登录 |
| `format.test.js` | 时长、字节、日期格式化 |
| `status-card.test.js` | 本轮段行：只取本轮、短歇占行、段号、剩余/超时标签 |
| `homework-history.test.js`（4） | 历史作业过滤、渲染、空态、搬进今天（含周末规则） |
| `homework-fromday.test.js` | `fromDay` 过白名单、标题后的原日期括号 |
| `homework-review.test.js` | 默认作业「回顾」：只在上学日自动加一条 |
| `review-schoolday.test.js`（3） | 上学日判据：周六、寒假不加，周五加 |
| `cloud-mirror.test.js`（3） | 有网以云端为准：补行、跟删、空表不清本地 |
| `cloud-status.test.js`（6） | 当前状态、学习日历跟着同步，两端看到同一件事 |
| `cloud-pin.test.js`（4） | 家长密码跟着同步：推、拉、云端没有时不清本地、没变不重写 |

两个老坑：

- `normalizeHomework()` 是**严格白名单**，作业对象上新增任何业务字段都得在白名单里加一项，否则刷新/换设备后会被静默丢掉（`fromDay` 就栽过一次）。
- 历史作业用例里造日期要**跳过周末**：周五的作业在周六周日都算「今天」，直接 `now - 1 天` 会撞上这个规则。

### 哪些东西走 app_state

行表之外的「全家共用一份」设置都塞在 `app_state.data` 这一行 jsonb 里，各自算指纹、各自提交（`putAppState` 是读-合并-写，互不覆盖）：

| 键 | 内容 | 为什么同步 |
| --- | --- | --- |
| `status` | 正在学什么 / 休息 / 暂停 | 一端开始学，另一端刷新后看到的是同一件事 |
| `calendar` | 入学年份、学期起止、放假、补课 | 不同步的话两边的「今天该做哪些」会算得不一样 |
| `pin` | 家长密码的 hash + 盐（**不是明文**） | 一台设过，换台设备点「家长」也得输 |

`pin` 只解决「不用每台重设」：4 位数字只有一万种，hash 又是 1500 轮 FNV、不是密码学哈希，拿到这行的人几秒就能穷举。它挡的是孩子随手点，不是攻击者。

## 部署到 GitHub Pages

仓库 `github.com/super77/WenGu-App`。

1. 仓库 → Settings → Pages → Source 选 **GitHub Actions**（漏这步会报 `Pages is not enabled`）
2. `git push` 到 `main` 或 `init-tabs` → Actions 里 `Deploy to GitHub Pages` 跑两段：校验打包 → 发布
3. 地址形如 `https://<用户名>.github.io/WenGu-App/`

打包只把 `index.html`、`404.html`、`wengu.config.js`、`wengu.knowledge.js`、`wengu.css`、那 17 个业务脚本、`wengu.cloud.js`、`sw.js`、`manifest.webmanifest`、图标和 `.nojekyll` 复制进 `dist/`，`tools/`、`tests/` 和 README 都不进站点。`check-deploy.js` 会核对「页面引用的文件都在 cp 白名单里」和「`sw.js` 清单带上了所有 `?v=` 资源」，漏一个就直接失败，不会上线成白屏。

> Pages 是纯静态的，没有后端——正因为如此才把数据库放在 Supabase，登录和同步都不需要自己的服务器。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 改了代码但页面没变 | 先确认跑过 `node tools/encode-config.js`（换 `?v=`）；再硬刷新一次 |
| 页面白屏 | 多半是 `wengu.config.js` / `wengu.cloud.js` 缺了或坏了。看控制台，跑 `node tools/check-deploy.js` |
| 界面出现 `undefined` | `T.xxx` 引用了配置里不存在的文案，跑 `node tools/smoke-test.js` 会指出来 |
| 一直停在登录框 | 邮箱密码错，或 Supabase 那边没建这个用户；`cloud.url` / `cloud.key` 填错也会一直失败 |
| 登录成功但一条都存不上 | `family_member` 里没有这个 uid：执行 `WenGu-Ddl` README 里的绑定 SQL |
| 删掉的记录又回来 | 数据库没跑 `0002_sync` 迁移（缺 `deleted_at` 列，软删除会 400） |
| 天气不显示 | 外网不通，或浏览器没给定位权限；天气挂了不影响记学习 |

## 命名约定

- 中文名：**温故**
- 英文标识：**WenGu**（驼峰，便于断词）
- 仓库名 / 域名 / 包名：一律小写 `wengu`
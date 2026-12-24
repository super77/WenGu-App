# 温故 WenGu

三年级女儿的学业记录 Web App：点一个项目就开始计时，学完记一笔；作业、「在校」和「居家学习」两条线分开记，进度和日历自动汇总。

页面本身**零构建、零运行时依赖**——就是 `index.html` + 一个 CSS + 三个 JS。数据默认存浏览器 localStorage；想要多设备共用同一份，就连本机的局域网数据仓（并排的 `WebGu-API`）。

## 七个页面

| tab | 干什么 |
| --- | --- |
| **居家学习**（首页） | 状态卡（这一轮学到哪了）+ 学习区（点项目计时、设预计时长、看历史作业、分次记录）+ 活动网格（休息/上厕所/眼保健操等） |
| **在校** | 今天的作业清单，可切「只看今天 / 看历史作业」 |
| **记录** | 所有计时记录，可改可删、导出日报图 |
| **日历** | 按天看学了什么，点某天进详情 |
| **进度** | 知识点掌握度（81 条知识点 + 16 个母题） |
| **天气** | 当前天气与两天预报（Open-Meteo，不需要 key） |
| **管理** | 环境切换（UAT/PROD）、导入导出备份、改密码、数据体检 |

## 跑起来

### 方式一：只看页面（单机，数据在本机浏览器里）

随便一个静态服务器：

```powershell
python -m http.server 8765 --bind 0.0.0.0
```

打开 `http://127.0.0.1:8765/`。数据只落在当前浏览器，换设备、清缓存就各自独立（挪数据用「管理 → 导出/导入备份」）。

### 方式二：连后台，多设备共用一份（日常就用这个）

后台默认在 `8766`，静态页由后台直接发，所以只要开后台：

```powershell
# 后台那边启动（详见 WebGu-API\README.md）
G:\workspace\WebGu-API\start-hub-py.bat
```

| 谁 | 地址 |
| --- | --- |
| 这台电脑 | `http://127.0.0.1:8766/index.html` |
| 同 WiFi 的 iPad / 手机 | `http://<本机局域网IP>:8766/index.html` |

第一次打开要输密码（在 `WebGu-API\data\pin.txt`），输一次之后 30 天内免输。往后每次改动会自动往后台推，别的设备刷新就能看到。

> 后台开了 https 之后（见下面「方式三」），**这台电脑**的地址变成 `http://127.0.0.1:8768/index.html`，
> 局域网是 `https://<IP>:8766`。8768 是后台额外挂的本机 http 口，为的是不必先把根证书装进 Windows。

### 方式三：后台没开机也能用（离线）

前台本身也由后台发页，所以后台一停，连 HTML 都拿不到。为此加了 `sw.js`：

- 打开过一次之后，外壳（HTML / CSS / JS / 图标）存在本地，**后台停着也能打开、能记录**
- `/api/*` 一律不缓存；页面导航 network-first（3 秒回落缓存）；带 `?v=` 的资源 cache-first
- 记录先进 localStorage，后台回来自动用 `hubSync()` 合并补推

**限制**：浏览器只允许在 `https` / `localhost` / `127.0.0.1` 上注册 Service Worker。

| 从哪打开 | 能否离线 |
| --- | --- |
| `http://127.0.0.1:8766`（本机） | ✅ 127.0.0.1 算安全上下文 |
| `http://<局域网IP>:8766`（iPad） | ❌ 注册被拒，主机一停就打不开 |
| `https://<局域网IP>:8766`（iPad） | ✅ 需要先装一次根证书，见 `WebGu-API\README.md` 的「HTTPS 与离线打开」 |

所以 iPad 要吃离线能力，得让后台发 https。装过证书之后从主屏图标进，别每次开新标签页。

## 目录结构

```
WenGu-App/
├── index.html                  # 只留结构，文案/配置全部从配置层读
├── wengu.app.js                # 全部业务逻辑（约 9700 行，没有框架、没有构建）
├── wengu.css                   # 全部样式
├── wengu.config.js             # 生成的加密配置（勿手改）
├── wengu.knowledge.js          # 生成的知识点库（勿手改）
├── 404.html                    # 自定义 404，文案同样来自配置层
├── sw.js                       # 离线外壳：缓存 HTML/CSS/JS，/api/* 不缓存
├── manifest.webmanifest        # 装到主屏后按独立窗口打开
├── icon-*.png favicon-32.png   # 主屏图标 / favicon
├── .nojekyll                   # 关掉 GitHub Pages 的 Jekyll
├── tools/
│   ├── config.plain.js         # 配置明文源（gitignore，不进仓库）
│   ├── knowledge.plain.js      # 知识点明文源（gitignore）
│   ├── encode-config.js        # 生成上面两个加密文件 + 刷新所有 ?v=
│   ├── smoke-test.js           # 冒烟：配置同步、语法、文案 key
│   ├── check-deploy.js         # 部署前自检
│   └── split-assets.js         # 早期把 index.html 拆成外链资源用的
├── tests/
│   ├── helpers/page.js         # 把真页面装进 jsdom 的工具
│   └── unit/*.test.js          # 5 个文件、22 个用例
├── docs/学习进度.md
└── .github/workflows/          # deploy.yml（推 main 自动发布）+ ci.yml（PR 检查）
```

根目录那几个 `_preview-*.html` 是早期的版式预览稿，`_preview-*.html` 已在 `.gitignore` 里，不属于站点产物，可以随时删。

仓库里的 `data/` 是早期版本留下的磁盘数据，**已经没有任何代码往里写**，`.gitignore` 里也排除着，别当数据源看。

## 数据在哪

| 场景 | 位置 |
| --- | --- |
| 没连后台 | 浏览器 `localStorage` 的 `wengu_activity_v1` |
| 连了后台 | 本地 localStorage 是缓存，真实数据推给后台存 SQLite（`WebGu-API\data\wengu.db`） |
| 登录令牌 | localStorage 的 `wengu_token_v1`（30 天有效） |
| 当前连的库 | localStorage 的 `wengu_env_v1`（`test` / `prod`） |

后台不可达时页面照常能跑，改动先攒在本地，等后台起来再同步——不会因为后台没开就打不开。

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
2. 把 `index.html` 等 6 处的 `?v=` 换成新版本号。

**第 2 步现在特别重要**：后台对带 `?v=` 的资源给了 `immutable` 长缓存（详见下面「加载性能」），漏跑这一步，iPad 会一直吃旧文件，页面看起来「改了没生效」。

### 「加密」的边界

它挡的是「右键查看源码就能读到全部文案」「在仓库里搜到 key」这类顺手操作，属于**混淆级**保护。前端代码在用户浏览器里一定会被读到——真要藏密钥只能放后端，纯静态托管做不到。

## 日常工作流

改完东西按这个顺序跑，缺一步都可能带着问题跑起来：

```powershell
node --check wengu.app.js          # 语法
node tools/encode-config.js        # 重生成配置 + 刷 ?v=（漏了会吃旧缓存）
node tools/smoke-test.js           # 配置同步、文案 key、外链脚本
node tools/check-deploy.js         # 部署前自检
npm test                           # 22 个单元测试
```

`smoke-test.js` 专抓「改完肉眼看不出、上线才发现」的问题：明文改了忘跑 `encode-config`、内联脚本语法坏掉、`data-s` 或 `T.xxx` 引用了配置里不存在的文案（会显示成 `undefined`）。

## 单元测试

```powershell
npm test              # 全部
npm run test:unit     # 只跑 tests/unit
```

做法是 `tests/helpers/page.js` 用 jsdom 把**真页面**装起来（`index.html` + 三个脚本，顺序和浏览器一致），脚本里都是顶层函数声明，所以 `window.fmtClock` 这类能直接调；交互类用例走真实 DOM 点击，不直接改内部变量。

| 文件 | 覆盖什么 |
| --- | --- |
| `format.test.js`（7） | 时长、字节、日期格式化 |
| `status-card.test.js`（5） | 本轮段行：只取本轮、短歇占行、段号、剩余/超时标签 |
| `homework-history.test.js`（4） | 历史作业过滤、渲染、空态、搬进今天 |
| `homework-fromday.test.js`（2） | `fromDay` 过白名单、标题后的原日期括号 |
| `homework-review.test.js`（4） | 每天一条默认作业「回顾」 |

一个老坑：`normalizeHomework()` 是**严格白名单**，作业对象上新增任何业务字段都得在白名单里加一项，否则刷新/换设备后会被静默丢掉（`fromDay` 就栽过一次）。

## 加载性能

后台给静态资源做了三件事（实现在 `WebGu-API\wengu-hub.py`）：

- **gzip**：文本类资源压后发，首页那 591KB 实测降到约 202KB
- **版本化长缓存**：带 `?v=` 的资源给 `immutable`，第二次打开这些文件一个字节都不重下
- **ETag / 304**：`index.html` 不带版本号且每次要问，但没改动时只回 304

所以：**改了代码忘了跑 `encode-config`，长缓存会让你以为改动没生效。**

## 部署到 GitHub Pages（可选）

局域网用不着这步；想让家里以外也能打开时才需要。仓库地址 `github.com/super77/WenGu-App`。

1. 仓库 → Settings → Pages → Source 选 **GitHub Actions**（漏这步会报 `Pages is not enabled`）
2. `git push` 到 `main` → Actions 里 `Deploy to GitHub Pages` 跑两段：校验打包（约 20 秒）→ 发布（约 30 秒）
3. 地址形如 `https://<用户名>.github.io/WenGu-App/`

打包只把 `index.html`、`404.html`、`wengu.config.js`、`wengu.knowledge.js`、`wengu.css`、`wengu.app.js`、图标和 `.nojekyll` 复制进 `dist/`，`tools/`、`tests/` 和 README 都不进站点。打包前会校验 `wengu.config.js` 里有 `window.WG`、`wengu.knowledge.js` 里有 `window.WGK`，配置漏传直接报错而不是白屏。

> Pages 是纯静态的，没有后端。想登录同步得连回本机后台，而那需要公网可达——不做。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 改了代码但页面没变 | 先确认跑过 `node tools/encode-config.js`（换 `?v=`）；再确认不是长缓存，硬刷新一次 |
| 页面白屏 | 多半是 `wengu.config.js` 缺了或坏了。`node tools/encode-config.js` 重生成，看控制台报的「配置解码失败」 |
| 界面出现 `undefined` | `T.xxx` 引用了配置里不存在的文案，跑 `node tools/smoke-test.js` 会指出来 |
| iPad 打不开 | 后台没开、防火墙没放行 8766、或不是同一个 WiFi。见 `WebGu-API\README.md` |
| 一直要输密码 | 令牌 30 天到期，或后台改过密码（改密码会清空所有令牌） |
| 天气不显示 | 外网不通，或浏览器没给定位权限；天气挂了不影响记学习 |

## 命名约定

- 中文名：**温故**
- 英文标识：**WenGu**（驼峰，便于断词）
- 仓库名 / 域名 / 包名：一律小写 `wengu`
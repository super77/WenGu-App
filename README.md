# 温故 WenGu

记录学习与生活习惯：点一个按钮就开始计时，学习按 20 分钟专注 + 5 分钟休息循环，结束后可以把当天记录生成一张日报图片发微信。

## 在本机跑

随便找个静态服务器都行（页面是纯静态的，没有接口）：

```powershell
python -m http.server 8765 --bind 0.0.0.0   # 装了 Python
npx serve -l 8765                            # 装了 Node
```

打开 `http://127.0.0.1:8765/` 给自己用，`http://<局域网IP>:8765/` 给同一个 WiFi 下的手机、平板用。

- **数据只存在浏览器 localStorage 里**，换设备、清缓存都会各自独立，互不相通（要挪数据用「记录」页的导出 / 导入备份）。
- 曾经用 `tools/serve.js` 把数据写到磁盘 `data/wengu-state.json`，这套已撤销：前端不再发任何请求，磁盘上的旧文件也不再更新。

## 目录结构

```
WenGu-App/
├── index.html                          # 首页：只留结构，文案/配置从配置层读取
├── wengu.config.js                     # 唯一的配置来源（加密后的静态值）
├── 404.html                            # 自定义 404 页，文案同样来自配置层
├── .nojekyll                           # 空文件，关闭 Jekyll 处理
├── tools/
│   ├── config.plain.js                 # 配置明文源（已 gitignore，不进仓库、不上线）
│   └── encode-config.js                # 生成 / 还原 wengu.config.js
├── .github/workflows/deploy.yml        # 推送 main 自动部署（校验 → 打包 dist → 发布）
├── .gitignore
└── README.md
```

## 后端已独立：`G:\workspace\WebGu-API`

数据仓（Python/Node 服务、SQLite 数据库、登录鉴权、开机自启脚本）**不在本仓库**了，搬到了并排的 `G:\workspace\WebGu-API`：

- 启动：双击 `WebGu-API\start-hub-py.bat`，或跑 `WebGu-API\autostart-hub.ps1 -Backend python` 注册开机自启
- 数据：`WebGu-API\data\wengu.db`（SQLite 主存储）+ `wengu-state.json` 快照 + `backups\` + `pin.txt`
- 静态页仍从本目录发：后端默认读 `..\WenGu-App`，可用环境变量 `WENGU_APP_DIR` 指定别的目录
- 本仓库只留构建与校验工具（`encode-config.js` / `smoke-test.js` / `split-assets.js` / `check-deploy.js`）和单元测试

## 配置与文案：单一来源 + 加密

页面里**不允许出现写死的文案、时长、颜色、版式数字**，这些全部集中在 `tools/config.plain.js`：

- `brand` / `locale`：品牌名、日期格式、星期表
- `storage`：localStorage / sessionStorage 的 key
- `timing` / `sound`：20+5 番茄、提示条时长、提示音、震动
- `activities` / `extra` / `palette`：按钮表、只写进记录的「课间休息」、配色
- `text`：所有界面文案，`{cycle}` `{min}` 这类占位符运行时替换
- `chips` / `ocr`：快捷标签、拍照识别的引擎与阈值
- `report`：日报画布的宽高、字号、行高、透明度、渐变

改完执行：

```powershell
node tools/encode-config.js          # 重新生成加密后的 wengu.config.js
node tools/encode-config.js --dump   # 需要时把密文解回明文查看
node tools/smoke-test.js             # 冒烟：配置是否同步、语法、文案 key 有没有漏
```

`smoke-test.js` 专抓「改完肉眼看不出、上线才发现」的问题：明文改了忘跑 `encode-config`、内联脚本语法坏掉、`data-s` 或 `T.xxx` 引用了配置里不存在的文案（会显示成 `undefined`）。

`index.html` 只保留结构，静态文案用 `data-s="text.xxx"` 标出，脚本启动时统一填：

```html
<span class="summary-label" data-s="text.summaryLabel"></span>
<input id="nameInput" data-s-attr="placeholder" data-s="text.placeholder">
```

### 关于「加密」的边界

实现是 **JSON → 伪随机流异或（FNV-1a 播种的 xorshift32）→ Base64**，明文头部带 `WG1|` 校验标记，解码不对直接抛错。

它挡的是「右键查看源码就能读到全部文案」「在仓库里搜到 key」这类顺手操作，属于**混淆级**保护。前端代码在用户浏览器里一定会被读到——真要藏 API Key，只能放后端，任何纯静态托管都做不到。


## 首次部署

### 1. 安装 Git

去 https://git-scm.com/install/windows 下载 Windows 版，一路默认安装即可。装完**重开终端**，验证：

```powershell
git --version
```

### 2. 建仓库并推送

在 GitHub 新建一个 **Public** 仓库（本项目已建好：`WenGu-App`，不要勾选自动生成 README），然后在本目录执行：

```powershell
cd G:\workspace\WenGu-App
git init
git add .
git commit -m "init: WenGu"
git branch -M main
git remote add origin https://github.com/<你的用户名>/WenGu-App.git
git push -u origin main
```

> `.github` 是隐藏目录，用网页拖拽上传容易漏掉，务必用命令行推送，否则工作流不会触发。

### 不装 Git 时的网页端更新

改完本地文件后，逐个替换仓库里的同名文件（`Add file → Upload files` 或文件页铅笔图标 → 全选粘贴 → Commit）：

1. `index.html`
2. `wengu.config.js`（**新增文件，漏掉会白屏**）
3. `404.html`
4. `.github/workflows/deploy.yml`（改了打包规则时才需要）


### 3. 打开 Pages 开关（只需一次）

仓库 → **Settings** → 左侧 **Pages** → `Build and deployment` → `Source` 选择 **GitHub Actions**。

漏掉这一步，工作流会跑完但站点发布不出来，报错信息是 `Pages is not enabled`。

### 4. 等待部署完成

仓库 → **Actions** → 工作流 `Deploy to GitHub Pages` 会依次跑两个阶段：

| 阶段 | 做什么 | 耗时 |
| --- | --- | --- |
| 校验与打包 | 检查 `index.html` 是否存在，打包站点产物 | 约 20 秒 |
| 发布到 GitHub Pages | 上传到 Pages 并生效 | 约 30 秒 |

跑完后点进这次运行，页面底部 Summary 里会直接显示访问地址：

```
https://<你的用户名>.github.io/wengu/
```

### 5. 后续更新

改完 `index.html` 直接 `git push`，自动重新部署，无需任何手动操作。

## 工作流做了什么

```yaml
on: push [main]        # 推 main 触发，也可在 Actions 页手动运行
permissions:           # 最小权限，不需要配置任何 Secret
  contents: read       # 读代码
  pages: write         # 写 Pages
  id-token: write      # 换 OIDC 部署凭证
concurrency:           # 同时只跑一个部署，新的排队不打断旧的
```

- 使用官方的 `configure-pages` / `upload-pages-artifact` / `deploy-pages` 三件套
- 打包阶段只把 `index.html`、`404.html`、`wengu.config.js`、`.nojekyll` 复制进 `dist/` 再上传，`tools/` 和 README 不会进站点
- 打包前会校验 `wengu.config.js` 存在且含 `window.WG`，配置漏传会直接报错而不是白屏
- 加了 `timeout-minutes: 10`，卡住不会一直挂着占额度

## 常见问题

| 现象 | 处理 |
| --- | --- |
| `Pages is not enabled` | 第 3 步没做，去 Settings → Pages 选 GitHub Actions |
| `Missing index.html` | 根目录的 `index.html` 没推上去，检查 `git status` 与 `.gitignore` |
| 访问 404 | 等 1~2 分钟；确认仓库是 Public，且访问路径里的仓库名拼写一致 |
| 内容没更新 | 强制刷新 `Ctrl + F5`，或在链接后加 `?v=2` 绕过缓存 |
| 页面样式错乱、图片裂 | 静态资源用了 `/xxx.png` 这种根路径；项目站点应写成 `./assets/xxx.png` |
| 国内访问慢或空白 | `github.io` 在国内链路不稳定，属网络问题，非配置错误 |

## 两种部署模式，只选一种

本项目用的是 **Actions 模式**。另一种是 **分支模式**（Settings → Pages → Source 选 `Deploy from a branch`，指到 `main` / `root`），两下点完就走，但需要把 `.github` 目录删掉，否则两套机制混用会让 Actions 报错。

## 说明

- 免费额度：站点 1 GB、单文件 100 MB、月流量 100 GB、每小时 10 次构建，个人项目远够用
- Pages 站点是**纯静态**的，没有后端；需要存数据要靠浏览器 localStorage 或外部 API

## 命名约定

- 中文名：**温故**
- 英文标识：**WenGu**（驼峰，便于视觉断词）
- 仓库名 / 域名 / 包名：一律小写 `wengu`

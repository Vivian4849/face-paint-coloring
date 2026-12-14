# 脸谱数字涂色 · Face Painting by Numbers

手机端使用的静态涂色 Web 应用：上方选颜色，下方在脸谱的数字区域里用手指涂抹。纯前端、无后端，通过 GitHub Pages 发布。界面文案全部中英双语。

## 一页速查

| 项目 | 值 |
| --- | --- |
| **唯一版本位置** | `F:\0课件-HD\素材资源\脸谱白描\脸谱涂色系统` |
| **线上地址（手机/电脑都能开）** | https://vivian4849.github.io/face-paint-coloring/ |
| **GitHub 仓库** | https://github.com/Vivian4849/face-paint-coloring |
| **单文件离线版** | 项目根目录 `脸谱涂色_演示版.html`（451 KB，双击即用） |
| **发布更新** | 双击项目根目录的 `发布到网页.bat` |
| **颜色顺序** | 黑 → 蓝 → 黄 → 绿 → 红（改 `public/config.json` 数组顺序即可） |
| **界面语言** | 中文 + English 双语（色块本身不带任何文字） |

> 以后所有改动都在 F 盘这个文件夹里做。C 盘原来那份已标记为废弃，不要再用。

## 它是怎么工作的（先看这个）

一张脸谱有两张图叠在一起：

- **线稿层（lineArt）**：透明背景的黑色线稿，带数字，永远盖在最上面。
- **涂色层**：你用手指涂的颜色，夹在白底和线稿之间。

还有第三张隐藏的图 **mask**：它不显示给用户，只用来告诉程序「这个像素属于哪个数字区域」。程序读取手指落点的 mask 像素，只在**同一个区域编号**内落笔，所以涂色不会越过边界、不会涂到相邻区域。

**颜色与数字不建立任何映射。** 颜色块上没有编号，程序也不检查「红色是否该涂 1」。哪个数字涂哪种颜色，由现场另一位学习者口头说出。区域数字只用于现场识别，始终可见。

## 目录结构

```
脸谱涂色系统/
├── public/
│   ├── config.json                 # 管理员维护：颜色、脸谱清单、阈值、笔刷
│   └── assets/patterns/
│       ├── p1-line.png             # 示例：透明线稿（含数字）
│       └── p1-mask.png             # 示例：区域索引 mask
├── src/
│   ├── App.tsx                     # 界面与交互
│   ├── paint.ts                    # mask 解析、区域裁剪、覆盖率统计
│   ├── storage.ts                  # IndexedDB 进度 / localStorage 姓名
│   ├── types.ts
│   └── styles.css
├── scripts/
│   ├── publish.py                  # 一键发布到 GitHub（走 REST API）
│   ├── make-standalone-demo.py     # 生成单文件离线演示版
│   ├── generate-mask.mjs           # 从线稿二值化生成「候选」mask（fallback）
│   └── build-demo-mask.py          # 从彩色参考图生成精确 mask（示例素材的做法）
├── .github/workflows/deploy.yml    # GitHub Actions 自动构建（需 workflow 权限，暂未上传）
├── 发布到网页.bat                  # 双击=构建并发布，最省事
├── 脸谱涂色_演示版.html            # 单文件离线版，可直接发微信/拷到手机
└── 验收测试清单.md
```

## 本地运行

需要 Node.js 20+。

```bash
npm install
npm run dev        # 本地开发，浏览器打开提示的地址
npm run build      # 构建到 dist/
npm run preview    # 本地预览构建产物
```

## 管理员手册

所有内容改动都在 `public/` 下，推送到 `main` 分支后由 GitHub Actions 自动重新构建部署。

### 1. 增删颜色

编辑 `public/config.json` 的 `colors` 数组：

```json
"colors": [
  { "id": "c4", "name": "黑", "nameEn": "Black",  "hex": "#081730" },
  { "id": "c3", "name": "蓝", "nameEn": "Blue",   "hex": "#0362b9" },
  { "id": "c2", "name": "黄", "nameEn": "Yellow", "hex": "#f2c90f" },
  { "id": "c5", "name": "绿", "nameEn": "Green",  "hex": "#09a449" },
  { "id": "c1", "name": "红", "nameEn": "Red",    "hex": "#da2f25" }
]
```

- `id`：唯一标识，改颜色时保持不变即可。
- `name`：中文名，仅用于无障碍朗读和内部说明，**不会显示在色块上**。
- `nameEn`：英文名，同上，只给读屏软件用（可选）。
- `hex`：标准十六进制颜色。
- 数组顺序就是色块顺序，默认选中第一个。**现在前端顺序是「黑 → 蓝 → 黄 → 绿 → 红」**，想换回来只需调整数组项的位置，前端代码不用改。
- 增减数组项即可增删色块。

> 色块上刻意不显示数字/编号，这是设计要求，不是 bug。

### 2. 增删脸谱

编辑 `public/config.json` 的 `patterns` 数组：

```json
"patterns": [
  {
    "id": "p2",
    "title": "脸谱2",
    "titleEn": "Pattern 2",
    "lineArt": "assets/patterns/p2-line.png",
    "mask": "assets/patterns/p2-mask.png",
    "overlay": "assets/patterns/p2-numbers.png"
  }
]
```

- `id`：唯一且稳定。**进度按 id 存储**，改 id 会导致已有进度丢失。
- `title`：页面顶部显示的中文标题。
- `titleEn`：英文标题，与 `title` 一起双语显示；不填时英文行沿用 `title`。
- `lineArt`：透明背景线稿，必填。
- `mask`：区域索引图，必填；缺失时页面会明确报错，不会静默失败。
- `overlay`：可选。单独的数字图层，置顶显示。不提供时数字就在 lineArt 里。
- **数组顺序就是上一张/下一张的切换顺序。**

把新图片放到 `public/assets/patterns/`，推送即可。

> **体积提醒（直接影响学生打开速度）**：加新脸谱时，先把线稿压一遍：
> ```bash
> python scripts/compress-lineart.py public/assets/patterns/p2-line.png
> ```
> 这个脚本把线稿转成「纯黑 + 透明度」的双通道 PNG，示例图从 1.65 MB 降到 296 KB，
> 白底合成后平均色差 0.05/255（肉眼无差），文件里会先备份成 `*-orig.png`。

### 3. 双语显示

页面上的所有文字——标题、统计、按钮、弹窗、提示——都是**中文 + English 两行**。改动时注意：

- 配置里的 `name` / `title` 配 `nameEn` / `titleEn`，色块和标题就会跟着双语走。
- 界面文案写在 `src/i18n.tsx` 和 `src/App.tsx` 里，格式是 `<Bi zh="中文" en="English" />`。
- 色块本身**只显示颜色**，不显示中英文，也不显示编号。

### 3. 素材规范

| 图层 | 要求 |
| --- | --- |
| lineArt | 透明背景 PNG，黑色线稿，可含数字。必须和 mask **同尺寸、同构图**。 |
| mask | 同尺寸 PNG。每个数字区域填一种**唯一纯色**；背景、线条、眼白等不可涂处设为**透明**。必须关闭抗锯齿，不能用 JPEG。 |
| overlay | 可选，透明背景，只放数字。提供则置顶；不提供则用 lineArt 置顶。 |

**为什么 lineArt 必须透明？** 如果是白底不透明图，涂色层会被白底完全盖住，看起来怎么涂都没反应。本项目示例已把白描图转成透明背景；你自己制作时也要先做这一步（把白色像素的 alpha 设为 0，黑色线条保留）。

**为什么 mask 不能有抗锯齿？** 前端按像素 RGB 值划分区域。抗锯齿会产生大量过渡色，同一个数字区域会被误判成多个区域，裁剪和覆盖率都会出错。请用「硬边/无抗锯齿」的绘图模式导出。

**颜色可以随便选吗？** 可以。程序只按「不透明且非纯黑的颜色」收集区域，相同 RGB 视为同一区域。建议用差异明显的纯色，例如 RGB(255,0,0)、(0,255,0)、(0,0,255)。纯黑和透明被视为不可涂。

### 4. mask 制作规范（重要）

有三种做法，按可靠程度排序：

**A. 有彩色完成图时（推荐）**
彩色完成图里每种色块恰好对应一个数字区域，按颜色分类生成 mask 最准确。本项目示例 `p1-mask.png` 就是用这套方法做的：

```bash
pip install opencv-python-headless numpy pillow
python scripts/build-demo-mask.py 彩色图.png 白描图.png 输出mask.png [预览图.png]
```

脚本会做颜色分类、数字笔画回填、肉色/眼白排除，并打印各区域像素数供核对。生成后**务必打开预览图人工检查**边界。

**B. 只有线稿时（fallback）**
用封闭区域连通域识别生成候选 mask：

```bash
node scripts/generate-mask.mjs public/assets/patterns/p2-line.png public/assets/patterns/p2-mask.png
```

可调参数：`--threshold=160`（二值化阈值）、`--min-area=200`（忽略小噪点）。

> ⚠️ 这是**候选**方案。线条有缺口、数字笔画、装饰性细线都会导致识别错误。**复杂脸谱必须人工修正 mask，自动识别结果不能作为正式验收依据。**

**C. 人工绘制（最可靠）**
在图像软件里新建透明画布，用硬边画笔给每个数字区域填一种唯一纯色，保存 PNG。关闭抗锯齿，不要压缩成 JPEG。

**生成后自检清单：**
1. mask 与 lineArt 尺寸完全一致。
2. 每个数字区域内部颜色单一、无渐变。
3. 相邻区域颜色不同。
4. 线条、背景、眼睛等不可涂处透明。
5. 打开文件放大看边界，确认色块能贴到黑线、没有溢出到邻区。

### 5. 推送后多久能看到更新

推送到 `main` 后：

1. 打开仓库的 **Actions** 页，确认 Deploy to GitHub Pages 工作流跑完（绿色对勾）。
2. GitHub Pages 有 CDN 缓存，通常 **1–2 分钟**后刷新页面才能看到新的 `config.json`。
3. 手机浏览器如果还是旧内容，下拉刷新或清一下浏览器缓存。应用读取 config 时用了 `no-cache`，但 CDN 缓存仍可能有短暂延迟。

## 打开速度是怎么优化的（改素材前请先看这一节）

学生打开页面要等的时间，几乎全在「下载线稿图」上。做了四件事：

| 措施 | 效果 |
| --- | --- |
| 线稿改存「纯黑 + 透明度」双通道 PNG | 1.65 MB → **296 KB**（白底合成后平均色差 0.05/255） |
| 在 `index.html` 里预加载首张线稿和 mask | 图片与 JS **同时**开始下载，不再排队 |
| 图片与 mask 都做了内存缓存 | 切回看过的脸谱**瞬时**显示，不再重新解析 |
| 就绪后在空闲时预热其余脸谱 | 点「下一张」时图片已经在本地 |

另外，画面显示和「可涂色」是分开的：**线稿一到位就先画出来**（学生马上看到图），
mask 解析放到下一帧，解析完才允许落笔。所以不会再出现"白等一大片空白"。

实测（本地无网络延迟、清空浏览器缓存）：**587 ms 看到线稿，608 ms 可以开始涂**。
真实 4G 网络下首屏总下载量约 400 KB（改造前约 1.75 MB）。

> 加新脸谱后记得跑一次 `python scripts/compress-lineart.py <线稿路径>`，
> 否则新图的线稿可能又是 1 MB 以上的大文件，把速度拖回去。

## 部署到 GitHub Pages

### 当前状态（已经配好了）

- 仓库：`https://github.com/Vivian4849/face-paint-coloring`（public）
- `main` 分支 = 源码；`gh-pages` 分支 = 构建产物
- Pages 来源设成 **`gh-pages` 分支**，所以网页是 `https://vivian4849.github.io/face-paint-coloring/`
- `vite.config.ts` 里是 `base: './'`，部署在仓库子路径下资源也能正常加载

### 之后每次更新：双击 `发布到网页.bat`

这个批处理会做三件事：`npm run build` → 把源码推到 `main` → 把 `dist/` 推到 `gh-pages`。
GitHub Pages 一般 **1–2 分钟**后自动生效。

想看命令行细节就自己跑：

```bash
python scripts/publish.py --pages -m "你这次的改动说明"
```

### 为什么用脚本发布，而不是 git push

本机所处网络对 `github.com` 的 git 通道做了代理拦截（报 `502` / `server closed abruptly`），但 `api.github.com` 是通的。
所以 `scripts/publish.py` 改用 **GitHub REST API（Git Data API）** 提交，效果和 `git push` 完全一致，只是走另一条路。
如果你换到没有该限制的网络，直接用 `git push` 也可以。

### token 与 `.gh_token`

发布需要 token（`repo` 权限）。token 放在项目根目录的 `.gh_token` 文件里，已被 `.gitignore` 排除，不会上传到 GitHub。
换机器或 token 过期时，重新生成一个写进这个文件即可。

**注意**：GitHub 对 `.github/workflows/` 下的文件额外要求 `workflow` 权限。当前 token 只有 `repo`，所以
`deploy.yml` 留在本地没上传，发布脚本会自动跳过它并提示。这不影响使用——
现在的部署方式是「分支部署」，本来就不依赖 Actions。

> 如果以后希望「改完 config.json 一 push 就自动构建」，需要两件事同时满足：
> ① token 加勾 `workflow` 权限；② 把 `deploy.yml` 传到仓库（网页端拖上去或换 token 后重跑发布脚本）。
> 那时可以把 Pages 的 Source 从 `gh-pages` 分支改成 `GitHub Actions`。

### 不装 Node 也能改配置的应急办法

`config.json` 是页面运行时才读取的，不在构建产物里被改写。所以如果只想**加一张脸谱或多一个颜色**，
在 GitHub 网页端直接编辑 `gh-pages` 分支里的 `config.json`、并把图片上传到
`gh-pages` 的 `assets/patterns/`，30 秒内就生效，完全不用本地构建。
（代价是 `main` 和 `gh-pages` 会暂时不一致，下次跑发布脚本时会以本地为准覆盖回来。）

## 隐私与数据

- 涂色进度保存在**本机浏览器**的 IndexedDB，刷新、切图都不丢。
- 最近使用的姓名保存在**本机** localStorage，仅用于下载表单的自动补全。
- **没有任何数据上传到服务器**，应用是纯静态页面。
- 清除浏览器站点数据会同时清除进度。

## 常见问题

**Q：打开页面显示「配置加载失败」？**
检查 `public/config.json` 是否为合法 JSON，字段是否齐全（`colors` 和 `patterns` 不能为空）。

**Q：打开页面显示「缺少 mask / mask 中没有可涂区域」？**
按上面的 mask 规范补齐图片并在 config 里写好路径。路径要相对 `public/`，**不要以 `/` 开头**（例如写 `assets/patterns/p1-line.png`）。

**Q：线稿是白底不透明图，涂色会被盖住吗？**
会。线稿必须是**透明背景**。本项目示例已经把白描图转成透明线稿。如果暂时只有白底线稿，可以用图像软件把白色设为透明，或用支持正片叠底（multiply）的工具处理后再导出。

**Q：涂色总是涂到相邻区域 / 越界？**
几乎都是 mask 质量问题：区域边界颜色不纯、抗锯齿产生渐变色、或者 mask 与线稿没对齐。重新按规范制作 mask。

**Q：为什么数字不会被涂掉？**
线稿层盖在涂色层上面，数字在线稿层里，所以始终清晰可见。如果单独提供了 `overlay`，它会被画在最顶层。

**Q：颜色块上没有数字，怎么知道涂哪个？**
这是设计：数字与颜色的对应由现场另一位学习者口头说出，程序不判定对错，只看每个区域的覆盖率是否达标。

**Q：可以只涂一半就下载吗？**
可以。下载按钮始终可用，姓名必填，日期自动生成当天。下载图底部居中有「姓名 + 日期」，进度不会被清除。

**Q：把「脸谱涂色_演示版.html」发到手机上，一直转圈/白屏？**
先确认打开它的**浏览器**，而不是微信的预览窗口。微信里点开 .html 文件不会真的运行脚本，
右上角「···」→「在浏览器中打开」，或直接改用 Safari / Chrome 打开。
推荐做法：**手机上直接用线上地址** https://vivian4849.github.io/face-paint-coloring/ ，
扫码/收藏即可，比传文件稳。

如果一定要用离线文件，这版已经做过针对性优化：线稿从 1.65 MB 压到约 280 KB，
整个 HTML 从 2.3 MB 降到 448 KB，并加了 12 秒加载超时提示——
真出问题时页面会写明卡在哪一步，不会只剩白屏。

**Q：手机上涂色时页面会滚动或缩放吗？**
不会。页面禁用了用户缩放，画布区域设置了 `touch-action: none` 并阻止了指针事件的默认行为；只有顶部颜色条可横向滑动、下载表单可正常输入。

**Q：想改完成阈值或笔刷大小？**
`config.json` 顶层：`completionThreshold`（默认 0.9）、`brushSize`（默认 28，单位是原图像素）。

## 配套文档

完整验收步骤见 [`验收测试清单.md`](./验收测试清单.md)。

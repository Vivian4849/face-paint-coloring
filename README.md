# 脸谱数字涂色

手机端使用的静态涂色 Web 应用：上方选颜色，下方在脸谱的数字区域里用手指涂抹。纯前端、无后端，通过 GitHub Pages 发布。

## 它是怎么工作的（先看这个）

一张脸谱有两张图叠在一起：

- **线稿层（lineArt）**：透明背景的黑色线稿，带数字，永远盖在最上面。
- **涂色层**：你用手指涂的颜色，夹在白底和线稿之间。

还有第三张隐藏的图 **mask**：它不显示给用户，只用来告诉程序「这个像素属于哪个数字区域」。程序读取手指落点的 mask 像素，只在**同一个区域编号**内落笔，所以涂色不会越过边界、不会涂到相邻区域。

**颜色与数字不建立任何映射。** 颜色块上没有编号，程序也不检查「红色是否该涂 1」。哪个数字涂哪种颜色，由现场另一位学习者口头说出。区域数字只用于现场识别，始终可见。

## 目录结构

```
face-paint-coloring/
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
│   ├── generate-mask.mjs           # 从线稿二值化生成「候选」mask（fallback）
│   └── build-demo-mask.py          # 从彩色参考图生成精确 mask（示例素材的做法）
├── .github/workflows/deploy.yml    # 推送后自动构建并部署 Pages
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
  { "id": "c1", "name": "红", "hex": "#da2f25" },
  { "id": "c2", "name": "黄", "hex": "#f2c90f" }
]
```

- `id`：唯一标识，改颜色时保持不变即可。
- `name`：仅用于无障碍朗读和内部说明，**不会显示在色块上**。
- `hex`：标准十六进制颜色。
- 数组顺序就是色块顺序，默认选中第一个。增减数组项即可增删色块，前端代码不用改。

> 色块上刻意不显示数字/编号，这是设计要求，不是 bug。

### 2. 增删脸谱

编辑 `public/config.json` 的 `patterns` 数组：

```json
"patterns": [
  {
    "id": "p2",
    "title": "脸谱2",
    "lineArt": "assets/patterns/p2-line.png",
    "mask": "assets/patterns/p2-mask.png",
    "overlay": "assets/patterns/p2-numbers.png"
  }
]
```

- `id`：唯一且稳定。**进度按 id 存储**，改 id 会导致已有进度丢失。
- `title`：页面顶部显示。
- `lineArt`：透明背景线稿，必填。
- `mask`：区域索引图，必填；缺失时页面会明确报错，不会静默失败。
- `overlay`：可选。单独的数字图层，置顶显示。不提供时数字就在 lineArt 里。
- **数组顺序就是上一张/下一张的切换顺序。**

把新图片放到 `public/assets/patterns/`，推送即可。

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

## 部署到 GitHub Pages

### 首次配置（只需一次）

1. 在 GitHub 新建一个仓库，例如 `face-paint-coloring`。
2. 把本项目推送到 `main` 分支：

   ```bash
   git init
   git add .
   git commit -m "initial commit"
   git remote add origin https://github.com/<你的用户名>/face-paint-coloring.git
   git branch -M main
   git push -u origin main
   ```

3. 打开仓库 **Settings → Pages**，在 **Build and deployment** 里把 **Source** 设为 **GitHub Actions**。
4. 回到 **Actions** 页，等工作流跑完。部署地址形如：
   `https://<你的用户名>.github.io/face-paint-coloring/`

`vite.config.ts` 里设置了 `base: './'`，所以部署在仓库子路径下资源也能正常加载。

### 之后每次更新

改完 `config.json` 或图片 → `git add` / `git commit` / `git push` → 等工作流跑完 → 刷新页面。不需要手动构建，也不需要重新设置 Pages。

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

**Q：手机上涂色时页面会滚动或缩放吗？**
不会。页面禁用了用户缩放，画布区域设置了 `touch-action: none` 并阻止了指针事件的默认行为；只有顶部颜色条可横向滑动、下载表单可正常输入。

**Q：想改完成阈值或笔刷大小？**
`config.json` 顶层：`completionThreshold`（默认 0.9）、`brushSize`（默认 28，单位是原图像素）。

## 配套文档

完整验收步骤见 [`验收测试清单.md`](./验收测试清单.md)。

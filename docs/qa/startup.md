# 首页启动与工具首次打开

2026-12-20，在同一份候选工作树上对照两套生产构建。**首次访问首页少加载 654,800 字节 JavaScript，最近条目出现的中位时间缩短 42.0 毫秒。** 从工具箱首次打开 Markdown 和翻译则分别多等 42.4 和 44.6 毫秒。以下是 macOS 上真实 Chrome 的前端实测，Tauri 调用由隔离环境模拟。原生进程启动、Windows 安装、长期 CPU 和内存仍需另验。

## 选择和代价

[主窗口与弹窗](../../src/app/App.tsx)和[工具路由](../../src/app/routes.tsx)原先同时引入翻译、查词、公式识别和本地工具。即使只看首页，也会解析数学排版依赖。仅在用户进入相关页面或打开独立窗口时加载这些模块，保持提示词、技能和共用 Markdown 组件直接可用。未变更依赖、路由地址、数据格式或分块告警阈值。

- 对照过连提示词一起延迟加载的方案，首开提示词更慢。单独展示加载占位的方案也延迟了直接打开工具时的首个输入框。最终保留高频入口，应用内导航加载期间沿用已有页面。
- 第一版拆分改变了水墨背景的样式优先级。现将翻译、查词和工具通用样式置于水墨覆盖样式之前。Windows 文字识别提示和 IP 工具报错在首次访问时也能得到完整样式。
- 入口 JS 依然超过 Vite 500 kB 提示值。全部 JS 文件合计只减少 1,443 字节，主要收益是减少首页当次解析量。未测安装包体积变化。

| 生产构建资源，单位为字节 | 拆分前 | 拆分后 |
| --- | ---: | ---: |
| 首页实际加载 JS，解压后 | 1,444,548 | 789,748 |
| 入口 JS，gzip 估算 | 448,724 | 252,953 |
| 首页 CSS | 312,720 | 303,092 |
| 全部 JS，含其他路由 | 1,496,984 | 1,495,541 |

## 交替测量

每格为 p50 / p95，单位为毫秒。按从小到大的第 `ceil(样本数 × 分位数)` 项取值。每组只有 10 次时 p95 恰为最慢的一次。独立窗口和直接进入 Markdown 的耗时波动明显，保留全部样本，不能据此承诺最慢响应时间。

| 观察点 | 每版样本 | 拆分前 | 拆分后 |
| --- | ---: | ---: | ---: |
| 首页首次内容绘制 FCP | 30 | 200.0 / 368.0 | 156.0 / 228.0 |
| 首页搜索入口出现 | 30 | 293.1 / 699.6 | 259.3 / 377.6 |
| 首页最近条目出现 | 30 | 323.7 / 754.6 | 281.7 / 443.2 |
| 首页点工具箱到 Markdown 链接出现 | 20 | 74.0 / 86.2 | 75.2 / 83.9 |
| 工具箱点 Markdown 到编辑框出现 | 10 | 23.4 / 30.8 | 65.8 / 85.5 |
| 工具箱点翻译到输入框出现 | 10 | 27.9 / 37.4 | 72.5 / 111.3 |
| 首页点提示词到页面出现 | 10 | 69.7 / 74.2 | 69.2 / 95.6 |
| 直接打开 Markdown 到编辑框出现 | 10 | 254.4 / 359.6 | 252.9 / 816.2 |
| 独立翻译窗口到输入框出现 | 10 | 170.4 / 365.5 | 172.9 / 597.0 |
| 划词浮条到翻译按钮出现 | 10 | 176.4 / 371.6 | 177.4 / 289.4 |

30 对首页样本中，拆分后的首条最近记录有 22 次更早出现。额外的前期对照中，尚未恢复工具通用样式的候选版测得首页最近条目 p50 从 230.3 降到 198.1 毫秒。两批基线不同，分别比较每批内的数据。

## 复测方法

1. macOS 26.6.2 arm64、Chrome 159.0.8154.108、Node 25.1.0。将相同前端源码、图标、锁文件对应依赖和构建配置放在仓库外两个独立目录。对照版使用改动前静态导入的 `App.tsx` 和 `routes.tsx`，候选版只改变这两处生产代码。两目录分别执行 `node_modules/.bin/vite build --manifest`。使用清单定位入口和样式，按实际文件长度与 Node `gzipSync` 计数，首页另以 Resource Timing 的 `decodedBodySize` 核实。
2. 用仅监听本地回环地址的 HTTP 服务提供静态资源，禁用缓存。每个样本创建新的 Chrome 上下文，1120 × 720，中文，浅色，减少动态效果。复用浏览器进程，未清空操作系统缓存。拦截外部请求，禁用引导和自动更新，借用项目迁移在内存 SQLite 建表，书签、提示词、技能各插入 6 条合成资料。模拟 Tauri IPC，不读取用户资料。
3. 六条路径分别为直达 `/tools/markdown`、`/?translation=1`、`/?selectionBar=1`、首页经工具箱进入 Markdown、首页经工具箱进入翻译、首页进入提示词。每条路径每版预热一次，之后测 10 轮，逐轮交换先后顺序。共 132 个独立上下文，剔除 12 个预热样本。后三条路径的首页计时合并统计。
4. 导航以 `performance.now()` 的页面时间原点起算，站内跳转从捕获链接的点击事件起算。FCP 可能包含启动文字。用 MutationObserver 记录 `.home-search-trigger`、`.home-recent-item`、`#utility-source`、`#translation-source`、`.selection-shell .translate-btn` 和提示词容器首次进入 DOM 的时刻。再检查可见边界、输入回读和预览。DOM 出现时刻与用户实际完成输入的时刻分别验证。
5. 本次本机复测脚本和合成数据留在 `output/goal/perf`，该目录不随仓库发布。`tmp-location.txt` 指向临时构建根目录。本次两版分别为 `control` 和 `safe`，原始样本及汇总在 `results/verified/raw.jsonl` 和 `results/verified/results.json`。复跑需使用新的结果目录名，示例命令在该工作目录执行。

```sh
VARIANTS=control,safe SCENARIOS=direct,popup,selection,markdown,translation,prompt \
  WARMUPS=1 ITERATIONS=10 node bench.mjs "repeat-$(date +%s)"
VARIANTS=safe SCENARIOS=vocabulary,formula,race,failure,text,json,time,color,dictionary node check.mjs flows
WIN=1 VARIANTS=control,safe SCENARIOS=windows node check.mjs win
MAS=1 VARIANTS=safe SCENARIOS=popup,selection node check.mjs mas
```

## 功能与视觉复核

- 计时样本未出现未处理的前端错误、未模拟的 IPC 或页面错误提示。首次点击后到目标出现之间，逐帧检查未观察到主区域标题消失。首页首次点击前布局偏移为 0。目标控件在输入前后左上角坐标不变。
- 首页、提示词、翻译页、独立翻译、划词浮条、直接进入和工具箱进入 Markdown 的输入前后共 9 对 PNG 逐字节相同。目视复查首页、翻译背景和含公式的 Markdown 预览。Markdown 输入后存在 KaTeX 预览和未保存标记，手动翻译输入后原文可回读。未调用在线翻译或付费模型。
- 另测首次进入文字、JSON、时间、颜色、查词、单词本和公式识别。打开全部单词后搜索，载入合成历史公式后编辑并检查排版。人为暂缓本地工具脚本时切换提示词，再放行脚本，仍停留在提示词。单次拦截该脚本触发现有错误页，点击「重新载入方寸」后可在原地址继续输入。
- 模拟 Win32，未打开任何按需模块时，文字识别「系统提取」和模拟浏览器打开失败后的 IP 工具错误提示均为 14 px。两个入口的前后截图各自一致。此项只验证前端条件分支。
- 候选副本另执行 `VITE_FANGCUN_CHANNEL=mas node_modules/.bin/vite build --manifest --outDir store`。商店预检清单无 SelectionBar 分块，代码无 `selection-bar-reset`、`selection_bar_action` 和站外更新进度事件，保留手动翻译命令。实测手动翻译可输入，浮条入口回到主窗口。未签名或提交商店。
- 项目根目录执行 `node_modules/.bin/vitest run src/app src/features/tools/LocalTools.test.tsx src/features/translation/TranslationResult.test.tsx src/features/formula --reporter=dot`，11 个测试文件 54 项通过，`node_modules/.bin/tsc --noEmit` 通过。定向测试有 Node 本地存储路径提示和 AppBootstrap 模拟资料缺少列表键的 React 提示。完整发布验收见[发布清单](../../RELEASE_CHECKLIST.md)。

## 第 13 轮同环境启动、大库检索与打包评估

2026-12-20，macOS 26.6.2 arm64、Chrome 159.0.8154.108、Node v25.1.0。对第 13 轮生产入口 `dist/assets/index-BbFndOnc.js`（828,726 B / gzip 265,281 B，SHA-256 `3c0f0f7ebe3c09d96f3c96ebd8a3123667bc96424b99921db45daf21c8d1ca6f`，禁用缓存 `Cache-Control: no-store`）在内存 SQLite 下同环境复测，报告与脚本保存在本机 `output/goal/round13-perf/REPORT.md`。

### 首页启动与全局搜索

| 指标（p50 / p95，ms） | 小库（18 条，n=20） | 大库（15,000 条，n=15） |
| --- | ---: | ---: |
| 首页 FCP | 140.0 / 180.0 | 124.0 / 180.0 |
| 最近条目入 DOM | 241.0 / 315.4 | 229.5 / 304.0 |
| 最近条目绘制完成 | 248.6 / 322.7 | 231.6 / 304.4 |
| `ScriptDuration` | 81.31 / 94.76 | 80.13 / 93.23 |
| 首页 JS 堆 / 最大 CLS | 5.76 MiB / 0.0005 | 5.85 MiB / — |

纯入口 `index-BbFndOnc.js` 拉取、解析并执行耗时（n=12）为 47.6 / 59.7 ms，其中 `ScriptDuration` 仅 26.76 / 31.21 ms；首页启动耗时不受数据库行数增长影响。全局搜索在 3 组关键词（「二维码」16 命中 / 「备份」16 命中 / 「PyTorch」15 命中，n=20）下的实测：

- **Vitest `GlobalSearch.bench.jsx`（15,000 条）**：首条结果 2.99 / 3.70、2.20 / 3.15、143.67 / 164.51 ms；全部结果 137.76 / 143.77、135.04 / 136.44、143.67 / 164.51 ms。
- **无头 Chrome（3,000 条）**：首条 1.60 / 2.20、1.50 / 2.00、129.40 / 152.10 ms；全部绘制 146.6 / 313.2、143.0 / 180.4、144.4 / 159.5 ms；3 路 SQLite 查询合计 p50 为 3.19–3.97 ms。
- **无头 Chrome（15,000 条）**：首条 1.60 / 2.30、1.50 / 2.20、132.60 / 149.00 ms；全部绘制 157.4 / 243.3、152.2 / 172.0、148.3 / 160.2 ms；3 路 SQLite 查询合计 p50 为 10.94–13.65 ms（120 ms 防抖占主导）。

### 新发现的大资料库渲染瓶颈

1. **`SkillsPage` 未分批 DOM 渲染（R13-01）**：1,000 条技能挂载 33,135 个 DOM 节点（加载 676.9 ms，清筛选 482.6 / 606.3 ms）；5,000 条技能挂载 165,135 个 DOM 节点，加载冻结 2,965.0 ms、清筛选卡顿 2,549.8 / 3,070.7 ms。对比 `BookmarksPage` 已通过 `BOOKMARK_CARD_BATCH_SIZE` 将初始 DOM 限制在约 1,320 个节点。
2. **`BookmarksPage.tsx:832` 未归类书签 $O(N^2)$ 分组展开（R13-02）**：5,000 条全未归类书签（同落入 `null` 键）加载耗时 770.3 ms、清筛选 p95 179.3 ms；相同 5,000 条分散到 20 个文件夹仅需 392.9 ms / 49.0 ms（加载慢 96%，清筛选 p95 慢 266%）。

### 主包构成、KaTeX 重复打包与拆包建议

`index-BbFndOnc.js`（828.73 kB）主要构成：React 与 Router 253.9 kB（30.7%）、Markdown/Unified/Micromark/Remark/Hast 220.4 kB（26.6%，非首页使用）、非首页业务路由 187.3 kB（22.6%）、Tauri API 55.0 kB（6.6%）、首页核心 53.3 kB（6.4%）、`lucide-react` 20.2 kB（2.4%）、首页默认折叠面板（`PaperTracker`/`News`）20.0 kB（2.4%）、`fflate` 14.0 kB（1.7%）。

- **KaTeX 重复打包（R13-03，零折中高收益）**：懒加载分块 `index-EotaJ3DU.js`（276.1 kB）经 `rehype-katex@7.0.1` 打入 `katex@0.16.47`，而 `dictionaryShared-B4Lb2oDK.js`（264.7 kB）直接打入 `katex@0.18.4`。首开翻译、查词或划词浮条同时加载两套（额外 609.4 kB JS）；统一至单版本可无损省去约 265 kB 原始 JS（约 79 kB gzip），使翻译首开 JS 减少约 43%。
- **拆包结论**：不应仅为消除 Vite 500 kB 告警拆分书签、提示词、技能等主侧栏高频路由。入口纯 `ScriptDuration` 仅 26.76 ms，即使延后全部约 421 kB 非首页代码，首页启动上限收益仅约 13–24 ms，却会让主列表页首开增加 15–45 ms。后续仅值得按需延迟 `MarkdownView` 封装（220.4 kB）与低频页（`Settings`/`ImageTools`/`PaperTracker`，约 83 kB），且优先级明确排在 `SkillsPage` 分批渲染（省约 2.9 s）、`BookmarksPage.tsx:832` 去 $O(N^2)$（省 377 ms）与 KaTeX 去重（省约 265 kB）之后。
- **未覆盖边界**：上述启动与检索样本均使用内存 SQLite，15,000 条真实磁盘 SQLite 文件冷启动 I/O 尚未实测。

## 第 14 轮大资料库渲染与 KaTeX 去重前后对照（R13-01 / R13-02 / R13-03）

2026-12-20，同机同环境（macOS 26.6.2 arm64、Chrome 159.0.8154.108、Node v25.1.0，内存 SQLite）对照第 13 轮与第 14 轮生产构建（入口 `dist/assets/index-CvrcFwlt.js`，834,124 B / gzip-9 266,932 B，SHA-256 `5985af5c80c1240cd31a53b5d19afc34b1b2f64db523fa40dc1cce4d06b066e0`），原始结果保存在本机 `output/goal/round14-perf/bench-results/bench-round14.json`（0 控制台/页面错误，0 外部请求，0 未处理 IPC）。

### 同环境前后基准（每项最优结果加粗）

| 指标 | 第 13 轮（优化前） | 第 14 轮（优化后） | 变化 |
| --- | ---: | ---: | ---: |
| `dictionaryShared` 分块（原始 / gzip-9） | 264,692 B / 78,827 B | **3,703 B / 2,046 B** | −98.6% / −97.4% |
| 全部 `dist/assets/*.js`（原始 / gzip-9） | 1,548,999 B / 489,447 B | **1,293,270 B / 414,512 B** | −16.5% / −15.3% |
| `translation_lazy` 额外加载 JS | 609,413 B | **348,286 B** | −42.8%（−261.1 kB） |
| `skills_1000` 加载绘制 / DOM 节点 | 676.9 ms / 33,135 | **209.4 ms / 2,118** | −69.1% / −93.6% |
| `skills_1000` 筛选 / 清筛选 p50 (p95) | 65.3 (120.2) / 482.6 (606.3) ms | **15.9 (29.8) / 48.3 (62.8) ms** | −75.7% / −90.0% p50 |
| `skills_5000` 加载绘制 / DOM 节点 | 2,965.0 ms / 165,135 | **443.4 ms / 2,118** | −85.0% / −98.7% |
| `skills_5000` 筛选 / 清筛选 p50 (p95) | 305.6 (323.5) / 2,549.8 (3,070.7) ms | **15.8 (16.3) / 48.8 (51.4) ms** | −94.8% / −98.1% p50 |
| `bookmarks_5000_unfiled` 加载绘制 | 770.3 ms（1,320 DOM） | **486.8 ms**（1,320 DOM） | −36.8% |
| `bookmarks_5000_unfiled` 清筛选 p50 / p95 | 48.1 / 179.3 ms | **47.6 / 48.7 ms** | p95 −72.8% |
| `bookmarks_5000_20folders` 加载 / 清筛选 p50 (p95) | **392.9 ms** / 47.4 (49.0) ms | 425.0 ms / **47.1 (48.2) ms** | 持平 |
| `bookmarks_1000_unfiled` 筛选 / 清筛选 p50 (p95) | 16.9 (26.7) / **31.5** (49.0) ms | **15.8 (16.5)** / 32.0 (**33.0**) ms | 持平 / p95 −32.7% |
| 首页启动 `small_6x3` 绘制 p50 / `ScriptDuration` p50 | 248.6 ms / 81.31 ms | **238.4 ms / 78.04 ms** | 无退化 |
| 首页启动 `large_5000x3` 绘制 p50 / `ScriptDuration` p50 | 231.6 ms / 80.13 ms | **221.5 ms / 76.36 ms** | 无退化 |
| 全局搜索 15,000 条「PyTorch」绘制 p50 / p95 | 148.3 / 160.2 ms | **146.9 / 151.4 ms** | 无退化 |

### 优化要点、KaTeX 样式修复与剩余边界

- **大列表分批与线性分组**：`SkillsPage` 按 60 卡片 / 30 合集渐进挂载（含 `IntersectionObserver` 自动加载、同步 `filterKey` 重置及详情返回焦点恢复），同步清理 `library.ts` 与 `SkillsRepository.ts` 的 $O(N^2)$ 拷贝；`skills_5000` 点击扩批（60→120）耗时 46.8 ms（4,098 DOM），滚动自动加载至 180 条。`BookmarksPage` 将 `bookmarksByFolder` 等分组、子树与计数热点改为线性实现，并为文件夹视图增加 48 行分批渲染；`bookmarks_5000_unfiled` 切换文件夹视图 84.4 ms（48 行，1,617 DOM），点击扩批（48→96）38.8 ms（3,057 DOM），滚动自动加载至 144 行。
- **KaTeX 去重与 0.18.4 类名错配修复**：通过 `package.json` `pnpm.overrides`（`"katex": "$katex"`）将 `rehype-katex@7.0.1` 与 `micromark-extension-math@3.1.0` 统一至 `katex@0.18.4`，移除 `katex@0.16.47`。两个懒加载分块（`index-Bs0bC-v2.js` 275.96 kB + `dictionaryShared-70GhlGcI.js` 3.70 kB = 279.66 kB / gzip-9 84.75 kB）较优化前（540.79 kB / gzip-9 161.33 kB）净省 261.13 kB 原始 JS（−48.3%）与 76.58 kB gzip-9（−47.5%）；CSS 与字体原本即单份（`index-DJRjdyo8.css` 含 1 份 `katex@0.18.4` CSS 与 20 条 `@font-face`）。统一版本同步修复了此前 0.18.4 样式表与 0.16.47 渲染输出（`.base`/`.strut`/`.sizing`/`.overline`/`.underline`/`.root` 未加 `.katex-` 前缀）之间的类名错配，Markdown、公式与翻译三页深浅主题复测均为 0 `.katex-error`、0 旧类名。
- **未覆盖边界**：原生 macOS WKWebView 与 Windows WebView2 上的 KaTeX 0.18.4 排版与 5,000 条列表滚动性能，以及 15,000 条真实磁盘 SQLite 冷启动 I/O 仍待实机补充。

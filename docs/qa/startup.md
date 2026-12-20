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

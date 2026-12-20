# 方寸独立产品评审 · 第 14 轮

2026-12-20，**90.20/100，连续合格 0 轮，暂缓发布**。[上一轮](review-13.md)新发现的全部 3 项性能与打包问题（P2 R13-01、P2 R13-02、P3 R13-03）均已修复并通过独立复核、同环境前后基准对比、全部 3 条 GitHub Actions 流水线（[50630517594](https://github.com/BIT-Penry/fangcun/actions/runs/50630517594)、[50630519868](https://github.com/BIT-Penry/fangcun/actions/runs/50630519868)、[50630519820](https://github.com/BIT-Penry/fangcun/actions/runs/50630519820)）以及 Mac 真实 WKWebView 抽检；同步消除 R13-03 排查出的生产态 KaTeX 0.18.4 CSS 与 0.16.47 HTML 类名错配缺陷。本轮无新增产品缺陷，但应用商店发布准备受外部开发者资质、正式签名、法务授权与公开支持渠道阻塞仍维持 62 分，且物理 Windows 10/11、Windows WebView2 大列表与 KaTeX 原生渲染及双端真实休眠/读屏尚未覆盖，不满足放行门槛。

代码基线为分支 `codex/product-quality` 与 `codex/windows` 提交 `aefe55f`（`aefe55fab49e1a86b0ca4b3da4f71b244ce7b79b`；含 19 个代码/锁文件/测试改动与 4 份评审文档，`src-tauri/` 零改动）。新鲜构建 `dist/` 校验摘要与体积（已核对全部 10 个 JS 分块中 `0.16.47` 命中为 0，仅 `index-Bs0bC-v2.js` 含单一 `katex@0.18.4` 副本；Mac 独立抽检包 `com.fangcun.quality-r14` 二进制 SHA-256 为 `4339fe540ddcfa33df342b8947f01c1c540afc0def0c45abf152385dd0966ce8`）：

- `dist/index.html`：`e7dec7a102ed699a6a2f97a4b297aecc8430e077e1ac1c207be5c9ed0de37bcc`
- `dist/assets/index-CvrcFwlt.js`（834,124 B，实测 gzip-9 266,932 B，Vite gzip 267.56 kB）：`5985af5c80c1240cd31a53b5d19afc34b1b2f64db523fa40dc1cce4d06b066e0`
- `dist/assets/index-DJRjdyo8.css`（313,298 B，实测 gzip-9 55,148 B，Vite gzip 55.78 kB；单份 `katex@0.18.4` CSS，20 条 `@font-face`，59 个字体文件加 1 个内联 `KaTeX_Size3-Regular.woff2`）：`6d75344face9a080a080f5e14e8d15af81d0a81539c4781371b5793bc804b763`
- `dist/assets/index-Bs0bC-v2.js`（KaTeX 0.18.4，275,958 B，实测 gzip-9 82,702 B，Vite gzip 83.15 kB）：`14a9d58ea740ba0dad3e57baf6c279471b3acbb821689621d848578948ff2baa`
- `dist/assets/dictionaryShared-70GhlGcI.js`（3,703 B，实测 gzip-9 2,046 B，Vite gzip 2.05 kB，0 份 KaTeX）：`b5c60b85dccf1f6ab35288e4abd783e7781b7d20a8bee6794a6be06aad8e533f`

## 上轮问题复核结果

- **R13-01（P2，通过）**　`SkillsPage.tsx`（含 `skills.css`、`library.ts`、`SkillsRepository.ts` 及 2 份测试，共 6 文件 +516/−65 行）实现渐进分批渲染与全链路线性化：单卡按 `SKILL_CARD_BATCH_SIZE = 60`（合集按 `SKILL_COLLECTION_BATCH_SIZE = 30`）截断初始挂载，同时顶部始终汇报完整匹配总数；提供水墨风格键盘可达按钮（`className="skill-load-more"`，「已显示 X / Y 个技能 · 加载更多」）与限定于 `.app-content` 的 `IntersectionObserver` 滚动自动加载（完成、切筛选与卸载均执行 `disconnect()`）；以同步 `filterKey` 在搜索、标签、平台、收藏或清筛选变更时重置批次，并通过 `initialSkillBatchCount` 保留从首批之后技能详情返回时的焦点与滚动恢复。同步消除 `library.ts` `groupSkillsBySource` 与 `SkillsRepository.ts` `listSkills` 的 $O(N^2)$ 展开拷贝，补充缓存 `Intl.Collator("zh-CN")`、`collectionsBySource` 映射、`React.memo` 及零临时数组过滤。Playwright 实测 860–1440 px × 深浅主题 12 组用例均保留 R12-04「通用 Markdown」零截断与零横向溢出，5,000 条样本加载绘制由 2,965.0 ms 降至 443.4 ms（−85.0%），初始 DOM 由 165,135 降至 2,118（−98.7%），点击加载下一批（60→120）耗时 46.8 ms，滚动自动加载至 180 条且切筛选后复位至 60 条。
- **R13-02（P2，通过）**　`BookmarksPage.tsx` 及 `folders.ts`、`BookmarkEditor.tsx`、`BookmarkFinder.tsx`、`url.ts` 与 3 份测试（共 8 文件 +734/−186 行）完成大资料库线性分组与 9 处次级热点治理：`bookmarksByFolder` 改为 `groupBookmarksByFolder()` 严格 $O(N)$ 就地 `.push()` 且在 `view !== "folders"` 时跳过构造；`childrenByParent`（`BookmarksPage.tsx` 与 `BookmarkEditor.tsx`）改为 $O(F)$ `groupFoldersByParent()`；`folderBookmarkCounts` 改为迭代防环后序 $O(F)$ `computeFolderBookmarkCounts()`；`descendantFolderIds` 改为子树遍历；拆分 `sortedBookmarks` 记忆化使清筛选零重排 $O(1)$ 返回，并缓存 `Intl.Collator` 与预计算 `domain-asc` 域名映射；文件夹视图 `folderViewBookmarks` 引入 `BOOKMARK_CARD_BATCH_SIZE = 48` +「继续显示」按钮与 `IntersectionObserver` 分批；补充 `foldersById`/`bookmarksById`（含 `canDropItem` 环路保护）、迭代 `resolveFolderMeta`、`BookmarkEditor` 复用 `folderOptions` 与 `Set`、`BookmarkFinder` 去 `includes` 嵌套及 `url.ts` 单次 `URL` 构造。实测 5,000 条全未归类书签加载由 770.3 ms 降至 486.8 ms（−36.8%），清筛选 p95 由 179.3 ms 降至 48.7 ms（−72.8%）；切换文件夹视图 84.4 ms（首批 48 行，1,617 DOM，显示「继续显示 还有 4952 条」），点击扩批 38.8 ms，滚动自动加载至 144 行，且 R12-03 隐私与重复策略全部回归通过。
- **R13-03（P3，通过）**　采用 `pnpm.overrides`（`package.json` 增加 `"katex": "$katex"`，最小化更新 `pnpm-lock.yaml` 将 `rehype-katex@7.0.1` 与 `micromark-extension-math@3.1.0` 统一指向 `katex@0.18.4`），彻底清除 `katex@0.16.47`。两个原含 KaTeX 的懒加载分块（`index-Bs0bC-v2.js` + `dictionaryShared-70GhlGcI.js`）合计由 540.79 kB（gzip-9 161.33 kB）降至 279.66 kB（gzip-9 84.75 kB），净省 261.13 kB 原始 JS（−48.3%）与 76.58 kB gzip-9（−47.5%，其中 `dictionaryShared` 缩减 98.6%，翻译首开额外加载 JS 降低 42.8%，全部 `dist/assets/*.js` 合计缩减 16.5% / gzip-9 15.3%）；同步修复先前 `dist/` 加载 `katex@0.18.4` 样式却由 `rehype-katex` 输出旧版 0.16.47 未加前缀类名（`.base`/`.strut`/`.sizing`/`.overline`/`.underline`/`.root`）导致的线上样式错配。Playwright 在 `/tools/markdown`、`/tools/formula`、`/tools/translation` 深浅主题下验证复杂公式（含上划线、根号、分式、求和与下划线）零 `.katex-error`、零 0.16 旧类名、全部命中 0.18 前缀类名，目视几何排版清晰无错位。
- **测试门禁回归修复**　独立复核中暴露两处新增大列表 jsdom 单元测试因全树 ARIA/角色扫描过慢（`BookmarksPage.test.tsx` 超时与 `SkillsPage.test.tsx` 4.57 s），作者随后限定查询作用域至对应容器并在不删减、不弱化任何断言的前提下复测通过（`BookmarksPage.test.tsx` 两例降至 955 ms / 495 ms，`SkillsPage.test.tsx` 6 例降至 324–1,095 ms）。

## 同环境前后基准对照（Chrome 159.0.8154.108，Node v25.1.0）

数据来自本机 `output/goal/round14-perf/bench-results/bench-round14.json`，0 控制台/页面错误，0 外部请求，0 未处理 IPC（每项以更低为优并加粗）。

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

## 未关闭缺口与未验证边界

- **本轮剩余待复测项**：Mac 真实 WKWebView 已通过 KaTeX 0.18.4（4 页面 × 双主题，附带 1 处轻微外观记录：`/tools/formula`「KaTeX 预览」居中公式下方出现 macOS 横向滚动条轨道，留白充裕、无裁切）与 5,000 条技能/书签流畅分批滚动，且更新后的 `pnpm-lock.yaml` 已通过全部 3 条 CI（含 Windows `--frozen-lockfile`、550 项零缺失许可、NSIS 打包与 46 张截图/5/5 阅读器）；但 **Windows WebView2** 实机下的 KaTeX 0.18.4 渲染与 5,000 条列表滚动尚未实测，MAS 沙盒包亦未在 `aefe55f` 上重编（`src-tauri/` 自第 13 轮无改动）。
- **延续双端与商店阻断项**：MAS 浮窗点击关闭按钮 X 按 AppKit 规则激活主应用；真实操作系统休眠唤醒与系统时区/夏令时变更；物理 Windows 10/11 上的 W04（PowerToys ≥ 0.102.2933.0 离线验签、真机 OCR 与语言包缺失）、W02（断网缺 WebView2 静默安装）、中文输入法、高 DPI、Narrator 读屏、WebView2 升级/长稳及 Windows 4 项公网 Rust 测试；Mac 人工 VoiceOver 全流程、真实断网切换、`.app` 自覆盖重启安装、签名版真实钥匙串旧 HTTP 往返、多小时原生压测、MAS 沙盒活跃内存与 15,000 条磁盘 SQLite 冷启动；以及[提审矩阵](../store/README.md)所列完整 Xcode、Apple Developer 与 MS Store 发行主体/证书/公证、`PrivacyInfo.xcprivacy`、第三方服务与素材授权、公开隐私与支持网址、私密支持及 AI 内容举报处置流程。

## 评分

| 维度 | 权重 | 得分 | 加权 | 扣分依据 |
| --- | ---: | ---: | ---: | --- |
| UI 视觉品质 | 20% | 97 | 19.40 | 修复生产态 KaTeX 0.18.4 CSS 与 0.16.47 HTML 类名错配，Mac 真实 WKWebView 4 页面 × 双主题及 Chrome 复核均清晰（+1；`/tools/formula` 居中公式下出现轻微横向滚动条轨道、无裁切）；Windows WebView2 KaTeX 0.18.4、实机高 DPI 与 SimSun `<select>` 渲染未实测 −2，高对比度/放大及全量 26 页矩阵未重拍 −1。 |
| 交互体验与操作效率 | 20% | 93 | 18.60 | 关闭 R13-01 5,000 条技能 2.97 s 冻结并补齐键盘加载、焦点恢复与书签目录视图分批，Mac 真实 WKWebView 5,000 条滚轮加载顺滑（+3）；双端读屏（VoiceOver/Narrator）走查与 Windows 中文输入法实机缺证 −4，MAS 浮窗点击关闭按钮 X 激活主应用 −2，Windows WebView2 5,000 条列表滚动与焦点未实机复测 −1。 |
| 功能完整性与实用性 | 20% | 90 | 18.00 | 与第 13 轮持平：物理 Windows [W04 识别引擎与语言包](../store/windows-ocr.md)缺实机证据 −5，真实 OS 休眠唤醒与系统时区变更未实测 −3，原生 `.app` 自覆盖重启更新与真实断网切换未实测 −2。 |
| 稳定性与性能 | 15% | 94 | 14.10 | 同环境基准关闭 R13-01、R13-02、R13-03 且首页与全局搜索零退化，Mac 真实 WKWebView 5,000 + 5,000 条滚动顺滑（+9）；Windows WebView2 长稳、Mac 多小时/休眠原生压测、15,000 条磁盘 SQLite 冷启动与 MAS 沙盒活跃内存仍缺证 −5，Windows WebView2 5,000 条列表滚动性能与内存尚未实测 −1。 |
| 安全与隐私 | 10% | 96 | 9.60 | 与第 13 轮持平（R12-03 隐私不变量、Windows CI C01/C02 及双端许可清单 557 / 550 项零缺失复核通过）：签名版真实钥匙串旧 HTTP 跨重启往返未实测 −2，C03/C04 公开政策落地与 AI 举报处置流程未就绪 −2。 |
| 跨平台兼容性 | 5% | 86 | 4.30 | 提交 `aefe55f` 通过全部 3 条 CI（含 Windows [Run 50630519820](https://github.com/BIT-Penry/fangcun/actions/runs/50630519820) `--frozen-lockfile`、550 许可、46 图与 5/5 `[readers]`），撤销未跑 Windows CI 的临时扣分 −1；仍保留物理 Windows 10/11 的 W04 −4、W02 断网 WebView2 −3、中文输入法/高 DPI/Narrator/升级长稳 −4，双端真实休眠时区、读屏及 Windows 4 项公网测试未跑 −3。 |
| 应用商店发布准备 | 10% | 62 | 6.20 | 维持 62（双端 `THIRD_PARTY_NOTICES.txt` 去重后 557 / 550 项零缺失，不抵消外部阻塞）：完整 Xcode、Apple 资质/正式签名/公证与 `PrivacyInfo.xcprivacy`（M06–M09）−8，MS Store 主体/Authenticode/直链与 W02（W01–W03）−12，第三方来源/字体/素材授权（C04、C06）−8，公开政策、私密支持、AI 举报流程与最终商店素材（C03、C11、W05）−10。 |
| **综合** | **100%** | — | **90.20** | **连续合格 0 轮，暂缓发布**（综合 90.20 < 95，应用商店发布准备 62 < 85，[发布检查](../../RELEASE_CHECKLIST.md)未完成）。 |

## 证据范围

- **本机锁文件、构建、单测与许可门禁**：`npx --yes pnpm@10 install --frozen-lockfile` 通过（716 ms，pnpm 10.34.10）；`npm run typecheck` 0 错误；`npm run test:run -- --maxWorkers=2` 71/71 测试文件、792/792 项通过、0 失败、0 跳过（114.71 s，其中仓库受控测试 70 文件 791 项，另有本机未跟踪专项测试 `output/goal/round13-updater/u1_frontend_recovery.test.tsx` 1 项）；`npm run build` 通过（9.87 s）；`node scripts/release-notices.mjs aarch64-apple-darwin --preview` 通过（557 个包，缺失许可文件 0，已移除 `npm: katex@0.16.47`，仅保留 `npm: katex@0.18.4`）。专项单测：`src/features/skills/` 9 文件 133 项通过（+7）；`src/features/bookmarks/` 9 文件 138 项通过（+5）；`src/features/translation/`、`src/features/formula/` 与 `src/features/tools/` 20 文件 230 项通过。
- **推送后双端 CI 门禁（`aefe55f`，3/3 全绿）**：常规 `macos-latest` CI 在 `codex/product-quality`（[Run 50630517594](https://github.com/BIT-Penry/fangcun/actions/runs/50630517594)）与 `codex/windows`（[Run 50630519868](https://github.com/BIT-Penry/fangcun/actions/runs/50630519868)）均通过（`pnpm install --frozen-lockfile`、前端 70 文件 791 项、类型、构建、Rust 162 项通过 / 4 项公网跳过）。Windows 预览 [Run 50630519820](https://github.com/BIT-Penry/fangcun/actions/runs/50630519820) 通过（`pnpm install --frozen-lockfile`、Windows 许可清单 550 个包零缺失且仅含单份 `katex@0.18.4`、NSIS 安装 `fangcun.exe` 25,597,952 B、Step 13 46 张 PNG 零失败与 5/5 `[readers]`、Windows Rust 143 项通过 / 4 项公网跳过）。
- **浏览器基准与 Mac 真实 WKWebView 抽检**：无头 Chrome 159.0.8154.108 + 内存 SQLite 运行同环境前后基准（`output/goal/round14-perf/bench-results/bench-round14.json`，详见[启动及检索记录](startup.md)）及视觉/功能复核；Mac 隔离独立包 `com.fangcun.quality-r14` 实测 4 页面 × 深浅主题 KaTeX 0.18.4 渲染与 5,000 技能（打开 313.7 ms）/ 5,000 未归类书签（链接 337.4 ms、文件夹 262.7 ms）真实滚轮加载及 SQLite 完整性校验通过，详见[原生测试记录](native.md)。

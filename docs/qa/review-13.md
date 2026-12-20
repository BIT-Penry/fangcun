# 方寸独立产品评审 · 第 13 轮

2026-12-20，**88.40/100，连续合格 0 轮，暂缓发布**。[上一轮](review-12.md)全部 4 项问题（P0 R12-02、P1 R12-01、P2 R12-03、P3 R12-04）均已修复并通过集成复核；同期完成 Windows 托管安装预览全绿验证（[Run 50608960623](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623)）、Mac 原生与商店预检复测、更新与资料保护隔离验证（U1/D1/D2/R1/C02/C08）以及浏览器/原生内存与性能排查（E1）。本轮无新增 P0、P1，新发现 2 项大资料库性能问题（P2）和 1 项懒加载重复打包问题（P3）。应用商店发布准备仍受外部开发者资质、正式签名、法务授权与公开支持渠道阻塞，不满足放行门槛。

代码基线为分支 `codex/product-quality` 与 `codex/windows` 的提交 `816995f`（产品与测试代码）及 `78eed58`（仅加固 `scripts/windows-product-fixture.ps1` 粘贴前焦点校验，前端产物未变）。集成前端构建 `dist/` 校验摘要：`dist/index.html` 为 `ffc8e001a727e233c2c032307d931db609224232713eb1e126bd350b36da297e`，`dist/assets/index-BbFndOnc.js`（828.73 kB，828,726 B；Vite 估算 gzip 265.90 kB，实测 gzip 265,281 B）为 `3c0f0f7ebe3c09d96f3c96ebd8a3123667bc96424b99921db45daf21c8d1ca6f`，`dist/assets/index-B6AUQ3EF.css`（312.41 kB，gzip 55.66 kB）为 `d967bda97ce4b823a81f72a4712e507fcccf6ccbb57bb375935f54d1fd710f26`。Mac 隔离独立验证包 `com.fangcun.quality-r13` 二进制 SHA-256 为 `d6963aadf787f3600e11aef6a3911a04c46152710979869ebfd94d4039438f94`，商店预检包 `com.fangcun.mas-preflight` 二进制 SHA-256 为 `4b3c688ee901a975707de8ef4a387cccca7ed8017ea2fdc46011f9bacb9d4ca4`。

## 上轮问题复核与本轮专项核验

- **R12-02（P0，通过）**　首页跨日状态改为按日期管理加载状态、字段级编辑标记与每日期独立写入队列，避免未加载字段被写为空串或昨日慢写阻塞今日保存。复现并同步修复两处隐蔽缺陷：其一，`useLocalDay()` 原先在渲染期直接读取本地日期，在 React 19 下跨午夜 `mousedown` 触发 bailed-out 渲染后，随后的 `click` 会跳过 `useEffect([today])` 导致今日视图空白；其二，独立复核在 `useDailyStatus.ts` 未加载态 `choosePreset` 分支抓出状态合并缺陷——读取返回前先选预设表情（🤖）再点快捷状态（💻「专注开发」）会重置编辑标记并回退到数据库旧自定义表情（🌲），经引入 `emojiLocked` 与 `onBlur` 跨日检查并补回归测试后复验通过。集成 Playwright 与内存 SQLite 覆盖 860×600、1120×720、1440×900 深浅主题跨午夜重载、延迟读取保字、读取失败保意图重试、跨日即输、昨日迟到读写与草稿归属、跨年（2026-12-31 → 2027-01-01）、模拟休眠恢复与 CDP 时区切换（`America/New_York` → `Asia/Tokyo`），Mac 真实沙盒 WKWebView 亦验证今日状态落库一致。
- **R12-01（P1，通过）**　长篇技能滚至底部清空名称或 `SKILL.md` 正文后，校验错误自动滚入视野并聚焦对应输入框（保留 `--danger` 边框与焦点环，0 写入）；模拟保存或导出失败时粘性错误条保持在视野内（顶端 86 px，可命中），草稿与未保存状态完整保留。新增 `savingRef`、`exportingRef` 与 `errorSeq`，确保连续同类报错仍重新聚焦「重试保存」或「重试导出」，连击回车与鼠标仅触发一次重试；「取消编辑」清理残留错误态。深浅主题三档窗口集成复验及 Mac 真实 WKWebView（含原生 `AXSheet` 放弃确认）均通过。
- **R12-03（P2，通过）**　0 条有效书签及全重复且选择「保留现有书签」时隐藏联网与 AI 勾选框，展示可执行提示并在底栏提供「重新选择文件」直达入口；全重复在「保留现有书签」与「补全缺失信息」间反复切换时重置同意状态；部分重复切换策略时按钮、本机、联网及 AI 提示条数实时一致，SQLite 提交不外发被跳过条目；书签编辑器输入网址或切焦点零外网请求。集成 Playwright+SQLite（注：1120×720 下同时展开重复策略、联网与 AI 时弹窗正文在固定底栏上方多滚 1 行，属正常弹窗滚动）、Mac 沙盒 Powerbox `NSOpenPanel`（0/1/30/31 与混合重复）及 Windows CI（1/30/31 本地预览与取消）均通过。
- **R12-04（P3，通过）**　搜索栏按富余空间让渡宽度并为筛选控件补齐 `title` 悬停回退。选中「通用 Markdown」在 Playwright 860、900、960、1024、1120、1440 px × 深浅主题 12 组用例全部完整可见（下拉框宽 107 px，文字宽 86.3 px，余量 20.7 px，搜索框 ≥ 348 px，单行不换行、零溢出），并在 Mac 真实 WKWebView 860×600、1120×720、1440×900 深浅 6 组截图中核对固有尺寸 118 × 22、零截断。
- **双端原生、更新、资料保护与性能专项**　Windows 托管预览 [Run 50608960623](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623) 全绿，解锁第 13 步书签选择器与 5/5 `[readers]`；Mac 独立包与 MAS 预检包补齐内核沙盒状态、零应用侧沙盒拒绝日志、四路径退出草稿焦点恢复以及前台为计算器时的跨应用桌面提醒浮窗实证（见[原生测试记录](native.md)）。U1 慢网超时对照（187.34 s 完整收齐验签）、断流/429/缺长度/坏签/暂停续传与 D1/D2/R1/C02/C08 三版历史迁移、坏包拒绝、安全副本拦截、WAL 标签回滚、技能 PNG 逐字节一致及旧远程 HTTP 拦截均通过（见[升级与恢复记录](upgrade.md)）。浏览器 120–240 轮压测与 V8 快照差值关闭第 5 轮堆增长疑云，Mac 原生 4 进程采样补齐 WebKit 辅助进程内存缺口（见[长时运行](soak.md)与[启动及检索](startup.md)）。

## 本轮新发现问题与未关闭缺口

| 编号 | 优先级 | 观察与证据 | 再验要求 |
| --- | --- | --- | --- |
| R13-01 | P2 | `SkillsPage` 未做列表分批渲染。1,000 条技能挂载 33,135 个 DOM 节点（加载 676.9 ms，清筛选 482.6 / 606.3 ms）；5,000 条技能挂载 165,135 个 DOM 节点，加载冻结 2,965.0 ms，清筛选卡顿 2,549.8 / 3,070.7 ms。对比 `BookmarksPage` 已用 `BOOKMARK_CARD_BATCH_SIZE` 控制初始 DOM 在约 1,320 个节点。见[启动及检索](startup.md)。 | 参照书签页实现分批渲染或虚拟列表，在 1,000 与 5,000 条样本同环境复测加载、筛选与键盘焦点。 |
| R13-02 | P2 | `BookmarksPage.tsx:832` 中 `bookmarksByFolder` 按文件夹归组采用数组展开拷贝，5,000 条全未归类书签落入同一 `null` 键时呈 $O(N^2)$：加载 770.3 ms、清筛选 p95 179.3 ms，较同量分散于 20 个文件夹（392.9 / 49.0 ms）分别慢 96% 与 266%。见[启动及检索](startup.md)。 | 改为就地分组，同环境 5,000 条未归类样本复测加载与清筛选耗时回归至分目录基线。 |
| R13-03 | P3 | 懒加载分块同时打入两套 KaTeX：`index-EotaJ3DU.js`（276.1 kB，经 `rehype-katex@7.0.1` 引入 `katex@0.16.47`）与 `dictionaryShared-B4Lb2oDK.js`（264.7 kB，直接依赖 `katex@0.18.4`）。首开翻译、查词或划词同时加载两份（额外 609.4 kB JS）。见[启动及检索](startup.md)。 | 统一依赖至单一 KaTeX 版本，确认省去约 265 kB 原始 JS（约 79 kB gzip）且 Markdown、公式与翻译/查词渲染无回归。 |

除上表外，以下原生行为差异与未验证边界仍须在后续轮次或提审前如实关闭：

- **MAS 浮窗点击激活差异**　MAS 预检包因禁止使用私有 `NonactivatingPanel` / `_setPreventsActivation:`，改用公开 `orderFrontRegardless`。实测浮窗出现及 15 s 自动关闭均不抢夺前台计算器焦点，但手动点击浮窗关闭按钮 X 会按 AppKit 普通 `NSWindow` 规则激活方寸主应用（独立版点击关闭按钮 X 保持前台应用不变）。
- **双端真实系统与物理机缺口**　真实操作系统休眠唤醒与系统时区/夏令时变更（含跨日状态与额度提醒补报）未在 Mac 或 Windows 实机触发；物理 Windows 10/11 上的 W04（PowerToys ≥ 0.102.2933.0 离线验签、真机 OCR 与语言包缺失）、W02（断网缺 WebView2 静默安装）、中文输入法、高 DPI、Narrator 读屏、WebView2 升级/长稳与 4 项 Windows 公网 Rust 测试尚未实测；Mac 人工 VoiceOver 全流程、真实断网切换、`.app` 自覆盖重启安装、签名版真实钥匙串旧 HTTP 配置跨重启往返、多小时原生负载、MAS 沙盒活跃内存采样与 15,000 条磁盘 SQLite 冷启动均未验证。
- **商店与外部资质缺口**　本机仅有 Command Line Tools，无完整 Xcode；仍缺 Apple Developer 账号、显式 App ID、描述文件、正式 MAS 与 Developer ID 签名公证、`PrivacyInfo.xcprivacy`（含 `aws-lc-rs` 适用核查）、Microsoft Store Partner Center 主体、Authenticode 证书与版本化直链、第三方服务与素材商业集成/缓存授权（C04/C06）、公开隐私与支持网址（C03）、私密支持与 AI 内容举报处置流程（C11/W05）以及最终版商店截图与素材。

## 评分

| 维度 | 权重 | 得分 | 加权 | 扣分依据 |
| --- | ---: | ---: | ---: | --- |
| UI 视觉品质 | 20% | 96 | 19.20 | R12-01、R12-04 已在双主题与 Mac 真实 WKWebView 关闭；Windows 实机高 DPI 与 SimSun `<select>` 渲染未实测 −2，高对比度/放大及本轮全量 26 页矩阵未重拍 −2。 |
| 交互体验与操作效率 | 20% | 91 | 18.20 | R12-01、R12-02 交互缺陷已关闭；R13-01 5,000 条技能未分批冻结 2.97 s −3，双端读屏（VoiceOver/Narrator）走查与 Windows 中文输入法实机缺证 −4，MAS 浮窗点击关闭按钮 X 激活主应用 −2。 |
| 功能完整性与实用性 | 20% | 90 | 18.00 | R12-02、R12-03 及 U1/N1/D1/D2/R1 核心链路通过；物理 Windows [W04 识别引擎与语言包](../store/windows-ocr.md)缺实机证据 −5，真实 OS 休眠唤醒与系统时区变更未实测 −3，原生 `.app` 自覆盖重启更新与真实断网切换未实测 −2。 |
| 稳定性与性能 | 15% | 86 | 12.90 | R12-02 错日覆盖与延迟读写污染关闭，第 5 轮堆增长与第 10 轮 Mac WebKit 内存缺口关闭；新发现 R13-01 −5、R13-02 −3、R13-03 −1，Windows WebView2 长稳、Mac 多小时/休眠原生压测与 15,000 条磁盘冷启动仍缺证 −5。 |
| 安全与隐私 | 10% | 96 | 9.60 | C01、C02 双端及后端 8 组旧远程 HTTP 拦截与 MAS 零应用侧沙盒拒绝通过；签名版真实钥匙串旧 HTTP 跨重启往返未实测 −2，C03/C04 公开政策落地与 AI 举报处置流程未就绪 −2。 |
| 跨平台兼容性 | 5% | 86 | 4.30 | Windows 托管预览 [Run 50608960623](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623) 与 5/5 `[readers]` 全绿；物理 Windows 10/11 的 W04 −4、W02 断网 WebView2 −3、中文输入法/高 DPI/Narrator/升级长稳 −4，双端真实休眠时区、读屏及 Windows 4 项公网测试未跑 −3。 |
| 应用商店发布准备 | 10% | 62 | 6.20 | MAS 预检沙盒运行态与 Windows C01/C02 补证较上轮推进 +3；仍缺完整 Xcode、Apple 资质/正式签名/公证与 `PrivacyInfo.xcprivacy`（M06–M09）−8，MS Store 主体/Authenticode/直链与 W02（W01–W03）−12，第三方来源/字体/素材授权（C04、C06）−8，公开政策、私密支持、AI 举报流程与最终商店素材（C03、C11、W05）−10。 |
| **综合** | **100%** | — | **88.40** | **连续合格 0 轮，暂缓发布**（综合 88.40 < 95，应用商店发布准备 62 < 85，[发布检查](../../RELEASE_CHECKLIST.md)未完成）。 |

## 证据范围

- **集成构建与单测门禁**：仓库根目录 `npm run typecheck` 0 错误；`npm run test:run -- --maxWorkers=2` 70 个测试文件 778 项通过、0 失败、0 跳过（较第 12 轮基线 744 项新增 34 项）；`npm run build` 通过（7.94 s，保留既有 > 500 kB 分块提示）；本地 `cargo test --locked --manifest-path src-tauri/Cargo.toml` 162 项通过、0 失败、4 项跳过（4 项 `#[ignore]` 公网测试：`github_skill::tests::imports_academic_figure_repository_live`、`news::live_tests::fetches_the_default_feeds`、`papers::tests::live_arxiv`、`reset_alerts::tests::live_reset_feed`）。MAS 预检 `node scripts/mas-preflight.mjs test` 147 项通过、0 失败、4 项跳过（同上 4 项公网测试）。
- **远程 CI 门禁**：常规 `macos-latest` CI 在 `codex/product-quality`（[Run 50608957146](https://github.com/BIT-Penry/fangcun/actions/runs/50608957146)）与 `codex/windows`（[Run 50608960619](https://github.com/BIT-Penry/fangcun/actions/runs/50608960619)）均通过（前端 70 文件 778 项、类型、构建、Rust 162 项通过、4 项跳过）。Windows 托管预览 [Run 50608960623](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623) 全绿（46 张 PNG 零失败、5/5 `[readers]`、Rust 143 项通过、4 项跳过）。
- **集成浏览器与专项实证**：无头 Chrome 对新鲜 `dist/`（核对 `index-BbFndOnc.js` SHA-256）运行 9/9 组 Playwright + 内存 SQLite 复验，0 失败、0 页面或控制台错误、0 外部请求、0 未处理 IPC、0 横向溢出，并目视检查全部关键截图。双端原生与浮窗见[原生测试记录](native.md)，更新与资料保护见[升级与恢复记录](upgrade.md)及本机 `output/goal/round13-updater/REPORT.md`，长时压测与内存采样见[长时运行](soak.md)，启动、大库渲染与打包分析见[启动及检索](startup.md)及本机 `output/goal/round13-perf/REPORT.md`。

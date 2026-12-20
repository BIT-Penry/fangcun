# 方寸验收与提审检查

**尚未放行。** 以本轮源代码对应构建为准。旧版、模拟测试和 CI 编译不能代替真实安装验收。以下未勾选项均需补证或解决。优先级和进展见 [路线图](PRODUCT_ROADMAP.md)。

- [ ] 关闭所有 P0、P1，并复查遗留风险和新问题。
- [ ] 核心页面、编辑对话框、详情页、加载及异常状态均有实际运行和截图证据。
- [ ] 两种主题覆盖 860×600、1120×720、1440×900，键盘、焦点、放大、减少动态效果可用。
- [ ] 首页、书签、提示词、技能、搜索、15 项工具、提醒、设置与备份实际操作通过。核实可选联网服务的断网行为和授权。
- [ ] 前端单测、类型检查、构建、Rust 锁定构建和全量测试均通过，单列环境依赖测试、过滤及跳过项。
- [ ] Mac 独立签名测试包及 Windows x64 安装器分别安装、启动、操作和重启，保存证据。
- [ ] 在隔离测试资料上验证升级、原有资料一致、异常写入回滚、安全副本及恢复。正式升级前另做本机独立备份并核对恢复说明。
- [ ] 慢网、断流、超时、服务器限流、无长度、签名错误、重试、暂停及续传的后台与界面均通过。
- [ ] README、用户指南、发布说明、实拍产品图与候选版相符，保持现有正式下载链接。
- [ ] [商店检查](docs/store/README.md)、[授权和数据流](docs/store/services.md)、[隐私](docs/store/privacy.md)、[支持](docs/store/support.md)、[上架材料](docs/store/listing.md) 各自具备目标端证据。外部主体、账号、签名、授权和法律确认不得虚构。
- [ ] 至少连续两轮独立评审均无新增 P0、P1 或明显体验问题，且按下表达到标准。

## 可复核记录

| 环境与范围 | 结果 | 证据 |
| --- | --- | --- |
| macOS arm64，原始 0.5.2 隔离基线 | 构建、ad hoc 签名核对、独立数据库初始化通过 | output/playwright/quality/baseline/mac-build.log |
| 三类记录故障注入 | Cargo 集成 5 组通过，包含失败回滚、繁忙重试、附件和重复网址 | output/playwright/quality/round1/transactions.log |
| 更新链路 | 13 项常规测试及指定限速、公开包 Range 复验通过 | output/goal/updater/ 内 rust-tests.log、slow-comparison.log、github-range.log |
| 目录和批量导入 | 12 个中止后重开场景通过，Rust 定向 12 项通过 | [事务与查询](docs/qa/transactions-and-search.md) |
| 历史数据库、恢复与回退 | 合成库及安全副本共 17 个 SQLite 文件完整性和外键检查通过 | [隔离迁移和回退](docs/qa/upgrade.md) |
| 交互回归 | Chrome 前端模拟桌面通信，三种尺寸 30 张，取消保留、确认退出、导入预览无网络、保存失败留稿 | output/playwright/quality/core2 及 round2/core2.log |
| 默认原生构建测试 | 143 项通过，4 项联网测试另跑 | output/playwright/quality/round2/rust-default.log |
| 第二轮联网测试 | 4 项独立运行通过，覆盖公开更新包、资讯、arXiv 和额度公告，未使用私人内容 | output/playwright/quality/round2/rust-live.log |
| 第二轮前端与 Mac CI | 本地初次并行出现超时，原时限串行 530 项通过，远端常规并行、类型、构建和 Rust 验证通过 | output/playwright/quality/round2/frontend-serial.log，[Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50585448138) |
| 第二轮 Windows | 安装成功，桌面自动化在校对后关闭步骤中断，未达标 | [Windows CI](https://github.com/BIT-Penry/fangcun/actions/runs/50585448035)，output/playwright/quality/windows-50585448035 |
| 第三轮定向复验 | 首页离开和嵌套图片链接改动前 2 项失败，改后相关 16 项通过。缺少平台的首条公告改前漏报，改后监控 8 项通过 | output/playwright/quality/round3 下 before-nav.log、after-nav.log、before-monitor.log、monitor.log |
| Mac 告知清单 | 558 项，未找到许可文件的项目为 0，含 LobeHub 素材与精确 Git 修订 | output/goal/notices/aarch64-apple-darwin，仅文件检查 |
| Windows 告知清单 | 551 项，缺失 0，安装路径内的许可与随包资源哈希匹配 | output/goal/notices/windows-50585448035 |
| Mac 关闭保护与升级 | 原生删除取消、关闭取消、⌘Q、测试包资料沿用及备份解压验证 | [双端实机记录](docs/qa/native.md) |
| 第三轮 Rust | 144 项默认通过，4 项联网另跑通过。含 77,543,086 字节公开 GitHub 仓库压缩包 | output/playwright/quality/round3 下 rust-default.log 和 rust-live.log |
| 第三轮前端 | 全量 561 项通过，新增保存焦点、删除提示焦点两项失败。修复后相关 49 项通过。后续全量另记 | output/playwright/quality/round3 下 frontend.log、focus.log |
| 首页前端性能 | 受控浏览器中最近条目 p50 为 323.7 → 281.7 ms，首次 Markdown 23.4 → 65.8 ms | [前后测量及代价](docs/qa/startup.md) |
| 第四轮候选 bd0b60c | 类型、构建、前端 66 文件 576 项通过。常规并行 [Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50591324212) 通过。仍有 Vite 大分块警告 | output/playwright/quality/round4 下 final-type.log、final-build.log、final-tests.log |
| 第四轮界面 | 中间快照 26 页 × 两主题 × 三尺寸共 156 张。最终快照复查 52 张核心页面、52 个交互场景及 90 张操作截图 | output/playwright/quality/matrix4 和 [第 4 轮证据](docs/qa/review-04.md) |
| 第五轮设置、搜索与提示词 | 增补断言后 5 项失败，修正实现后 73 项通过。合成前端在三种窗口尺寸复验取消、确认、焦点恢复和举报搜索。共 27 张，无外部请求和横向溢出 | output/playwright/quality/round5 下 ux-before.log、ux-after2.log、ux2/ux.json |
| 第五轮关闭保护 | 主窗与浮窗分别确认，保存失败恢复保护。前端先失败 1 项，修正后 3 项通过，Rust 2 项通过 | output/playwright/quality/round5 下 native-before.log、native-after.log、native-rust.log |
| 第五轮候选 668ff3c | 类型、构建、前端 66 文件共 599 项通过，仍有大分块及 Node 存储警告。[Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50592704147) 通过 | output/playwright/quality/round5 下 final-type.log、final-build.log、final-tests.log |
| 第五轮 Rust | 默认 148 项通过，4 个公网测试另跑全过。沙盒预检配置 134 项通过，跳过同一组 4 项公网测试，未单独在该配置补跑 | output/playwright/quality/round5 下 rust.log、rust-live.log、mas-test.log |
| 第五轮界面 | 26 个前端页面、两种主题、三档窗口共 156 张。独立评审操作 69 个场景，发现 8 项问题 | output/playwright/quality/matrix5 和 [复现步骤](docs/qa/review-05.md) |
| 第六轮提醒与设置 | 改前 4 项提醒测试失败。修复后合并新增定位、设置和首页等测试，两个模块 72 项通过。Rust 弹窗路由 2 项通过 | output/playwright/quality/round6 下 alerts-before.log、joint.log、popup.log |
| 第六轮首页 | 未定预告不再借用发布日期，静音状态和跨年时间已复查。9 组视口与主题、64 张截图 | output/playwright/quality/visual5/audit.md，合成数据 |
| 第五轮持续操作 | 2 组界面循环及 1 组 1.5 万条数据检索，合计 360 轮。检索含开关窗口 p50/p95 为 225/309 ms。浅色后 60 轮回收后 JS 堆增加 0.895 MiB，未排除长期增长 | [范围与限制](docs/qa/soak.md) |
| 第六轮候选 e115235 | 67 个文件 619 项通过，类型及生产构建通过。[Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50593950614) 通过。保留 Vite 大分块、Node 存储警告 | output/playwright/quality/round6 下 final-tests.log、final-build.log、final-type.log |
| 第六轮 Rust | 常规 149 项、沙盒 135 项通过，各跳过 4 项联网测试。常规单独补跑首次 3/4，arXiv 条目联合断言失败，原样再跑 1/1 通过。未保留首次响应，原因未定，沙盒未另跑联网 | round6 下 rust.log、mas-test.log、rust-live.log 及 arxiv/diagnosis.md |
| 第六轮界面 | 156 张、两主题三尺寸，独立评审 96 个场景、169 张截图。另复验设置搜索 27 张，更新状态 7 张，查看通知、翻译、文件夹和单词本的故障恢复 | output/playwright/quality 下 matrix6、round6/ux、round6/updates、round6/recheck、native6 和 [独立评审](docs/qa/review-06.md) |
| 第六轮 Mac 实机 | 旧库测试书签、公开公告、双窗草稿、清空取消、退出、测试浮窗通过。商店预检版用旧的独立样本验证入口隔离和保存 ZIP 后重选取消 | [原生记录](docs/qa/native.md)和[商店预检](docs/store/preflight.md) |
| 第七轮提醒 | 5 项新断言先失败，修复后合计 23 项通过。模拟重复公告、失效、键盘焦点、未保存提醒偏好与跨时刻更新 | output/playwright/quality/round7 下 before2.log、after.log、alerts |
| 第六轮 Windows | 安装、取消关闭、文字校对与复制、创建书签通过。测试未展开更多菜单。Rust 129 项通过，跳过公网 4 项 | [运行日志](https://github.com/BIT-Penry/fangcun/actions/runs/50593950612) |
| 第七轮 8296bd9 | 类型检查和构建成功，前端 67 文件 642 项全过。Rust 153 项通过，默认跳过的公网 4 项另跑全过。商店配置 139 项通过，公网 4 项跳过。前端仍有大分块告警，Rust 改动文件格式通过，全仓既有格式差异未重排 | output/playwright/quality/round7 下 final-*.log、rust*.log、mas-test.log |
| 第七轮界面与原生 | 26 页 × 3 种窗口 × 2 种主题共 156 张，查看六张拼图。独立评审另测 86 个场景。Mac 双按钮关闭提示按 Esc 无反应，回车可以保留内容 | output/playwright/quality/matrix7、[安装记录](docs/qa/native.md)、[独立报告](docs/qa/review-07.md) |
| 第七轮 Windows | 已安装并验证书签保存、删除取消、重开，Edge 网页以及三种 PDF 划词样本通过。Chrome 网页窗口等待超时，未放行 | [运行记录](https://github.com/BIT-Penry/fangcun/actions/runs/50595332218)、[原生验证](docs/qa/native.md) |
| 第八轮 f353885 | 67 文件 647 项前端通过，Rust 153 项通过，4 项公网另跑通过。预检配置 139 项通过，跳过 4 项公网。26 页 × 6 组合计 156 张，另查 16 张专项截图 | output/playwright/quality 下 matrix8、round8、[评审](docs/qa/review-08.md) |
| 第八轮原生 | Mac 关闭、退出及放弃，沙盒内三档导入预览与自定义地址校验。首页文件选择未通过，页内按钮可用。预检包 558 条声明覆盖 405 个 Cargo 依赖 | [原生记录](docs/qa/native.md)、round8 下 mas-build.log、mas-audit.log |
| 第九轮 0b49f83 | 通过类型检查、生产构建、69 文件 668 项前端。普通 Rust 160 项及预检 145 项通过，两种配置各自跳过的 4 项公网均另跑通过。预检补跑首次漏传渠道配置，构建保护拒绝，补齐后通过 | output/playwright/quality/round9 下 final-*.log、rust*.log、mas-test.log、mas-live-retry.log |
| 第九轮界面 | 三尺寸两主题共 156 张，逐组查看拼图。删除、图标、暂停及 Windows 前端模拟共 32 张。注入模拟脚本在空白过渡页读存储报错，限定仅注入应用页面后原检查重跑通过 | matrix9、round9 下 dist-screens、isolated-w.log、favicons，另有独立[58 张截图复核](docs/qa/review-09.md) |
| 第九轮双端 CI | [Mac](https://github.com/BIT-Penry/fangcun/actions/runs/50596979659) 通过。[Windows](https://github.com/BIT-Penry/fangcun/actions/runs/50596979643) 安装、重开、141 项 Rust 通过，跳过 4 项公网。自动化未能可靠定位系统选图框取消按钮，整项失败 | output/playwright/quality/windows-50596979643，[原生测试](docs/qa/native.md) |
| 第十轮 d6ed4d0 | 类型、生产构建、69 文件 688 项前端通过。默认 Rust 161 项，预检 146 项，两侧各 4 项公网另跑通过。前端结束后外层脚本给 zsh 只读变量赋值失败。独立 [Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50598302195) 通过 | output/playwright/quality/round10，详见 [评审](docs/qa/review-10.md) |
| 第十轮界面 | 三尺寸两主题查看 156 张缩略图，另测书签接收方、提示词、OCR 光标及图标。独立评审 45 个场景、64 张截图。预检包首页与设置入口均能打开一次系统导入框 | matrix10、round10/recipient、[原生测试](docs/qa/native.md) |
| 第十一轮本机 Rust | 默认 162 项、预检 147 项通过，分别另跑 4 项公网。默认 4 项通过，预检首次 3 项通过，arXiv 临时降级到空日刊，原用例独立补跑通过。保留首轮失败和原断言 | output/playwright/quality/round11 下 rust.log、mas-test.log、rust-live.log、mas-live.log、mas-arxiv-retry.log |
| 第十一轮前端 | 类型检查、生产构建、70 文件 730 项通过。Vite 仍有分块提示，Node 提示 localstorage-file 路径。两项提示均保留 | output/playwright/quality/round11 下 final-type.log、final-build.log、final-tests.log |
| 第十一轮数据往返 | 根层与分类各一万条核对通过。技能封面模拟 22 项，含真实图片解码。文件面板与写入为模拟 | round11/export、round11/cover |
| 第十轮 Windows | [安装、许可、WebView2 和 142 项 Rust 测试通过](https://github.com/BIT-Penry/fangcun/actions/runs/50598302192)，跳过 4 项公网。第 13 步文件选择器自动化未过，6 张图中未见书签预览 | windows-50598302192、[原生检查](docs/qa/native.md) |
| 第十一轮界面与预检 20216ba | 三尺寸两主题 156 张，逐组查看缩略图，另有[独立 76 场景与 115 张图](docs/qa/review-11.md)。Mac 沙盒 31 条取消恢复焦点，提醒两次成功反馈，实际副窗口与后台行为仍待验 | matrix11、round11/mas-audit.log、[原生检查](docs/qa/native.md)、[预检记录](docs/store/preflight.md) |
| 第十轮原生资源基线 | 空闲 908.8 秒，原生主进程 181 个样本，RSS 中位数 28.19 MiB。未包含 WebKit，不足以证明整体长期稳定 | [资源采样](docs/qa/soak.md) |
| 第十二轮评审 256ed74 | 前端 70 文件 744 项、类型与构建通过，独立评审 11 组脚本 78 场景 123 张整窗图，发现 P0 R12-02 与 R12-01/03/04。常规 [Mac CI](https://github.com/BIT-Penry/fangcun/actions/runs/50601294444) 通过；Windows 预览 [50599826221](https://github.com/BIT-Penry/fangcun/actions/runs/50599826221) 与 [50601294442](https://github.com/BIT-Penry/fangcun/actions/runs/50601294442) 因 UIA2 将文件框降级为 50033 在第 13 步中止（Rust 143 项通过、4 项跳过） | [第 12 轮评审](docs/qa/review-12.md)、[原生记录](docs/qa/native.md) |
| 第十三轮集成门禁 816995f / 78eed58 | `npm run typecheck` 0 错误，前端 70 文件 778 项通过（+34），生产构建通过（`index-BbFndOnc.js` 828.73 kB，保留 > 500 kB 提示），默认 Rust 162 项通过、4 项公网跳过。双分支常规 CI [50608957146](https://github.com/BIT-Penry/fangcun/actions/runs/50608957146) 与 [50608960619](https://github.com/BIT-Penry/fangcun/actions/runs/50608960619) 全绿。集成 Playwright+SQLite 9/9 套件复验 R12-01..04 全部通过 | [第 13 轮评审](docs/qa/review-13.md) |
| 第十三轮 Windows 托管预览 | [50607220702](https://github.com/BIT-Penry/fangcun/actions/runs/50607220702) 确认 Win32 回退编译通过，但在文字识别粘贴焦点竞态中止；加固后 [50608960623](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623) 全绿（551 许可零缺失、第 13 步 46 张 PNG 零失败、1/30/31 书签导入、C01/C02、桌面浮窗、5/5 `[readers]`、Rust 143 项通过、4 项跳过）。物理 Win 10/11 的 W04/W02/IME/高 DPI/读屏待验 | [原生记录](docs/qa/native.md) |
| 第十三轮 Mac 原生与 MAS 预检 | MAS 预检（Rust 147 项通过、4 项公网跳过）实测内核 `sandbox_check == 1`、零应用侧沙盒拒绝、无站外更新与私有面板；独立与预检包验证 WKWebView R12-01..04、Dock/⌘Q/⌘W/红灯焦点返回、前台计算器下真实跨应用桌面浮窗、去重、静音、实遇 429 退避与坏缓存恢复。真实休眠/时区、VoiceOver 与正式签名待验 | [原生记录](docs/qa/native.md) |
| 第十三轮更新与资料保护 | Rust 定向 95/95、前端 11 文件 111/111 及恢复专项 1/1 通过；U1 实测 187.34 s 超时阈值、断流/429/缺长度/坏签/暂停续传/安装失败重试与文案审计；D1/D2/R1/C02/C08 通过三版迁移、17 类坏包拒绝、安全副本损坏拦截、28 份只读库校验、WAL 回滚、技能 PNG 逐字节保真与旧远程 HTTP 拦截 | [升级与恢复记录](docs/qa/upgrade.md)、`output/goal/round13-updater/REPORT.md` |
| 第十三轮长稳与性能 | 120–240 轮浏览器压测与 V8 快照差值证明第 5 轮堆增长属有界 JIT 与 Blink 缓存（应用侧泄漏 0 B）；Mac 实测主进程 + WebKit 3 辅助进程空闲 111.12 / 105.17 MiB、活跃 284.70 MiB、静置 30 s 回收至 174.71 MiB；新发现 R13-01（`SkillsPage` 5k 未分批 2.97 s）、R13-02（`BookmarksPage:832` 未归类 $O(N^2)$）与 R13-03（重复 KaTeX） | [长时运行](docs/qa/soak.md)、[启动与检索](docs/qa/startup.md)、`output/goal/round13-perf/REPORT.md` |
| 第十四轮性能与打包优化 aefe55f | 本机与双分支常规 CI（[50630517594](https://github.com/BIT-Penry/fangcun/actions/runs/50630517594)、[50630519868](https://github.com/BIT-Penry/fangcun/actions/runs/50630519868)）通过 `pnpm install --frozen-lockfile`、前端仓库 70 文件 791 项（本机另含未跟踪 `u1_frontend_recovery.test.tsx` 共 71/792）、类型、构建、Mac 许可 557 项零缺失与 Rust 162/4；Windows 预览 [50630519820](https://github.com/BIT-Penry/fangcun/actions/runs/50630519820) 全绿（`--frozen-lockfile`、550 许可零缺失仅单份 `katex@0.18.4`、NSIS 安装、Step 13 46 张 PNG 零失败、5/5 `[readers]`、Rust 143/4）；Mac 真实 WKWebView 抽检 4 页面 × 双主题 KaTeX 0.18.4 及 5,000 技能（313.7 ms）/ 5,000 未归类书签（链接 337.4 ms、目录 262.7 ms）顺滑滚动通过；同环境基准关闭 R13-01..03。Windows WebView2 5k/KaTeX 实机渲染待补测 | [第 14 轮评审](docs/qa/review-14.md)、[原生记录](docs/qa/native.md)、[启动与检索](docs/qa/startup.md)、`output/goal/round14-perf/bench-results/bench-round14.json` |

## 独立评审门槛

各项满分 100。每项必须给出截图、可复现问题或测试记录，标明扣分原因。未验证的能力不得推定通过。加权分至少 95，每项至少 85，分数不能抵消阻断项。

| 轮次 | 视觉 20% | 交互 20% | 功能 20% | 稳定 15% | 隐私 10% | 跨平台 5% | 提审 10% | 加权与结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [1](docs/qa/review-01.md) | 85 | 74 | 77 | 60 | 74 | 60 | 40 | 70.6，未通过 |
| [2](docs/qa/review-02.md) | 91 | 78 | 83 | 63 | 72 | 63 | 52 | 75.4，未通过 |
| [3](docs/qa/review-03.md) | 91 | 76 | 82 | 67 | 81 | 70 | 54 | 76.85，未通过 |
| [4](docs/qa/review-04.md) | 93 | 82 | 84 | 74 | 83 | 74 | 55 | 80.40，未通过 |
| [5](docs/qa/review-05.md) | 94 | 83 | 85 | 79 | 85 | 74 | 56 | 82.05，未通过 |
| [6](docs/qa/review-06.md) | 93 | 87 | 86 | 87 | 80 | 74 | 56 | 83.55，未通过 |
| [7](docs/qa/review-07.md) | 95 | 90 | 92 | 94 | 89 | 79 | 56 | 87.95，未通过 |
| [8](docs/qa/review-08.md) | 95 | 91 | 90 | 89 | 82 | 87 | 59 | 87.00，未通过 |
| [9](docs/qa/review-09.md) | 97 | 93 | 95 | 94 | 89 | 86 | 59 | 90.20，未通过 |
| [10](docs/qa/review-10.md) | 95 | 88 | 83 | 84 | 89 | 82 | 59 | 84.70，未通过 |
| [11](docs/qa/review-11.md) | 92 | 88 | 89 | 89 | 94 | 82 | 59 | 86.55，未通过 |
| [12](docs/qa/review-12.md) | 93 | 89 | 82 | 79 | 94 | 82 | 59 | 84.05，未通过 |
| [13](docs/qa/review-13.md) | 96 | 91 | 90 | 86 | 96 | 86 | 62 | 88.40，未通过 |
| [14](docs/qa/review-14.md) | 97 | 93 | 90 | 94 | 96 | 86 | 62 | 90.20，未通过 |

只有经明确授权才可正式提交商店或发布新版。验收未完成前保留回退与排查证据，完成后清理本轮可再生临时副本并复核。

# 方寸 Fangcun · 第 13 轮开发交接

**交接快照为 2026 年 12 月 20 日 16:25（北京时间）。** 第 12 轮独立评审得分 **84.05 / 100**，第 13 轮已部分实现，尚未全量回归或评分。产品暂缓发布。原 Codex Goal 已暂停。

## 给 Gemini 的接手任务

请接手 GitHub 开发分支，优先解决首页跨日可能覆盖记录的问题，再检查 Windows 安装回归，最后收尾技能和书签改动。沿用已有调研、测试和复现脚本，按改动范围验证，避免重复从第一轮开始审计。每次汇报列出已解决问题、测试证据、未验证项和下一步。不要发布新版。

项目是本地优先的桌面效率工具，使用 Tauri、Rust、React、TypeScript 和 SQLite。目标是具备 Mac App Store 提审条件，同时保持 Windows 完整可用。公开版本为 v0.5.2。

| 位置 | 交接信息 |
| --- | --- |
| GitHub | [BIT-Penry/fangcun](https://github.com/BIT-Penry/fangcun) |
| 交接开发分支 | [codex/product-quality](https://github.com/BIT-Penry/fangcun/tree/codex/product-quality) |
| 第 13 轮改动前的对照提交 | [256ed74](https://github.com/BIT-Penry/fangcun/commit/256ed742886058f4bebf7043a22c2f3dab478fcf) |
| 获准的免费 CI 分支 | `codex/windows`，仅测试，不发布 Release |
| 第 13 轮 | 分支包含阶段性代码、测试、评审文档与预览图。测试输出、回退包与本机资料未上传 |

**新环境**可在空目录中执行以下命令。已有工作区请先检查当前分支和未提交改动，不要覆盖用户文件。

```sh
git clone --branch codex/product-quality https://github.com/BIT-Penry/fangcun.git fangcun-handoff
cd fangcun-handoff
```

在仓库根目录核对分支及第 13 轮改动。

```sh
git status --short --branch
git log -1 --oneline
git diff --stat 256ed74..HEAD
git ls-files --others --exclude-standard
```

核对 `src/features/home/useDailyStatus.ts`、`src/features/skills/skillValidation.ts` 和 `docs/qa/review-12.md` 均存在。保留未提交工作，不要执行 `git reset --hard`、`git clean`、覆盖式检出或整目录替换。下文文件路径均相对项目根目录。

## 1. 第 13 轮优先处理的四项问题

### P0 · R12-02 首页跨午夜可能覆盖昨天的「今日状态」

**已复现的旧版行为**　首页保持打开，23:59:57 选择「调策略」，次日 00:01:07 不离页选择「专注开发」。页面标题已切到新日期，SQLite 却只有昨日一行且内容变为「专注开发」，重进首页今日为空。深浅主题均复现。另有昨日慢读取或慢写入完成后将今日界面替换为昨日内容的问题。

**本地修复进度**　新增按日期管理草稿、跨日刷新和写入排序的逻辑。首页定向测试 25/25 通过，已有跨日及乱序浏览器记录。真实系统休眠、时区变化及以下风险尚未验收。

**第一件事是补一条回归测试。** 今日数据库已有文字，故意延迟 `getStatus(today)`，在读取返回前只点击表情。当前 `chooseEmoji` 使用 `days[day]?.words ?? ""`，有把尚未读回的文字写成空串的风险。这是代码检查发现的待复现风险。还应覆盖读取失败后点击、切日后立即输入文字、旧写入迟到三种情况。

验收要求：

- 首次操作只改目标日期和用户实际编辑的字段，保留今日已经存储的其他字段。读取失败时保留操作并允许重试，不能将未知值当作空记录写回。
- 昨日草稿显示归属日期，可明确保存或重试。昨日请求晚到不会覆盖今日界面。
- 核对 SQLite 两天的实际行，再重新打开首页比对。覆盖跨年、休眠唤醒、时区变化。模拟事件和真实系统测试分别记录。

代码在 [useDailyStatus.ts](src/features/home/useDailyStatus.ts)、[HomePage.tsx](src/features/home/HomePage.tsx)、[HomePage.test.tsx](src/features/home/HomePage.test.tsx)。原始复现见 `output/playwright/quality/review12-independent/` 的 `d.mjs`、`m.mjs`、`v.mjs`，本轮记录见 `output/playwright/quality/round13/day/`。复用脚本前核对它所加载的构建目录，避免对旧包做修复验收。

### P1 · R12-01 技能保存和导出失败时看不到原因

编辑长篇技能，滚至页底，清空名称或正文，点击固定操作栏的「保存更改」。旧版错误消息在视野外，模拟保存和导出失败也有相同问题。

**已做**　本地新增字段校验、自动定位和聚焦、操作附近的错误反馈与重试。相关定向测试 168 项通过，三种窗口下 15 个检查场景已有记录。

**待验**　保留原始草稿，失败后键盘能直接修正或重试，重试只提交一次。复查深色、浅色和原生窗口。代码在 [SkillDetailPage.tsx](src/features/skills/SkillDetailPage.tsx)、[skillValidation.ts](src/features/skills/skillValidation.ts)、[SkillsRepository.ts](src/features/skills/SkillsRepository.ts) 和 [styles.css](src/styles.css)。证据见 `output/playwright/quality/round13/skills/`。

### P2 · R12-03 书签导入预览数量与实际操作不一致

有效链接为零或全部重复且选择跳过时，旧版仍显示联网补全选项。部分重复时显示的总数可能高于实际处理数。没有证据表明空导入已产生网络请求。

**已做**　本地已应用修复，隔离测试 59 项、浏览器检查 36 个场景通过。**待验**　在当前集成版本切换重复处理策略，核对显示数、发送范围、实际提交条数和零条提示。零条时不展示处理选项，允许重新选文件。

代码在 [BookmarksPage.tsx](src/features/bookmarks/BookmarksPage.tsx) 和 [BookmarksPage.test.tsx](src/features/bookmarks/BookmarksPage.test.tsx)。证据见 `output/playwright/quality/round12/folders/r13/`，不要重复应用其中的补丁。

### P3 · R12-04 技能平台筛选值截断

默认筛选已改善。选中「通用 Markdown」后，窗口宽 860、900、960、1024、1120 像素时仍只见「通用 Mark…」，1440 可显示全名。检查 [skills.css](src/features/skills/skills.css)，优先利用搜索框富余空间，保留搜索、筛选及键盘操作可用性。修改后实际运行并查看截图。

## 2. 双平台与发布前待验事项

### 先查 Windows CI

交接时 [Windows 安装验证](https://github.com/BIT-Penry/fangcun/actions/runs/50601294442) 和 [常规 CI](https://github.com/BIT-Penry/fangcun/actions/runs/50601294444) 均在运行，结果以链接为准。这两次任务都只覆盖已提交的 `256ed74`，不含第 13 轮本地修改。

[上一次 Windows 任务](https://github.com/BIT-Penry/fangcun/actions/runs/50599826221) 已完成 NSIS 安装、WebView2、许可和部分校对检查。Rust 143 项通过，4 项公网测试跳过。第 13 步在系统文件框中报 `File name host=True, file name edits=0`。自动化未定位到输入控件，尚不能判断用户手动选择文件是否故障。最新 [验证脚本](scripts/windows-product-fixture.ps1) 已兼容可写组合框与内部编辑框，继续核对实际结果，保留进程、窗口、路径回读和按钮校验。

| 项目 | 还需验证的用户行为 |
| --- | --- |
| Windows 原生操作 | 书签 1、30、31 条导入及取消，窗口关闭与重启，中文输入法、光标、高 DPI、键盘、读屏。使用已安装的本地 PowerToys 测 OCR 回填、语言缺失及无引擎时的粘贴校对 |
| 更新失败恢复 | 原用户首次下载失败缺少错误日志，原因未定。旧版存在 3 分钟总超时限制。候选版已有进度、重试、暂停、本次运行内续传和验签。实测慢网、断流、429、无长度、签名错误、安装失败及恢复。勿承诺重启后续传 |
| AI 额度提醒 | Codex、Gemini（Antigravity）、Claude Code 公开重置公告及预计时间须与个人剩余额度区分。测前台弹窗、切换应用后浮窗是否可见且不抢焦点、休眠补报、去重、静音、缓存、断网恢复。Mac 预检包已有主窗反馈，后台浮窗仍缺完整实见证据 |
| 资料保护 | 隔离验证升级、坏备份、标签关联失败回滚、技能图片附件、退出时未保存的草稿、旧远程 HTTP 配置重启后仍保留且禁止发送。恢复后对照数据库、附件和原始数据 |
| 稳定性与性能 | 双端长时运行、WebView 内存、后台任务、请求取消、大库搜索和首页启动。构建有超过 500 kB 分块提示。优化前后用同环境同数据测量，避免仅为消除提示拆包 |
| 商店与发行 | Mac 沙盒、文件权限、全局快捷键、划词、辅助功能、商店包禁用站外更新、正式签名及发行验证。Windows 发行主体、渠道及签名。补齐素材和外部服务授权、许可证、公开隐私政策、私密支持渠道、真实商店截图和文案 |

商店准备按 [合规矩阵](docs/store/README.md) 区分已满足、需整改、需外部资质、暂无法验证。正式开发者身份、证书、授权等缺口如实保留，继续完成不依赖它们的工作。

## 3. 保持现有产品和隐私约定

- 延续东方水墨、留白、中文宋体、英文 Times New Roman。保持桌面信息密度，避免无意义的卡片和装饰。重要界面改动须实际运行、查看截图、检查焦点及键盘。深浅主题覆盖 860×600、1120×720、1440×900。
- 默认本机导入书签。网页访问、AI 补全分别明确选择。仅输入网址或切换焦点不请求网站。旧远程网站图标、技能及公式远程插图均需主动点选才加载，保留原记录。
- 远程 AI 仅允许 HTTPS，保留回环 HTTP。旧配置保留。书签 AI 只发送域名、标题、简介和正文片段，发送前核对服务。访问原站与本地保存仍可使用完整网址。
- 技能校正、简介和标签生成发送前展示范围与接收服务。取消或切换服务后停止尚未发出的请求，关闭 GitHub 导入后不再发起新的保存。翻译背景默认留空，保留用户已有设置。
- Windows 本地 PowerToys OCR 仅在用户明确点选时调用，不自动安装、不上传图片，保留粘贴校对。

## 4. 验证与交付

先运行覆盖当前改动的定向测试，再跑集成回归。以下命令在仓库根目录执行，沿用已有依赖。原生测试另需对应系统环境。

```sh
npm run test:run -- src/features/home/HomePage.test.tsx
npm run test:run -- src/features/skills/SkillDetailPage.test.tsx src/features/bookmarks/BookmarksPage.test.tsx
npm run typecheck
npm run test:run -- --maxWorkers=2
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

第 12 轮基线为前端 70 个文件、744 项测试通过，类型检查和构建通过。第 13 轮交接前再次执行类型检查及以上三个前端测试文件，111 项通过。定向结果不能与基线相加，也不能替代完整验收。使用隔离合成数据，区分浏览器模拟、真实系统安装及 CI 证据。列明所有跳过、失败和无法验证的测试。不要删除测试、放宽校验或隐藏错误。

| 独立评审维度 | 权重 | 第 12 轮 |
| --- | ---: | ---: |
| UI 视觉品质 | 20% | 93 |
| 交互体验与操作效率 | 20% | 89 |
| 功能完整性与实用性 | 20% | 82 |
| 稳定性与性能 | 15% | 79 |
| 安全与隐私 | 10% | 94 |
| 跨平台兼容性 | 5% | 82 |
| 应用商店发布准备 | 10% | 59 |
| **综合** | **100%** | **84.05** |

**放行条件**　综合分至少 95，单项至少 85。连续两轮独立评审无新增 P0、P1 或明显体验问题，当前连续合格 0 轮。每项扣分须有复现、测试或截图依据。还须满足 [发布验收清单](RELEASE_CHECKLIST.md) 全部 11 项，包括双端安装、升级资料完整、异常恢复、核心页面实测、用户文档和提审材料。分数不能替代验收。

**权限边界**　遵守用户及项目 AGENTS.md。仅开展常规可逆优化和获准的免费 CI。删除或不可逆修改用户资料、付费、改变账号鉴权或隐私边界、改数据库结构或重要公共接口、移除核心功能、正式商店提交、对外发版或重大部署前必须另获明确授权。升级前分别备份应用、资料及回退所需配置，核实完整性并记录恢复方法。双端验收未完成前保留备份，不替换正式安装，不清理回退点。

## 5. 最少阅读路径

1. [第 12 轮评审](docs/qa/review-12.md) 有原始复现、扣分和截图索引。先读它和开发分支相对 `256ed74` 的差异。
2. [产品路线图](PRODUCT_ROADMAP.md) 和 [发布清单](RELEASE_CHECKLIST.md) 记录历史进展，部分内容仅到第 11 轮，接手后补录第 12、13 轮。
3. 按任务查阅 [原生验收](docs/qa/native.md)、[升级](docs/qa/upgrade.md)、[长时运行](docs/qa/soak.md)、[启动](docs/qa/startup.md)、[事务与搜索](docs/qa/transactions-and-search.md)、[Windows OCR](docs/store/windows-ocr.md)。
4. 发版准备时对照 [产品调研](docs/product-research.md)、[使用指南](docs/usage.md)、[候选发布说明](docs/releases/next.md)、[服务授权](docs/store/services.md)、[隐私](docs/store/privacy.md)、[用户支持](docs/store/support.md)、[商店材料](docs/store/listing.md)。保持 README 正式版下载链接，区分候选功能。
5. 原开发机的 `output/playwright/quality/` 和 `output/goal/mac-quality/` 未随 Git 同步。在新环境请按文档的复现步骤验证，区分历史记录和本次实测。不要上传用户资料、数据库、密钥或回退包。

**建议首次回报**　只需说明当前工作区是否完整、跨日首次操作是否复现及修复证据、最新 Windows CI 到了哪一步、尚存哪些阻塞。随后按优先级继续，避免重复全量调研。

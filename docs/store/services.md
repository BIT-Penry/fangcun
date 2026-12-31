# 数据流与第三方使用依据

核对基线为 v0.5.2。第 9 轮补充了候选版网站图标和 Windows 可选识别的数据流。下表把外发行为、服务使用权、内容再利用权分开核对。正式版需以实际渠道和最终包重新确认。未请求任何第三方授权，未使用用户密钥测试。

## 可以确定的范围

| 功能与代码 | 触发及交换内容 | 许可与限制 | 待完成的核验 |
| --- | --- | --- | --- |
| [论文追踪](../../src-tauri/src/papers.rs) | 有订阅后进入论文模块会更新到期内容，亦可手动刷新。向 arXiv API 发送检索式，失败时可能按分类改查 Atom，无匹配时可能扩展相关词。 | [arXiv API 条款](https://info.arxiv.org/help/api/tou.html) 允许按 CC0 使用描述性元数据，包括标题与摘要。传统 API 和 RSS 合计每 3 秒至多一次，限制为单个连接，受同一主体控制的机器合并计算。 | 代码共用异步互斥锁、间隔与重试等待，须复核多进程冲突。仅展示来源与元数据并链接原文。不能据此再分发论文全文或宣称 arXiv 背书。 |
| [IP 纯净度](../../src-tauri/src/ip_reputation.rs) | 点击检测后，固定向 IPLogs 请求本机出口的 fast 模式。返回内容包含公网 IP、可能的城市、网络和评估结果。用户另行打开 IP.SB 时由浏览器访问。 | [使用条款](https://iplogs.com/terms) 允许按限制使用结果，禁止无书面协议的付费转售或重新包装。[隐私政策](https://iplogs.com/privacy) 说明访问日志保留 30 天，部分服务器地址另有保留规则。 | 验证限流、计费边界、显式提示和现行使用限制。核实位置推断、日志、第三方数据披露，以及该功能与本地隐私承诺是否一致。 |
| [导入技能](../../src-tauri/src/github_skill.rs) | 向 GitHub 的原文或归档服务请求公开仓库、分支及文件。作为本地资料预览与导出。 | [GitHub 服务条款](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) 及每个仓库的独立许可适用。公开可读仅说明可访问性。 | 不把第三方技能随安装包分发。核验导入不会执行脚本或改变应用能力，确认外部资源与导出范围。无许可的样例不用作展示或宣传。 |
| [更新](../../src-tauri/src/updates.rs)与[用户反馈](../../src/features/settings/SettingsPage.tsx) | 站外 Mac 版默认每日启动检查一次，手动检查/下载时访问 GitHub 的发行清单、版本接口和下载服务。提交公开问题由用户在浏览器操作。 | 当前项目 [MIT 许可](../../LICENSE) 适用于项目代码。Apple [审核指南 2.4.5](https://developer.apple.com/app-store/review/guidelines/) 规定商店版更新渠道。 | 商店 Mac 包须移除外部更新路径。报告页面避免预填原文、网址、日志或用户资料。测试关闭检查后不再发起自动更新请求。 |

## 缺少商业集成依据或处理条款

| 功能与代码 | 触发及交换内容 | 尚需哪些证据 |
| --- | --- | --- |
| [有道极速翻译与查词](../../src-tauri/src/ai_service/translation.rs) | 极速翻译发送原文，极速查词发送查询词。即时浮条可能先对服务地址预热连接，预热请求不含选区。 | 当前调用 `dict.youdao.com/jsonapi_s`。[有道智云公开文档](https://ai.youdao.com/DOCSIRMA/html/trans/api/wbfy/index.html) 描述的则是需应用凭据的 `openapi.youdao.com/api`。需核实现用接口的使用权、调用频率、词典内容展示、缓存和隐私条款。变更端点、引入付费或改变鉴权须另获授权。 |
| [额度提醒](../../src-tauri/src/reset_monitor.rs) | 用户手动检查或开启自动检查后访问 [事件接口代码](../../src-tauri/src/reset_alerts.rs) 指定的 AI 哨兵公开列表。每 5 分钟自动检查，平台筛选与静音在本机处理。无需读取个人账户额度。用户打开原帖时再访问外部网站。 | [AI 哨兵介绍](https://airesetalert.com/about/) 说明数据来源和联系途径，未在该页确认开放的再分发许可。需核实 API 访问频率、摘要与来源链接展示、历史缓存、商标和归属，保留许可凭据。勿将预计时间承诺为个人重置时间。 |
| [网速测量](../../src-tauri/src/speed_test.rs) | 用户启动后访问 Cloudflare 的 `__down` 与 `__up`，上传测试字节，消耗实际流量。 | [Cloudflare Speed Test](https://speed.cloudflare.com/) 说明 IP、网络运营商、粗略地理位置及匿名统计处理。确认原始测速端点嵌入第三方桌面应用的许可、频率及适用数据处理条件。[组件源码许可](https://github.com/cloudflare/speedtest/blob/main/LICENSE) 不能单独证明这一点。 |
| [简报](../../src/features/news/sources.ts) | 选择手动更新或开启自动刷新后访问下表中的来源。启用[模型摘要](../../src-tauri/src/news.rs)时发送候选报道的序号、标题、来源、主题、最多 360 字符的导语和筛选要求。 | 核实每个来源的订阅、摘录、本机缓存、AI 处理和分发区域。明确展示文章来源并链接原站。单独确认应用商店对外部内容、适龄和地区资质的要求。 |
| [单条书签](../../src/features/bookmarks/BookmarkEditor.tsx) | v0.5.2 网址失焦可能读取网页。候选版输入和切换字段不触发网页读取。选择联网读取或更新网页信息时访问网站及重定向目标。v0.5.2 单条 AI 补全可能发送完整网址。候选版先确认服务名称和来源，Rust 在模型调用前核对名称和接口。只从最终网址提取主机名，另发送网页标题、简介及最多 4,000 字符的正文。 | 双端验证按 Tab、保存、取消及手动读取的请求。核对单条 AI 取消和更换服务的行为，区分读取网页与加载远程图标。 |
| [批量书签补全](../../src-tauri/src/bookmark_metadata.rs) | 候选版导入 HTML 默认在本机处理。选择联网补全后访问书签网页，从 HTML 解析图标地址，或按站点拼出 `/favicon.ico`。这一步不会单独请求图标文件。另行勾选 AI 简介后，模型收到网页域名、标题、简介和最多 4,000 字符的正文片段。网址字段仅取主机名。 | 双端验证未勾选、取消和预览时不加载导入文件中的外部资源，核对服务变更、链接隐私、站点限制与用户授权。 |
| [书签图标](../../src/features/bookmarks/BookmarkIcon.tsx) | 候选版保留已有图标地址。保存新书签或点「补全图标」后，[图标服务](../../src-tauri/src/bookmark_metadata/icon.rs)按域名读取 HTTPS 标准图标，必要时访问站点首页和同源图标，不向第三方图标库提交书签。首页、列表、置顶入口和寻签显示内嵌图片或[本机缓存](../../src/features/bookmarks/siteIcons.ts)。单条书签编辑器展示来源，点「加载网站图标」才按该 HTTP 或 HTTPS 地址请求图片。使用 `no-referrer`，接收方仍可见请求的路径、查询参数及连接地址。 | 核查[图标组件测试](../../src/features/bookmarks/BookmarkIcon.test.tsx)和[编辑器测试](../../src/features/bookmarks/BookmarkEditor.test.tsx)。真机用不同域名分别记录网页与图标请求。重新进入、更换地址、取消与失败不得触发额外自动加载。复核重定向、WebView 缓存、站点许可及明文请求提示。 |
| [外部插图](../../src/shared/RemoteImage.tsx) | v0.5.2 预览技能正文或公式时可能加载外部插图。候选版按单张图片点选，展示来源主机，使用 `no-referrer`。工具箱 Markdown 和提示词预览仅显示图片占位文字。 | 双端验证未点击无请求、链接内图片只加载图片、请求失败后手动重试，以及更换图片地址或重新打开预览不沿用先前选择。核对图片来源与使用授权。 |

## Windows 可选本机识别

[主窗口命令](../../src-tauri/src/image_tools.rs)只允许打开原生选择器，网页界面不能传入文件路径或命令参数。[本机实现](../../src-tauri/src/image_tools/windows_ocr.rs)检查单个 PNG 或 JPEG 文件、大小及像素范围，离线核验预设安装位置的 CLI 可执行文件和同名 DLL 的微软签名。只有用户选择文件后才启动已安装的 PowerToys Advanced Paste。固定使用 `transform --action image-to-text --input`、单一本机原图路径与 `--stdout`，不创建临时图片或通过剪贴板传图。校对稿独立可用。

PowerToys 可读取整张原图。路径进入进程命令行，工具还会读取自身配置、策略及凭据库快照，初始化日志并尝试记录命令类别和成功状态。该 OCR 动作不选用模型服务。诊断是否传出、由谁留存及保留时间仍需按版本、系统策略和真实运行结果核实。参见[微软命令入口](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/src/modules/AdvancedPaste/AdvancedPaste.CLI/Program.cs)和 [W04 安装与验收](windows-ocr.md)。本次授权不包括安装或分发 PowerToys、发送云端请求或调用其他识别引擎。

## 简报来源登记

受 [当前清单](../../src/features/news/sources.ts) 约束。以下均未取得可归档的完整使用依据，链接指向实际订阅地址。发布前分别记录条款版本、允许用途和限制，来源增删时同步更新。

| 来源 | 使用范围待核 |
| --- | --- |
| [量子位](https://www.qbitai.com/feed) | 标题、导语、筛选、缓存与 AI 改写 |
| [雷峰网](https://www.leiphone.com/feed) | 标题、导语、筛选、缓存与 AI 改写 |
| [OpenAI](https://openai.com/news/rss.xml) | 新闻与品牌归属、摘要、缓存与 AI 改写 |
| [Google DeepMind](https://blog.google/technology/google-deepmind/rss/) | 博客片段、摘要、缓存与 AI 改写 |
| [Hugging Face](https://huggingface.co/blog/feed.xml) | 作者与社区内容、摘要、缓存与 AI 改写 |
| [NVIDIA](https://developer.nvidia.com/blog/feed/) | 博客片段、摘要、缓存与 AI 改写 |
| [IEEE Spectrum](https://spectrum.ieee.org/feeds/topic/robotics.rss) | 编辑内容、摘要、缓存与 AI 改写 |
| [The Robot Report](https://www.therobotreport.com/feed/) | 编辑内容、摘要、缓存与 AI 改写 |
| [DroneLife](https://dronelife.com/feed/) | 编辑内容、摘要、缓存与 AI 改写 |

## 模型服务

[配置入口](../../src/features/settings/aiPresets.ts) 包括 DeepSeek、Kimi、Qwen、MiniMax、GLM、Xiaomi MiMo、火山引擎及自定义兼容接口。[Rust 服务](../../src-tauri/src/ai_service.rs) 还包含 OpenAI 接口处理。每种服务需独立核实条款、隐私、保留期限、训练用途、转委托和服务区域。用户自填地址的实际运营方可能与显示名称不同，应以最终接收请求的服务为准。

候选版远端模型服务必须使用 HTTPS。仅本机 localhost、IPv4 回环或 IPv6 回环允许 HTTP，回环 HTTP 请求不通过系统代理。服务端重定向须保持同一来源，跨主机、协议或端口的跳转将停止。旧版明文远端配置保留在本机，修改后需要重新输入凭据并通过验证。

| 触发动作 | 可能进入请求的内容 |
| --- | --- |
| 查可用模型 | 目标地址、请求凭据和模型查询。需隔离不同服务与重定向。 |
| [翻译](../../src-tauri/src/ai_service/translation.rs)、查词或[公式识别](../../src/features/formula/FormulaPage.tsx) | 原文、查询词及必要原句，翻译、查词可能包括已保存的背景。截图翻译和公式识别会发送图片。公式识别可能缩小或压缩整张图片，敏感区域仍会包含在内。自动发送仅适用于用户明确启用且已说明的范围。 |
| [提示词](../../src/features/prompts/PromptsPage.tsx)与[技能](../../src/features/skills/SkillDetailPage.tsx)整理 | 格式校正会发送完整正文。技能简介、推荐标签与 GitHub 导入的可选推荐分别[展示范围与接收方](../../src/features/skills/confirmSkillAi.ts)，[后端](../../src-tauri/src/ai_service.rs)核对名称和完整接口地址。各项字段上限见[隐私说明](privacy.md)。已发送的请求不能撤回。 |
| 智能寻签 | 换词发送近期问题。用户确认精选时附加预览范围内的候选标题、域名、文件夹、描述和标签。此处与网页信息补全的字段不同。 |
| 论文主题与解读、简报摘要 | 用户的研究方向，或论文标题和摘要，或候选简报资料。 |
| AI 配色 | 用户需求、色数、所选参考色。提取原图颜色在本机执行。 |

## 商店隐私问卷底稿

[Apple 数据收集定义](https://developer.apple.com/app-store/app-privacy-details/) 关注开发者或第三方合作方是否能在完成实时请求所需时间之外访问传离设备的数据。保留、与身份关联、跟踪、使用目的需分开判断。Microsoft [政策 10.5](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies) 明确要求 Win32 产品提供隐私政策。两端均不得仅凭本地优先或服务由用户选择就填报「不收集」。

| 数据类别 | 当前可证实的行为 | 填报前须核实 |
| --- | --- | --- |
| 用户内容、图片、搜索与浏览信息 | 本机资料与外部请求分开，部分功能允许向第三方发送文字、搜索条件、网址或图片。 | 服务是否留存、是否与账号关联、是否为提供功能以外的目的使用。按实际接收者和平台定义分类。 |
| IP、粗略位置与设备信息 | 外部服务能接收连接地址，部分请求带版本信息。IPLogs 与 Cloudflare 有额外的网络或位置处理说明。 | 按功能核对时间、保留、用途和第三方角色，不能以未调用系统定位权限推断无位置处理。 |
| 账号与诊断 | 方寸无自建账号。模型凭据用于用户配置的服务。未在当前直接依赖中发现专门的广告或崩溃上报 SDK。Windows 可选的 PowerToys 工具有自身的日志和诊断逻辑。 | 分别复查编译后依赖、可选外部工具、系统诊断、反馈流程及实际网络行为。不得把 PowerToys 的行为计入 Mac 构建，也不得据此承诺零日志。 |

正式填写前，依据 [Apple 隐私问卷说明](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy) 留存经过审阅的答卷、政策链接、版本、适用区域和授权证据。核对[原生包隐私清单](manifest.md)和[隐私政策草案](privacy.md)，分别确认本机缓存、传出内容与接收方留存情况。私密合同与个人信息不要写进公开仓库。

# 双端商店提审核对

2026-12-19 首审，基线为 v0.5.2（`2ea82a2`）站外发行包。**两端均暂缓送审**。本轮核对了源代码、Mac 构建产物、双端许可清单和官方要求，未登录开发者账号，未送审。后续变更以候选包复测记录为准。

[Mac 沙盒预检](preflight.md) · [原生预检包隐私清单核查](manifest.md) · [服务授权与数据流](services.md) · [商店文案与截图](listing.md) · [隐私政策草案](privacy.md) · [支持页草案](support.md)

状态按每一行所列的具体范围判定。「已满足」有可复查证据，「整改」有明确缺口，「外部」依赖账号、授权或主体资料，「待验」缺少目标环境实证。P0 涉及用户资料或安全，P1 阻断提审或核心体验，P2 影响可用性。代码审查结果不能代替签名安装、审核或法律意见。

## 双端共用

| 编号 | 优先级与状态 | 当前证据 | 放行条件 |
| --- | --- | --- | --- |
| C01 | P0 待验 | v0.5.2 小批量导入默认勾选补全。候选版[书签导入](../../src/features/bookmarks/BookmarksPage.tsx)默认在本机解析，不挂载外部资源。访问网页和 AI 分两次勾选。[后端](../../src-tauri/src/bookmark_metadata.rs)对单条与批量 AI 补全均核对接收服务，网址字段仅取主机名。第 9 轮保留图标地址，读取网页只解析或推导地址。保存新书签或点「补全图标」时按域名获取同站图标。编辑器中指定的远程图标地址仍需点[「加载网站图标」](../../src/features/bookmarks/BookmarkIcon.tsx)才请求。[预览外部插图](services.md)需逐张点选。 | 1/30/31 条、取消、服务不可用、已有简介和接收者更换已有回归测试。Mac 第八轮预检对 1、30、31 条样本分别验证了默认本地与取消。新文件选择器和 Windows 仍须复测，双端实机分开记录网页和图标请求。确认导入预览、列表、置顶和寻签均不自动取远程图标，重新打开编辑器或更换地址须再次点选。 |
| C02 | P0 待验 | v0.5.2 接受远端 HTTP。候选版[服务层](../../src-tauri/src/ai_service.rs)仅允许 HTTPS 或本机回环 HTTP，保留并停用旧的不安全地址，阻止跨来源重定向。 | 旧单项和多项配置、列模型、验证连接和回环 307 跨端口阻断已有测试。Mac 第八轮预检已验证远程明文地址报错，回环地址无此报错。继续复核 Windows 编辑、双端旧配置重启、合成服务及取消，不使用真实密钥。 |
| C03 | P1 整改 | 候选版[设置 → 关于](../../src/features/settings/SettingsPage.tsx)新增「隐私与联网说明」，反馈入口常显 GitHub 公开风险，补充 AI 内容举报说明。提示词和技能校正前核对完整正文和接收服务。技能简介、单项标签和 GitHub 导入标签也分别确认，核对服务变更与取消后的行为。完整政策和支持网址仍未就绪，自动划词、截图和 AI 整理的同意流程需逐项核验。 | 公开可访问的隐私和支持网址，客户端能直接打开政策。外发前清楚告知并获得适用的明确许可，提供撤回。确认拒绝后本地整理仍可用。见 [数据流](services.md)。 |
| C04 | P1 外部 | 依赖公开站点、模型、服务标识和 RSS 内容。代码仓库未提供全部授权证据。 | 逐项核对 [来源表](services.md)，保存允许集成、缓存、展示、二次处理的条款或书面许可。核实分发主体、名称商标、图标、素材及数据处理关系。 |
| C05 | 已满足 | v0.5.2 的 `notice-review.json` 记录 Mac 557 项，`notice-review-windows-x64.json` 记录 Windows 550 项，许可文件缺失数均为 0。[收集说明](../third-party/README.md) 标明包含部分构建依赖。 | 仅覆盖脚本已收录的包。每次变更锁文件须按新目标平台重建清单，保留新包的核对记录。 |
| C06 | P1 待验 | v0.5.2 的 Mac 通知文件中 `tauri-nspanel` 的来源未指向实际 Git 修订，另有 [LobeHub 本地素材许可](../../public/provider-icons/README.md) 未列入独立通知文件。候选版[许可脚本](../../scripts/release-notices.mjs)已按 Git 修订生成链接并收集该素材许可。[预检包](preflight.md)的 558 项告知与源文件一致，覆盖已解析的 405 个外部 Cargo 包。[Windows 安装目录](../qa/native.md)的许可文件哈希匹配，包含 551 项。 | 核对精确 Git 源码链接、MPL 源码提供义务、KaTeX 字体、品牌许可和安装目录内可取得的许可文本。新生成清单与两端包内文件比对，商店渠道按实际依赖复核。 |
| C07 | 已满足 | 离线管理资料无需方寸账号。凭据由 [Mac 钥匙串](../../src-tauri/src/ai_service.rs) 或 [Windows 当前用户 DPAPI](../../src-tauri/src/ai_service/windows_store.rs) 保存，[数据库备份](../../src/features/settings/BackupService.ts) 不包含这两处凭据。 | 范围仅为保存方式。测试构建必须隔离凭据命名空间，单改 App ID 不能隔离硬编码的 `KEYCHAIN_SERVICE`。不得接触正式凭据。 |
| C08 | P1 待验 | [恢复实现](../../src-tauri/src/database_backup.rs) 在内存检查并试迁移，旧迁移可能移除日记和待办，备份只覆盖数据库。 | 两端通过下方无损升级用例。文案如实说明未覆盖的偏好和缓存。无有效回退副本时禁止升级。 |
| C09 | P1 待验 | 有 [焦点与减少动态效果样式](../../src/styles.css)，无全流程读屏证据。 | 在两端用键盘、VoiceOver 或 Narrator 验证新建、搜索、切换页、对话框、错误及恢复。检查深浅色、放大、减少动态效果、高对比度、焦点返回。仅为实测支持的项目填写 [Apple 辅助功能标签](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels)。 |
| C10 | P1 待验 | [桌面提醒](../../src-tauri/src/reset_popup.rs) 是应用浮窗，[定时任务](../../src-tauri/src/reset_monitor.rs) 依赖应用运行，不能承诺退出后推送。 | 实测前后台切换、专注/勿扰、系统通知关闭、所有平台静音、锁屏与休眠恢复，不抢焦点、不重放旧信息、关闭后停止。若自绘浮窗无法遵循偏好，商店构建需整改。 |
| C11 | P1 整改 | 候选版[反馈模板](../../.github/ISSUE_TEMPLATE/bug_report.md)已覆盖双端系统、安装来源、更新阶段和 AI 内容问题。仍缺少私密联系方式和 AI 内容举报流程。 | 提供双端支持、私密联络和 AI 内容处理渠道，在干净设备测试崩溃后重启和资料完整性，保留匹配构建的调试符号。仅在授权后处理已脱敏的诊断资料。 |

规则依据为 Apple [审核指南](https://developer.apple.com/app-store/review/guidelines/) 1.5、2.1、2.3、2.5.14、5.1.1、5.1.2、5.2.2，Microsoft [商店政策 7.20](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies) 10.1、10.3–10.6、10.9、11.2、11.16。方寸已采用的本地优先设计可以缩小披露范围，仍需核实每项第三方接收与保留行为。

## Mac App Store

下表记录站外发行基线及正式商店包的放行条件。2026-12-20 新增独立的[本地预检构建](preflight.md)，覆盖 M01–M03、M05 的部分整改。该构建的 App ID 和凭据命名空间与正式版隔离，不能直接提交。

| 编号 | 优先级与状态 | 当前证据 | 放行条件 |
| --- | --- | --- | --- |
| M01 | P1 待验 | 站外 v0.5.2 无沙盒 entitlement。独立[预检配置](../../src-tauri/tauri.mas-preflight.conf.json)生成本地 ad hoc 签名包，已核验仅有沙盒、出站和用户选取文件读写三项权利。隔离进程已启动，专属容器中已生成 SQLite 数据库。预检界面、保存与重新选包取消已实测，仍待正式签名及完整交互验收。 | 按 [沙盒要求](https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox) 启用 `com.apple.security.app-sandbox`，按需申请[出站网络](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.network.client)与[用户所选文件读写](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.files.user-selected.read-write)。在最终签名产物确认 entitlement，核查系统沙盒拒绝记录。 |
| M02 | P1 待验 | 站外 Mac 继续使用 GitHub 更新。预检版[启动与命令](../../src-tauri/src/lib.rs)未注册更新器，[关于](../../src/features/settings/Updates.tsx) 无站外启动检查。已核对依赖树、配置、网页和包内更新端点。审核指南 2.4.5(vii) 限定商店更新。 | 在沙盒实机验证无站外检查、下载、安装及站外更新引导，旧偏好不能重新开启。站外版仍须通过原有签名验包。 |
| M03 | P1 待验 | 站外[跨应用选区](../../src-tauri/src/translation_window.rs) 和[浮条](../../src-tauri/src/selection_bar.rs) 依赖 AX、模拟复制和输入状态。预检版已在编译时隔离，检查未发现相关外部符号，旧设置不能重新启用。第十轮预检包仍含面板私有调用，见[成品核对](preflight.md)。Apple 将辅助应用调用辅助 API 列为[沙盒不兼容能力](https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox)。 | 实测主动粘贴、导入图片、手动浮窗和应用自身读屏，确认不会注册跨应用快捷键或请求控制其他应用。站外版独立验证快捷键注册、冲突和卸载。检查 `tauri-nspanel`、WebView、系统链接和浏览器启动仅使用公开 API。涉及核心功能差异须先获授权。 |
| M04 | P1 待验 | [主窗权限](../../src-tauri/capabilities/default.json) 允许 SQL、文件读写删除和临时文件访问。这是 Tauri 权限层。系统沙盒另有容器与授权范围。 | 按 [Mac 文件访问指南](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox) 验证打开、保存、拖放、取消、只读目录、中文长路径与跨启动。需要持久授权时用安全作用域书签。验证 ZIP、Skill、图片和 SQLite 快照均在授权内。 |
| M05 | P1 待验 | 站外 v0.5.2 的 Info.plist 和 Mach-O 最低系统分别为 10.13 和 11.0。预检样本两处已一致为 11.0，核实 `zh_CN` 和生产力类别，仅 arm64。 | 校准实际测试过的最低版本、中文本地化、[生产力类别](https://developer.apple.com/documentation/bundleresources/information-property-list/lsapplicationcategorytype)、图标、构建号和处理器支持。核实 [Apple 架构规则](https://developer.apple.com/help/app-store-connect/release-notes/) 与 App Store Connect 验证结果，避免承诺未验证的 Intel 兼容。 |
| M06 | P1 外部 | 当前 `xcode-select -p` 指向 Command Line Tools，`xcodebuild -version` 无法使用完整 Xcode。未核实开发者主体和证书。 | 完整 [Xcode 上传环境](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds)、有效 [Apple Developer Program](https://developer.apple.com/programs/enroll/)、团队角色、App 记录、显式 App ID、匹配的[描述文件](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile)与[分发证书](https://developer.apple.com/help/account/certificates/certificates-overview/)。 |
| M07 | P1 待验 | 现有 `.app`、DMG、ZIP、自动更新签名用于站外渠道。 | 按 [Tauri 的商店流程](https://v2.tauri.app/distribute/app-store/) 准备已签名 App 与对应 Mac Installer Distribution 签名 PKG，验证包签名、沙盒、收据相关行为与分发预检。站外发布另走 Developer ID、加固运行时与[公证](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)，商店提交已含等效检查。 |
| M08 | P1 待验 | v0.5.2 与[原生预检包](manifest.md)未见 `PrivacyInfo.xcprivacy`。待确认数据收集及第三方 SDK 适用范围。 | 对实际链接的 SDK 与所用 API 逐一核对 [Apple 的 SDK 清单](https://developer.apple.com/support/third-party-SDK-requirements/) 和[隐私清单规范](https://developer.apple.com/documentation/bundleresources/adding-a-privacy-manifest-to-your-app-or-third-party-sdk)。按实际适用项生成并验证清单与 Xcode 隐私报告，Mac 清单位于 `Contents/Resources`。禁止用空声明替代审计。 |
| M09 | P1 外部 | [锁文件](../../src-tauri/Cargo.lock) 涉及 rustls、aws-lc-rs 等。模型可由用户提供 API Key，简报包含外部新闻。 | 核实 [加密出口合规](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)、[目标地区材料](https://developer.apple.com/help/app-store-connect/reference/app-information/app-and-compliance-information)（中国大陆适用时涉及 ICP 与互联网新闻信息许可）。向审核解释模型凭据用途与收费关系，核实 2.4.5(vi)、3.1.1 适用性。不得把第三方付费服务描述为免费或直接假定免除内购要求。 |

## Microsoft Store

优先评估现有 NSIS 的 PC x64 EXE 途径。改用 MSIX 将影响身份、文件重定向、签名和升级，须独立验证后另行决定。

| 编号 | 优先级与状态 | 当前证据 | 放行条件 |
| --- | --- | --- | --- |
| W01 | P1 外部 | 账号、发行商和保留名称未核实。v0.5.2 EXE 未做发行商签名。 | 核实 [Partner Center 开发者账户](https://learn.microsoft.com/en-us/windows/apps/publish/prepare-developer-account)、发行商、名称、分发区域和受信证书。按 [EXE 规则](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements) 对安装器和包含的每个 PE 验证证书链。 |
| W02 | P1 整改 | [Windows 配置](../../src-tauri/tauri.windows.conf.json) 仅指定 NSIS。依 [Tauri 默认行为](https://v2.tauri.app/distribute/windows-installer/)，缺 WebView2 时在线安装。 | 商店专用包评估 `webviewInstallMode.type=offlineInstaller`，核对再分发许可与体积。断网缺运行时的清洁机执行静默安装，无安装界面，检查退出码、首次启动、升级、卸载、失败回滚。 |
| W03 | P1 待验 | [现有 Windows 流程](../../.github/workflows/windows-preview.yml) 支持 `/S` 安装及窗口检查，使用预装环境。 | 10.2.9 路径要求稳定 HTTPS 版本化直接下载，每版内容固定并更新 Partner Center。验证无登录下载、可用性和完整安装，核对条款及退出码。MSIX 的商店更新规则与 EXE 路径分别核对。 |
| W04 | P1 待验 | [文字识别](../../src/features/tools/ImageTools.tsx)保留手动校对。第 9 轮[原生选择器与调用](../../src-tauri/src/image_tools/windows_ocr.rs)限定本机单张 PNG 或 JPEG，离线验签后按次将原图路径交给用户已安装的 [PowerToys Advanced Paste](windows-ocr.md)。不随 NSIS 分发工具、不经剪贴板传图、不切换到云端。工具有自己的日志与诊断逻辑。 | 用 Windows 10 与 11 x64 目标安装包核对签名、语言包、真实图片断网识别、失败后草稿保护及诊断去向。手动校对、模拟返回和二维码解码不算自动识别通过。另测高 DPI、WebView2、输入法、中文路径、二维码、权限拒绝、快捷键、PDF 取词、剪贴板恢复和备份。 |
| W05 | P1 整改 | AI 解读、智能整理、配色等产生动态内容。 | 依据 11.16，在产品详情及 Partner Center 两处申明实时生成式 AI，落实内容合规、应用内可发现的举报和处置流程。复核第三方资讯与动态内容的适龄、过滤和适用授权。 |

## 候选包验收顺序

1. 记录提交、锁文件、构建工具、目标渠道和 SHA-256。使用隔离的系统用户和合成数据，保留可恢复的旧版应用、数据库、偏好、WebView 存储、文件关联及回退说明。不要在正式资料上演练删除、损坏或迁移。
2. 首装断网运行，建书签、提示词、带附件的技能及单词本，记录条数、内容摘要、标签、附件和收藏。旧版导出 ZIP，保存还原前副本。重启、原地升级、回退再复测，核对原件不变。跨沙盒迁移须单测手工导入和辅助资料缺失提示。
3. 各端重复损坏归档、只读目录、文件被占用、空间不足、取消授权、并发恢复、应用中途退出。受保护资料不能被覆盖，错误可恢复。测试仅使用合成数据。跨设备核验 ZIP 覆盖范围，不将凭据或 WebView 偏好视作同步成功。
4. 重放旧版更新和划词偏好，商店 Mac 首启无 GitHub 更新流量、无跨应用控制提示。测试服务用受控模拟端点，记录请求次数和字段类别，不记录正文或凭据。验证离线、限流、超时与拒绝授权。
5. 在独立目标系统跑完整签名安装、实机交互、读屏及截图核查。保留版本、系统号、设备、结果、日志摘要和证据路径。说明跳过项、复现步骤、负责人和复测日期。正式提交、产生费用或对外部署须单独获得授权。

### 本次只读取证

以下命令仅针对项目已有构建物。运行前核实版本匹配。若有新构建，应将结果另记到候选包记录。

```sh
app="src-tauri/target/release/bundle/macos/方寸.app"
plutil -p "$app/Contents/Info.plist"
codesign --display -vv --entitlements - "$app"
otool -l "$app/Contents/MacOS/fangcun" | grep -A5 LC_BUILD_VERSION
ls "$app/Contents/Resources"
sips -g pixelWidth -g pixelHeight docs/assets/screens/*.png
```

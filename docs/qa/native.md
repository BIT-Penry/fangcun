# 安装版与桌面行为验证

2026-12-20，测试样本只包含自建书签、公开额度公告及临时文本。所有本机路径相对仓库根目录。常规前端回放使用模拟 IPC，以下单独记录实际系统运行。

## Mac 独立安装

macOS arm64。隔离应用名为「方寸资料验证」，标识和钥匙串服务均为 `com.fangcun.quality-round2`。Tauri release 构建使用独立源码副本，应用内保留现有版本号，未改正式安装目录或用户数据库。属于同版本不同快照升级演练，历史版本 SQL 和归档另见[迁移复验](upgrade.md)。

| 操作 | 观察 | 判定 |
| --- | --- | --- |
| 第二轮隔离应用安装、签名及资源 | `output/goal/mac-quality/build.log`，安装时严格签名检查通过，许可文件逐字节匹配 | 仅本地临时签名 |
| 首页添加测试书签，更多操作中删除，在原生面板选择取消 | 书签仍在，正常退出并重开后首页显示 1 条未归档书签及原题名 | 通过 |
| 从首页进入额度提醒，测试前台弹窗及桌面预览 | 弹窗标题含「测试」，点击测试桌面浮窗后出现已显示、15 秒后关闭反馈 | 前台和返回值通过。未证明切换应用后的真实公告送达 |
| 仅检查一次，保留自动检查关闭 | 实际详情页显示上次同步、公告及时间线。退出后缓存 106 条，自动检查仍为关 | 通过 |
| 打开工具箱，跳过首次引导，Markdown 输入测试句，按红色关闭按钮 | 原生面板有继续编辑、放弃并关闭、取消。选取消，原句、预览和未保存状态都保留 | 通过 |
| 同一测试句按 ⌘Q | 第二轮进程直接结束。仅处理 Tauri WindowEvent 不足以保护 AppKit Quit 路径 | P0，需单独验证 |
| 深色模式实机截图 | 额度详情在非活动窗口仍显示首页高亮，激活后进入工具箱高亮恢复 | 待在新快照复查前台路由及后台重绘 |

第二轮测试包退出后，备份在 `output/goal/mac-quality/回退2`，含 `manifest.json`、`恢复方法.txt` 和 `isolated-qa.app.zip`。原始复制目录继承 FinderInfo 属性，严格签名核验拒绝该附加属性。另制不含 Finder 附加属性的 ZIP，解压后按 SHA-256 逐文件核对并通过严格签名验证。Application Support、WebKit 与缓存目录同时复制，合计 22 个文件或链接，SQLite 完整性及外键检查通过，偏好 plist 当时不存在。恢复只限隔离应用，先退出并备份当前状态，再按同目录说明恢复。

Mac 菜单采用 AppKit 的 [applicationShouldTerminate](https://developer.apple.com/documentation/appkit/nsapplicationdelegate/applicationshouldterminate(_:))。需分别验证窗口关闭、键盘退出、Dock 退出、明确放弃和无草稿正常退出。

### 第三轮隔离升级和快捷退出

`output/goal/mac-quality/安装验证3/方寸资料验证.app` 使用相同隔离标识和新可执行文件。安装前核对签名、应用二进制和资源，构建日志为 `build3.log`。未公证。启动后首页仍有 1 条原题名书签、三家公告摘要、提醒「已暂停」。再次打开工具箱没有重复显示已跳过的首次引导。

在 Markdown 中输入一条临时测试句，确认状态为「尚未保存」后按 ⌘Q。第一次按 Escape 后原文、预览、输入焦点仍在。第二次选择「继续编辑」仍能看到原文及预览。第三次明确选择「放弃并退出」后，系统应用列表确认进程已经退出。以上为原生桌面窗口与辅助功能树观察。未操作 Dock 菜单，未验证注销、异常断电、强制结束或其他系统用户。

### 第四、五轮 Mac 升级准备

两轮在独立目录构建和复制，尚未完整复验安装后的交互。第 5 轮安装副本初次严格校验因 FinderInfo 元数据未通过，仅从该测试副本移除此属性后再次验证签名，程序及资源逐项比较一致。未修改正式版。已核验隔离备份 `output/goal/mac-quality/回退3`、`回退4`、`回退5` 的压缩包解压恢复与签名，每份包含 22 项文件记录、1 条合成书签和 106 条公开公告，SQLite 完整性和外键检查通过。各目录内有恢复说明。未验证通过前保留全部副本。

### 第六轮 Mac 安装及双窗操作

构建 `e115235` 对应源码，入口 `index-w3ddZMIW.js`。本机文件提供程序给项目内的安装副本再附加了 FinderInfo，严格验签未通过。保留失败记录 `output/goal/mac-quality/build6.log`。改在独立临时目录复制测试包，严格验签及程序、资源逐项比较通过。实际路径见同目录 `installed6.txt`。该版本仅有本地签名。

- 启动后首页有原测试书签、三家公告、自动检查已暂停。点 Codex 可见 78 条该平台记录和详情时间线，深色 1120×720 原生窗口已截图检查。前台测试弹窗能打开，测试桌面浮窗回报显示且未聚焦。没有等到真实新公告，尚未证明休眠唤醒后送达。
- 翻译主窗背景未设置。输入测试文字，一键清空后取消保留原稿，⌘Q 后继续编辑也保留。打开浮窗输入另一段文字，按 Escape 显示一层确认。继续编辑后整程序退出再取消，浮窗文字保持。单独放弃这份浮窗草稿，主窗原文仍在。明确清空主窗测试内容后退出，确认进程结束。全程未提交翻译。
- `output/goal/mac-quality/回退6` 已解压核对签名、22 项文件记录、SQLite 和外键，保留 106 条公开公告和 1 条合成书签。正式版应用及用户库未替换。另见[商店预检文件对话框](../store/preflight.md)。

## Windows 托管桌面

[首轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50585448035)运行于 GitHub 托管 Windows x64，使用真实 NSIS 安装与 WebView2，不是日常使用的 Windows 用户主机。

- 安装退出码、应用文件、WebView2、LICENSE 和第三方告知文件哈希校验通过。清单 551 项，缺失文件 0，包含 LobeHub 素材声明。详见 `output/goal/notices/windows-50585448035`。许可文件核对不等于获得所有分发授权。
- 实际启动、新手指引、首页、书签空态、工具箱、剪贴板粘贴与合并断行、手动更改文字通过。实机截图在 `output/playwright/quality/windows-50585448035`，已查看首页、书签、工具箱及校对状态。
- 关闭窗口后，自动化脚本未找到预期的原生确认框或取消按钮。失败截图只有失焦的主窗，尚不能判定是控件识别还是产品行为问题。其余操作没有继续执行，整项未通过。
- 后端独立步骤通过 123 项，默认跳过公开网络测试 4 项，在 Mac 上单独运行，不计作 Windows 联网覆盖。

[第四轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50591324185)完成 NSIS 安装、WebView2 启动和许可校验。已在 `output/playwright/quality/windows-50591324185/13-cancel-close-unmatched.png` 看到主窗关闭时的原生三按钮确认框。标题、正文、窗口归属和前台状态正确，自动化找到了 6 个控件但没有识别出取消按钮。未继续点击，后续核验未通过。常规 Rust 测试 124 项通过，跳过 4 项公网测试。下一轮需严格确认进程、窗口、文字和唯一的取消按钮。

[第五轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50592704163)通过安装和许可检查，常规 Rust 128 项通过，4 项公网测试跳过。第 13 步仍未走通。截图与 UIA 日志显示取消为 Pane 50033、标识 CommandButton_1001，原逻辑只匹配 Button，原生读取也未取得文字。修正为按实际标识、文字、可用状态、窗口类别、进程归属及前台状态校验，保留不匹配时中止的保护。下一次运行见[第六轮预览](https://github.com/BIT-Penry/fangcun/actions/runs/50593950612)。

[第六轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50593950612)在安装的 WebView2 应用内执行了文字粘贴、合并断行、编辑、关闭后取消和复制。首条合成书签保存后截图可见。测试执行器无法激活「更多操作 方寸预览书签」，尚未验证删除取消或重开。记录在 `output/playwright/quality/windows-50593950612`。常规 Rust 通过 129 项，跳过 4 项公网测试。第七轮脚本增加对菜单展开控件的识别，只有原来为折叠时才允许展开。

## 第七轮 Mac 关闭与退出

在第六轮回退副本校验后安装隔离包。实机启动看到同一标题的合成书签，以及 3 家平台各自的公开状态。翻译背景显示「未设置」，只输入临时测试原文，未提交翻译。⌘W、⌘Q 和红色关闭按钮均弹出两项选择，默认蓝色「继续编辑」。回车及点选继续均保留草稿与焦点。三条路径按 Esc 均未关闭对话框。选「放弃并退出」只放弃该次测试原文，进程正常结束。

构建日志及恢复材料位于 `output/goal/mac-quality` 下的 build7.log、回退7 和 商店预检回退4。前者清点 22 个文件或链接、1 条书签、106 条公开缓存与自动检查关闭。商店副本清点 8 个文件或链接，空书签库。两组均校验 SHA-256、解压后的应用签名、SQLite 完整性和外键，并各附恢复说明。仅供相应隔离标识使用。

## 第七轮 Windows 安装及阅读器

[第七轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50595332218)在托管的 Windows Server 2025 运行，NSIS 安装后用实际 WebView2 操作。普通 Rust 通过 133 项、跳过 4 项公网。检查了 35 张截图汇总，包含剪贴板保留、密码框不取词、粘贴校对、原生双按钮继续编辑、书签保存、取消删除和重开。第 16 张恢复的标题和地址与合成输入一致。Edge 网页、Chrome PDF、Edge PDF 和 Sumatra PDF 选取及复制完成。Chrome 网页未在 15 秒内出现目标窗口，整项仍判为失败。截图在 `output/playwright/quality/windows-50595332218`。第九轮使用同一固定样本重试新窗口并保留匹配和内容断言。

## 第八轮 Mac 关闭与沙盒

独立测试包的 ⌘W、⌘Q、红色关闭按钮均弹出确认，按 Esc 返回后内容保留。⌘W 和 ⌘Q 的对话框也分别试过回车和 ⌘.，能保留编辑。快捷键路径核对到编辑框焦点，红色按钮路径未取得焦点证据。放弃只针对本轮临时测试文本。退出后在 `output/goal/mac-quality/回退8` 验证 22 项、1 条合成书签、106 条公开缓存及自动检查关闭。

商店预检是独立容器，使用临时签名。第八轮在 macOS 26.6.2 Apple 芯片上从书签页手动打开系统面板，选择含中文和空格的路径，依次预览 1、30、31 条合成书签，每次联网框均为 0。1 和 31 条样本手动勾选联网后，未配置智能服务的 AI 选项仍禁用且为 0。全部取消，未导入、未发起补全。自定义服务填入 `http://model.example.invalid/v1` 后出现远程 HTTPS 要求，改成 `http://127.0.0.1:11434` 后提示消失。两种情形都未输入密钥或连接。退出后核对 `output/goal/mac-quality/商店预检回退8` 共 8 项，书签库为空。两组备份均做摘要、解压后签名、完整性及外键检查。

首页「导入浏览器书签」在该预检版两次只切到书签页，未见系统面板。Chromium 同类模拟用例却可正常打开。见路线图 MAC-01，需原生回归。

## 第九、十轮原生验证

第九轮在 Mac 资料验证包打开 Codex 公告与测试提醒。退出后核对回退 9 共 22 项。第十轮在商店预检包从首页「导入浏览器书签」选择含中文、空格的 31 条合成 HTML，联网默认关闭。按 Esc 后书签库仍为空，焦点落在网页根节点。从「设置 → 通用」导入也仅弹出一次选择框，取消不写入。退出后核验商店预检回退 10 共 8 项。普通隔离版继续读取原有 1 条合成书签，[空闲采样](soak.md)后退出，使用回退 10 留存应用、数据库和偏好。各回退点均在本机 output/goal/mac-quality，供各自独立标识使用。

[第九轮 Windows](https://github.com/BIT-Penry/fangcun/actions/runs/50596979643)安装成功，合成书签保存、取消删除及重启后标题和网址一致。第 13 步无法确认选图框的取消按钮。9 张截图含失败现场，见 windows-50596979643。常规 Rust 141 项通过，跳过 4 项公网。

[第十轮 Windows](https://github.com/BIT-Penry/fangcun/actions/runs/50598302192)安装及许可、WebView2、粘贴校对、合并断行、关闭取消和复制通过。增加了书签系统面板回归。选择 1 条样本时脚本识别文件名区域，未匹配到打开按钮。截图只能看到主窗口正在读取。失败位置在测试脚本，不能据此判断导入成败。后续步骤未运行。常规 Rust 142 项通过，跳过 4 项公网。截图见 windows-50598302192。下一次用 [GetDlgItem](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getdlgitem) 核对系统按钮，保留进程归属、窗口标题、路径回读和返回焦点断言。

## 第十一轮 Mac 沙盒

全路径打开本轮沙盒预检包。从首页进入额度重置详情，连续两次打开「测试提醒」，前台示例默认焦点在「知道了」。点「测试桌面浮窗」后，主窗口两次都报告「测试浮窗已显示，15 秒后自动关闭」，焦点仍在主窗口。预检代码会在窗口不可见、成为主窗口或按键窗口时返回错误。实际截图仅包含主窗口，未取得独立桌面浮窗截图、15 秒消失、手动关闭和切至其他应用的证据。

回到首页，打开原生导入，选择同一 31 条样本。联网复选框数值 0，预览焦点在关闭按钮，Esc 后库仍为空，焦点在「导入 HTML」。与第十轮 HTML 根节点相比，用户可直接再次选文件。退出后商店预检回退 11 的签名、摘要、数据库与 8 项文件核对通过。

## 第十一至十三轮 Windows 托管预览

- **[第十一轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50599826221)**（`codex/windows`，SHA `20216ba`，08:05:39Z–08:17:52Z UTC）：安装、许可、WebView2 及第 15 步 Windows 后端 Rust（143 项通过，4 项公网测试跳过）均通过。第 13 步完成文字校对与取消关闭后，在系统文件框报 `File name host=True, file name edits=0`（`scripts/windows-product-fixture.ps1:203`），自动化查询 `ControlType::Edit = 50004` 未命中，后续步骤中止。
- **[第十二轮 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50601294442)**（`codex/windows`，SHA `256ed74`，`FANGCUN_TEST_READERS=true`，08:21:18Z–08:33:37Z UTC）：Steps 1–12（551 项许可零缺失、`Fangcun-Windows-x64-preview` 7,333,298 B、`fangcun.exe` 25,663,488 B、`LICENSE` 与 `THIRD_PARTY_NOTICES.txt` 哈希匹配、WebView2 158.0.4370.61）、Step 14（6 张 PNG）及 Step 15（Rust 143 项通过，4 项跳过）均通过。第 13 步通过启动、跳过引导、文字粘贴/合并/编辑、`#32770` 原生关闭取消与复制校验，随后在 1 条书签导入处中止（`scripts/windows-product-fixture.ps1:214`）：日志证实 `#32770` 对话框内存在 `FileNameControlHost`（1148）与可用「打开」按钮（`direct=True, class=Button, visible=True, enabled=True, labelLength=5`），但 Windows Server 2025 上 PowerShell 5.1 的托管 UIA2 将 `ComboBoxEx32`/`ComboBox`/`Edit` 全部降级为 `ControlType=50033 (Pane)` 且 `writable=False`；下载查看 `failure.png` 见书签页显示「正在读取...」，确认问题位于自动化 UIA 门禁而非应用选择器损坏。同期常规 CI [Run 50601294444](https://github.com/BIT-Penry/fangcun/actions/runs/50601294444)（`macos-latest`，SHA `256ed74`）通过（前端 70 文件 744 项、Rust 162 项通过、4 项跳过）。
- **[第十三轮首次 Windows 预览](https://github.com/BIT-Penry/fangcun/actions/runs/50607220702)**（`codex/windows`，SHA `816995f`，`FANGCUN_TEST_READERS=true`，09:24:00Z–09:38:05Z UTC）：Steps 1–12（551 项许可零缺失、安装包 7,337,536 B、`fangcun.exe` 25,667,584 B、WebView2 158.0.4370.61）、Step 14（4 张 PNG）与 Step 15（Rust 143 项通过、4 项跳过）均通过。新增 C# 5.0 `FangcunTaskDialog` Win32 `Edit` HWND 回退代码在 PowerShell 5.1 `Add-Type` 零错误编译通过。第 13 步在渲染完 `01-home`、`02-bookmarks`、`03-tools` 后，于尚未触及书签选择器前触发既有焦点竞态：脚本在「文字识别」的「校对文字」文本框尚未获得键盘焦点时即执行 `SendKeys('^v')`，导致粘贴落空并报 `Unexpected field value: 校对文字`（`scripts/windows-product-fixture.ps1:31`）。同期常规 CI [Run 50607220706](https://github.com/BIT-Penry/fangcun/actions/runs/50607220706) 与 [Run 50607216792](https://github.com/BIT-Penry/fangcun/actions/runs/50607216792) 均通过（前端 70 文件 778 项、Rust 162 项通过、4 项跳过）。
- **[第十三轮 Windows 预览全绿](https://github.com/BIT-Penry/fangcun/actions/runs/50608960623)**（`codex/windows`，SHA `78eed58`，仅加固 `scripts/windows-product-fixture.ps1` `Focus-FangcunEditor` 焦点等待，+48/−5 行，`FANGCUN_TEST_READERS=true`，09:42:05Z–09:52:57Z UTC）：**全步骤通过**。
  - Steps 1–12 通过：551 项许可零缺失、`/S` 静默安装退出码 0（`fangcun.exe` 25,667,584 B）、`LICENSE` 与 `THIRD_PARTY_NOTICES.txt` 哈希匹配、WebView2 158.0.4370.61。
  - Step 13（耗时 1 分 54 秒，46 张 PNG，0 张 `failure.png`）全部跑通：
    1. 文字识别粘贴、合并断行、编辑、原生关闭取消（「保留正在编辑的内容？」，`CommandButton_1001=继续编辑`）与复制校验通过；
    2. 1、30、31 条本地书签导入预览与取消（C01）：三档均经由 Win32 `Edit` HWND 回退路径（保留同进程 PID、`#32770`、`IsChild`、1148 宿主祖先、非只读、`WM_GETTEXT` 精确回读与 `ID=1`「打开」按钮核验）通过，确认默认离线提示（「本次 N 条书签仅在本机导入，联网默认关闭。」）、单个未勾选「联网补全网页资料」、无 AI 选项，取消后书签库保持为空；
    3. 书签保存「方寸预览书签」（`https://fangcun-preview.invalid/bookmark`）、原生删除取消、关闭并重启后网址与标题持久恢复通过；
    4. PowerToys 选图框打开与取消保留校对草稿与剪贴板，未触发任何 OCR 引擎；
    5. 桌面提醒浮窗（「方寸 · 额度重置提醒」）显示且不抢焦点，点击「查看」正常回跳；
    6. Ctrl+K 全局搜索、二维码图片复制、有道快捷翻译、划词与通用设置、AI 远程 HTTP 警告与回环放行（C02，未输密钥、未发请求、未保存服务）通过；
    7. 外部 UIA 划词套件通过：密码框排除、鼠标拖拽浮条、同语种翻译、保持源窗口焦点（`source=True bar=False main=False`）、收起、Ctrl+Alt+T 与剪贴板还原；
    8. 5/5 `[readers]` 阅读器全过：Chrome 159.0.8154.59 HTML、Edge 159.0.4402.55 HTML、Chrome PDF、Edge PDF（拖拽与快捷键）、SumatraPDF 3.6.1（拖拽、快捷键、受保护图片与手动粘贴）。
  - Step 15 Windows 后端 Rust 143 项通过、0 失败、4 项公网测试跳过（`imports_academic_figure_repository_live`、`fetches_the_default_feeds`、`live_arxiv`、`live_reset_feed`）。目视复核 9 张下载截图，渲染清晰、无截断或溢出。同期双分支常规 CI [Run 50608960619](https://github.com/BIT-Penry/fangcun/actions/runs/50608960619) 与 [Run 50608957146](https://github.com/BIT-Penry/fangcun/actions/runs/50608957146) 均通过（前端 70 文件 778 项、Rust 162 项通过、4 项跳过）。
  - 托管环境边界：Windows Server 2025 无法替代物理 Windows 10/11，仍未验证 W04（PowerToys ≥ 0.102.2933.0 离线验签、真机图片 OCR 与语言包缺失）、W02（断网缺 WebView2 静默安装）、中文输入法、高 DPI、Narrator 读屏、WebView2 升级/长稳及 Windows 端 4 项公网 Rust 测试。

## 第十三轮 Mac 原生、沙盒预检与桌面浮窗

2026-12-20，macOS 26.6.2（25G83）arm64，基线提交 `816995f`（使用第 13 轮 `dist/` `index-BbFndOnc.js`）。全程隔离运行，未修改 `/Applications/Fangcun.app`、真实用户目录或宿主时钟/时区/休眠设置；产物与日志保存在本机 `output/goal/mac-quality/round13/`。

- **隔离构建与签名核验**：
  - MAS 沙盒预检包（`com.fangcun.mas-preflight`，`方寸商店预检.app`）：`plutil -lint`、`node --check scripts/mas-preflight.mjs` 与 `check|test|build|audit` 通过（预检 Rust 测试 147 项通过、0 失败、4 项公网跳过）。严格 `codesign` 通过，二进制 SHA-256 `4b3c688ee901a975707de8ef4a387cccca7ed8017ea2fdc46011f9bacb9d4ca4`，`THIRD_PARTY_NOTICES.txt` 共 558 条覆盖 405 个 Cargo 包，`LC_BUILD_VERSION minos 11.0` 与 `LSMinimumSystemVersion 11.0` 一致（SDK 15.5）；entitlements 严格限定 `com.apple.security.app-sandbox`、`com.apple.security.network.client` 与 `com.apple.security.files.user-selected.read-write` 三项。
  - 隔离独立验证包（`com.fangcun.quality-r13`，`方寸第13轮验证.app`）：隔离 `CFBundleIdentifier` 与 `KEYCHAIN_SERVICE = "com.fangcun.quality-r13"`（核对二进制零 `com.fangcun.app` 字符串），严格 `codesign` 通过，二进制 SHA-256 `d6963aadf787f3600e11aef6a3911a04c46152710979869ebfd94d4039438f94`。
- **MAS 沙盒运行态（M01–M05）**：内核 `sandbox_check(65454, NULL, 0) == 1`（同活动监视器 `Sandbox = Yes`），`lsof` 与「设置 → 数据与恢复」核对工作目录与 SQLite 严格位于容器目录内。M02「设置 → 关于」显示「版本 0.5.2 由 Mac App Store 管理更新」，无站外更新控件；M03「设置 → 语言与权限」明示商店版不读取其他应用选区，二进制无 AX/CGEvent/全局快捷键与 `_setPreventsActivation:`/`ResetNoticePanel` 符号。核查系统 `com.apple.sandbox.reporting` 日志检出 0 条应用代码、文件、网络、Powerbox 或 SQLite 拒绝，仅 1 条标准 macOS WKWebView 框架启动探测（`deny(1) mach-lookup com.apple.Safari.SafeBrowsing.Service`，位于 `wry::wkwebview::navigation::navigation_policy`，无害）。
- **真实 WKWebView 第 13 轮抽检与四路径退出保护**：
  - R12-02：在沙盒 WKWebView 切换「专注开发」，核对 SQLite `daily_status` 行 `('2026-12-20', '💻', '专注开发', ...)`。
  - R12-01：新建与编辑清空技能名称或 `SKILL.md` 正文后，焦点自动从下方文本区跳回对应字段并将错误横幅滚入视口；「取消编辑」触发原生 `AXSheet` 放弃确认保护草稿。
  - R12-03 / M04 / C01：经 Powerbox `NSOpenPanel` 打开中文含空格路径 `测试书签 样本/`：Esc 取消后焦点返回「导入 HTML」且 0 写入；0 条与全重复（「保留现有书签」）隐藏联网选项、禁用导入并可用「重新选择文件」直选 `1条-书签 样本.html`；混合重复（1 旧 + 1 新）在「保留现有书签」与「补全缺失信息」间正确切换「本次 1 条」与「本次 2 条」；1、30、31 条样本默认关闭联网，勾选联网后未配服务时 AI 选项保持禁用；旧远程 `favicon_url` 保留原值不自动拉取，编辑器显式展示「加载网站图标」。
  - R12-04：在 860×600、1120×720、1440×900 × 深浅主题共 6 组真实 WKWebView 截图核查，「通用 Markdown」下拉框稳定保持固有尺寸 118 × 22、零截断，工具栏单行无重叠（搜索框宽 289 / 400 / 702 px）。
  - 四路径退出保护（独立验证包）：Markdown 含未保存草稿时，红色关闭按钮 → Esc、⌘W → Return（「继续编辑」）、⌘Q → Esc，以及真实 macOS Dock 菜单（`AXDockItem` → `AXShowMenu` → 退出）→「继续编辑」均弹出原生 `NSAlert`（「保留正在编辑的内容？」）、保留草稿并将焦点返回 `AXTextArea (Markdown)`；再次通过 Dock 退出点「放弃并退出」进程正常结束。
  - C02：自定义 AI 服务输入 `http://model.example.invalid/v1` 立即告警远程须改用 HTTPS，改为 `http://127.0.0.1:11434` 后清除（ad-hoc 临时签名包触发 `SecurityAgent` ACL 阻挡 CLI 写入钥匙串，旧配置重启持久化见[升级与恢复记录](upgrade.md)模拟钥匙串验证）。
- **跨应用桌面提醒浮窗实证（N1、C10）**：前台保持计算器（`com.apple.calculator`）激活，实测两个原生包（layer 101，368 × 134，坐标 1536, 46）：
  - **MAS 预检包（公开 `orderFrontRegardless`）**：后台触发后浮窗在计算器上方可见且不抢焦点，15 s 后自动关闭亦不抢焦点；手动点击关闭按钮 X 立即关闭，但受普通 `NSWindow` 限制按 AppKit 规则激活方寸主应用。
  - **独立验证包（`ResetNoticePanel` / `NonactivatingPanel`）**：从 `airesetalert.com` 触发真实线上公告（`codex:2134162240869916889`，「Codex · 额度重置已完成 / 所有付费用户」），在计算器上方可见且不抢焦点，手动点击关闭按钮 X 立即关闭并**保持计算器处于前台**。
  - **去重、静音、429 退避与坏缓存恢复**：106 条缓存重复拉取更新 `checkedAt` 且零重复弹窗；全平台静音显示「所有平台已静音」；线上实遇 `airesetalert.com` HTTP 429 时显示等待倒计时提示并保留全部 105 条缓存、零弹窗；写入损坏 JSON 后暂停自动检查、首页与详情报错，保存设置前将原始损坏字节完整备份至 `reset-alerts-recovery-1797760361.json`；引言与页脚明确区分公开公告与个人额度。两套隔离 SQLite 均通过 `PRAGMA integrity_check == ok` 与 `PRAGMA foreign_key_check == []`。
- **本机未覆盖边界**：未修改宿主时钟/时区或触发真实系统休眠唤醒；未做人工 VoiceOver 全流程（C09）与真实断网切换；未做正式 Apple Developer ID / MAS 签名、公证、App Store Connect 上传与收据验证（M06–M09）。

## 第十四轮双端 CI 与 Mac 真实 WKWebView 抽检（`aefe55f`）

2026-12-20，基线提交 `aefe55f`（`aefe55fab49e1a86b0ca4b3da4f71b244ce7b79b`，含 R13-01..03、KaTeX 0.18.4 统一与 `[readers]`）。

- **[第十四轮 Windows 预览全绿](https://github.com/BIT-Penry/fangcun/actions/runs/50630519820)**（`codex/windows`，`windows-latest`，14 分 40 秒，全部通过）：
  - `pnpm install --frozen-lockfile` 通过（6.9 s，pnpm 10.34.10，`+ katex 0.18.4`）；`node scripts/release-notices.mjs x86_64-pc-windows-msvc` 覆盖 550 个包，缺失许可文件为 0，`THIRD_PARTY_NOTICES.txt` 仅含单份 `npm: katex@0.18.4`（`rehype-katex@7.0.1`、`@types/katex@0.16.8`），`0.16.47` 命中为 0。
  - Windows Vite 构建：`dictionaryShared-CS25msTM.js` 3.70 kB（gzip 2.05 kB），唯一 KaTeX 分块 `index-HPFNaKCH.js` 275.96 kB（gzip 83.47 kB），入口 `index-DSLeBv-V.js` 834.12 kB。NSIS 静默安装（`fangcun.exe` 25,597,952 B）、`LICENSE` 与 `THIRD_PARTY_NOTICES.txt` 哈希核对及 WebView2 158.0.4370.61 均通过。
  - Step 13（`FANGCUN_TEST_READERS=true`）截取 46 张 PNG、0 张 `failure.png`：1、30、31 条本地书签导入预览取消后书签库保持为空；原生关闭/删除取消、书签重启持久、选图取消、AI 远程 HTTP 警告与回环放行、密码排除、外部 UIA 划词/焦点/剪贴板保护以及 5/5 `[readers]`（Chrome 159.0.8154.59 HTML、Edge 159.0.4402.55 HTML、Chrome PDF、Edge PDF、SumatraPDF 3.6.1）全部通过。目视抽检 `01-home`、`06-translation`、`18-local-preview-31`、`chrome-result` 与 `sumatra-result` 清晰无截断或重叠。
  - Step 15 Windows 后端 `cargo test --release --locked` 143 项通过、0 失败、4 项公网测试跳过（0.79 s）。
  - 同期双分支常规 `macos-latest` CI [Run 50630517594](https://github.com/BIT-Penry/fangcun/actions/runs/50630517594)（`codex/product-quality`，9 分 27 秒）与 [Run 50630519868](https://github.com/BIT-Penry/fangcun/actions/runs/50630519868)（`codex/windows`，8 分 19 秒）均通过：`pnpm install --frozen-lockfile`、前端 70 文件 791 项测试、类型检查、生产构建、`cargo check --locked` 与 Rust 162 项通过（4 项公网跳过）。
- **Mac 真实 WKWebView 第十四轮抽检（`com.fangcun.quality-r14`，`方寸第14轮验证.app`）**：
  - 隔离构建记录位于本机 `output/goal/mac-quality/round14/build_meta.json`，二进制 `Contents/MacOS/fangcun`（28,564,304 B）SHA-256 为 `4339fe540ddcfa33df342b8947f01c1c540afc0def0c45abf152385dd0966ce8`。确认嵌入第 14 轮 `dist/`（`index-CvrcFwlt.js` `5985af5c...`、`index-Bs0bC-v2.js` `14a9d58e...`），二进制与 `Info.plist` 零 `com.fangcun.app` 残留、零 `0.16.47`，严格 `codesign` 通过；隔离 SQLite 注入 5,000 条技能、5,000 条未归类书签与 1 条 KaTeX 词条，退出后 `PRAGMA integrity_check == ["ok"]`、`PRAGMA foreign_key_check == []`，真实用户目录与工作区未触碰。
  - **R13-03 KaTeX 0.18.4 实拍（4 页面 × 深浅主题共 8 张全窗 `screencapture`）**：在 `/tools/markdown`、`/tools/formula`、`/tools/translation`（本机回环 `127.0.0.1:18414` OpenAI SSE 桩）与 `/tools/dictionary`（离线 SQLite `rmsnorm`）渲染复杂公式（上划线、高根号与横线衔接、分式、求和上下限、上下标、下划线）及行内公式；8 张截图均几何清晰、中英混排对齐、0 `.katex-error`、0 符号裁切。发现 1 处轻微外观现象：`/tools/formula` 的「KaTeX 预览」在 WKWebView 居中公式下方显示 macOS 横向滚动条轨道（左右留白充裕、无裁切）。
  - **R13-01 / R13-02 5,000 条真实 WKWebView 分批与滚动**：5,000 + 5,000 隔离 SQLite 启动至首页 AX 就绪耗时 1,397.6 ms。技能库（5,000 条）打开 313.7 ms（「5000 条资料」，首批 60 卡，「已显示 60 / 5000 个技能 · 加载更多」），真实滚轮触发 `IntersectionObserver` 自动加载 712.5 ms（60→120），点击加载更多 826.6 ms（120→240，含滚入触发 IO），筛选 `R14TargetSkill` 1,196.6 ms（含键入）→ 1 卡，「清除筛选」312.0 ms 复位至 60 / 5000，860×600 深浅主题下 R12-04「通用 Markdown」完整显示（118 × 22 px）。书签页（5,000 条未归类）链接视图打开 337.4 ms（48 行，「继续显示 还有 4952 条」），真实滚轮 668.5 ms（4952→4904），点击加载更多 522.3 ms（4904→4808）；文件夹视图切换 262.7 ms（「0 个文件夹 · 5000 条链接」，「继续显示 还有 4952 条」），真实滚轮 623.1 ms（4952→4856），点击加载更多 669.6 ms（4856→4760）。全程滚动顺滑无冻结。
  - **未覆盖边界**：Windows WebView2 实机 5,000 条滚动与 KaTeX 0.18.4 渲染、MAS 沙盒包在 `aefe55f` 上重编（`src-tauri/` 无改动）、真实远端流式模型、宿主休眠/时区切换与 VoiceOver 走查仍待补测。

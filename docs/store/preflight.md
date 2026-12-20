# Mac 沙盒预检

本地预检用于回答两个问题。沙盒能否支持日常的资料整理和文件操作？移除跨应用取词权限和站外更新器后，用户是否仍能完成翻译和查词？这份构建没有商店收据、团队签名或安装器，不能作为正式发行包。

## 隔离范围

| 项目 | 预检构建 | 站外构建 |
| --- | --- | --- |
| 渠道 | `mas-preflight` 与 `VITE_FANGCUN_CHANNEL=mas` 同时生效 | 默认 `standalone`，保留 Mac 与 Windows 功能 |
| 名称与数据 | 方寸商店预检，App ID 为 `com.fangcun.mas-preflight`，使用独立应用容器及同名钥匙串服务 | 方寸，原 App ID 和正式凭据逻辑不变 |
| 权利 | 仅 App Sandbox、出站网络、用户所选文件读写 | 沿用站外配置 |
| 更新 | 禁用启动检查，Rust 不编译更新器、下载与安装命令，配置移除更新端点 | Mac 保留校验更新，Windows 保留原有方式 |
| 翻译与查词 | 应用内输入、主动粘贴、翻译浮窗与生词收藏，保留引擎和 PDF 选项 | 保留平台取词方式 |
| 跨应用行为 | 不编译全局取词快捷键、AX 访问、模拟复制、浮条和鼠标轮询。忽略旧的启用和即时取词偏好，拒绝重新启用 | 保留原有按需授权与设置 |
| 额度提醒 | 保留应用运行时的自绘浮窗，仍需核对焦点、专注模式和用户关闭行为 | 沿用原有机制 |

[构建入口](../../scripts/mas-preflight.mjs)限定本地模式。[渠道检查](../../src-tauri/build.rs)拒绝混用前端、Cargo feature 与 [Tauri 配置](../../src-tauri/tauri.mas-preflight.conf.json)。[命令注册](../../src-tauri/src/lib.rs)和[取词模块](../../src-tauri/src/selection_bar.rs)在编译时隔离，保留手动翻译使用的共用偏好接口。[凭据代码](../../src-tauri/src/ai_service.rs)使用不同的服务名称，测试仅比较常量，不读写钥匙串。

## 2026-12-20 预检证据

基于 v0.5.2 工作区，macOS 26.6.2、Apple Silicon、Rust 1.98.0、Tauri CLI 2.11.4、Node 25.1.0。以下结果仅对应这一份本地预检样本。初次构建核对时未启动应用。其后隔离启动的结果单列如下，未验证 macOS 11 实机或 Intel。

| 检查 | 结果 |
| --- | --- |
| 两端编译隔离 | 默认 Mac 及预检 `cargo check` 通过。Windows x64 仅检查目标依赖树，仍含全局快捷键插件。预检的运行依赖不含 updater、global-shortcut、global-hotkey 和 minisign-verify。 |
| 混用渠道 | 五项构建反例均被阻止，分别是缺预检 Cargo feature、前端渠道不一致、Tauri 配置缺失、重新加入更新器配置、同时选择两个渠道。 |
| 原生回归 | 默认渠道 143 通过，预检渠道 128 通过。两者各保留四项原有公网用例默认忽略，涉及 GitHub 仓库、arXiv、简报源及公告源。开发工具的受限环境阻止回环监听和图像框架，解除该测试环境限制后原样重跑通过。 |
| 网页产物 | TypeScript、Vite 及脚本静态检查通过。包含手动浮窗与粘贴翻译，未见受检的更新、辅助功能和划词动作命令。主 JS 超过 Vite 的 500 kB 提示阈值，保留性能评估项。 |
| 签名与权限 | `codesign --verify --deep --strict` 通过，标志为 `adhoc,runtime`，无团队身份。三项签名权利与清单完全相符。未检出 `com.apple.quarantine`。尚需用活动监视器确认运行中沙盒状态。 |
| 包和二进制 | `com.fangcun.mas-preflight`，arm64，中文，生产力类别，Info.plist 与 Mach-O 最低版本同为 11.0，SDK 15.5。未检出受检 AX、CGEvent 和全局热键符号、正式服务 ID、正式更新端点或本机主目录文本。 |
| 许可 | 包含 `LICENSE` 与 `THIRD_PARTY_NOTICES.txt`，均与输入逐字节一致。保守清单合计 558 项，脚本报告缺失数 0，其中 417 个 Cargo 条目覆盖预检实际解析的 405 个外部 Cargo 包。品牌、字体和第三方服务的授权核实仍需单独完成。 |

本次签名后 `Contents/MacOS/fangcun` 的 SHA-256 为 `dd1d30fd79e91534de083c4cce00bdcd92925dc55832f6e50a3189a7b1d06b3f`，第三方告知文件的 SHA-256 为 `dd5fde69908caef264fd738868b7ef50f13f838e3886ed3a056f7566824bd896`。重新打包后须记录新样本。

## 第 4 轮预检包启动

先在项目内留存上次预检包，重新执行本地构建和审计。2026-12-20 14 时 34 分，系统显示独立标识 `com.fangcun.mas-preflight` 正在运行。专属容器的 Application Support 下生成了 `fangcun.db` 与 WAL、SHM 文件。捕捉窗口时 ScreenCaptureKit 返回 -3811，因此本次仅证明进程和容器建立。不能据此推断界面正常、文件选择、钥匙串、更新隔离、网络或前后台通知已通过。证据保留在 output/goal/mas-round4 下，预检包未使用开发者证书。

### 12 月 20 日再次启动后的交互

15 时 02 分，重新打开第 4 轮独立预检包，校验对象见[隐私清单核查](manifest.md)。实际窗口显示「方寸商店预检」，「关于」只有「由 Mac App Store 管理更新」，未见 GitHub 下载、检查或自动更新开关。「语言与权限」告知商店版不读取其他应用选区，提供手动翻译入口。未观察到辅助功能申请。没有抓包验证联网行为。

通过系统保存面板选择独立临时目录。应用报告 ZIP 备份保存成功，重新选择同一文件可看到文件、替换范围、保持不变内容与安全副本提示。默认焦点在「取消」，点击后回到数据页。退出后 `unzip -t` 核对 fangcun.db 及 manifest.json 两项通过。仅验证合成空库的导出、重选和取消，未实际替换数据。未验证正式签名包、密钥存储或沙盒跨设备迁移。

## 第 7 轮只读复核

2026-12-20 复核了[第 4 轮样本](manifest.md)与当前配置。以下命令在仓库根目录执行，均通过。核对清单中的 6 个文件哈希一致，主程序为 `2c812af5…38d55500`。本地 ad hoc 验签及三项沙盒权利检查通过，558 项许可告知覆盖脚本解析的 405 个外部 Cargo 包。

```sh
node --check scripts/mas-preflight.mjs
plutil -lint src-tauri/mas/Entitlements.plist src-tauri/mas/Info.plist
node scripts/mas-preflight.mjs audit
shasum -a 256 -c output/goal/manifest/package.sha256
```

最后一行仅用于持有该样本及对应本地清单的环境。清单校验只覆盖列出的文件。脚本的 `audit` 读取工作区依赖树和已有包，未执行 `frontend` 中的 JavaScript 命令检查，也未重建、启动或安装应用。它无法证明第 7 轮的源码已经包含在这个包中。下一份候选包需重新留存构建记录、哈希及实机结果。[隐私清单适用性](manifest.md)、[商店资料](listing.md)与外部授权仍需单独核对。

## 第 11 轮提醒窗口与成品复查

第十轮签名后主程序摘要为 `667ef4bc268a835510e4589ceec0c0e2028dc13d209cf589d2401ba5cadc2569`。此前仅查受限符号，遗漏面板组件的私有选择子 `_setPreventsActivation:`。用新增检查重查旧包能复现失败。按 [App Review Guidelines 2.5.1](https://developer.apple.com/app-store/review/guidelines/#software-requirements)，本地预检渠道改用 [NSWindow.orderFrontRegardless](https://developer.apple.com/documentation/appkit/nswindow/orderfrontregardless%28%29)。显示前后校验焦点与可见性，站外 Mac 和 Windows 维持原实现。

第十一轮签名后主程序 SHA-256 为 `b974e2d85ba9c6d9b77b66c8db9a2d9e7b5cf61e431a3c91c4363c86ac3b1242`。构建与独立审计均通过，成品未检出上述选择子或旧面板类，仍含提醒动作和公开窗口方法，告知清单 558 项覆盖实际解析的 405 个 Cargo 包。见 output/playwright/quality/round11/mas-build.log 和 mas-audit.log。[实机测试](../qa/native.md)得到主窗的成功反馈与焦点证据。上游 Tao 注册的 `_wantsKeyDownForEvent:` 仍须审查，不能由这次定向筛查推定所有依赖均满足审核规则。

## 本地复核

在 macOS 仓库根目录执行。需要已安装的项目依赖、离线可用的锁定 Rust 依赖、Command Line Tools 和系统图像框架。测试中本地 HTTP 回环服务只使用合成样例。构建脚本不会启动、安装、上传或公证应用。

```sh
node scripts/mas-preflight.mjs check
node scripts/mas-preflight.mjs test
node scripts/mas-preflight.mjs build
node scripts/mas-preflight.mjs audit
```

- `check` 和 `test` 检查预检的 Rust 依赖树和沙盒权利清单，使用调试缓存。要复核站外渠道，另执行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --offline`。
- `build` 使用独立的 `output/mas-preflight/web` 和 `output/mas-preflight/target`。本地签名仅作用于 `output/mas-preflight/target/release/bundle/macos/方寸商店预检.app`，不更改 `dist`、站外包、系统安装或用户资料。
- `audit` 复核本地签名、[实际权利](../../src-tauri/mas/Entitlements.plist)、[语言与元数据](../../src-tauri/mas/Info.plist)、部分已知的外部符号及正式更新地址。核对 Mach-O 的最低系统版本与 Info.plist 一致，并只读检查 [Apple 限制的隔离属性](https://developer.apple.com/support/upcoming-requirements/requirement-20250218a)。该检查不能证明所有依赖都只使用公开 API，也无法检测所有动态调用。
- 签名前通过 [许可脚本](../../scripts/release-notices.mjs)的 `--preview` 途径生成保守清单，核对本机预检 Cargo 依赖的名称及版本均被覆盖，将项目许可与第三方告知放入 `Contents/Resources`。复核时逐字节比较包内文件。清单额外覆盖站外组件和构建工具，判断更新器是否进入目标二进制时以预检依赖树、原生命令及成品核查为准。
- `frontend` 可单独重建预检网页。仅预览网页无法验证 WebView、沙盒、凭据存取、原生文件对话框或系统权限。若前端已改动，整包需重新构建。

## 在隔离测试账户中验证启动

先在独立系统用户中用完好、签名已复核的预检包做本地测试。以下命令使用完整路径，避免启动同名应用。仅最后一行会打开预检包。不要从 `target/release/fangcun` 直接运行未封装的命令行程序。

```sh
app="$PWD/output/mas-preflight/target/release/bundle/macos/方寸商店预检.app"
codesign --verify --deep --strict --verbose=2 "$app" &&
  codesign -d --entitlements - --xml "$app" | plutil -p - &&
  test "$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")" = "com.fangcun.mas-preflight" &&
  open -n "$app"
```

按 Apple 的[沙盒运行检查](https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox)，在「活动监视器」按进程路径确认选中预检版，打开「沙盒」列并验证显示「是」。检查「设置 → 数据与恢复」仅指向测试用户内的预检容器。记录界面、进程路径及版本，资料路径须脱敏。签名有效和 `open` 返回成功都无法替代这一步。

若有异常，按[沙盒诊断说明](https://developer.apple.com/documentation/security/discovering-and-diagnosing-app-sandbox-violations)在控制台分别添加 `type:error`、`subsystem:com.apple.sandbox.reporting` 和 `category:violation`，复现后仅核对测试进程的相关拒绝记录。macOS 14 起[容器会关联代码签名](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox)，更换签名可能触发容器访问提示。若发生这种情况，暂停测试并检查应用身份、账户和目标容器。不授予访问正式资料的权限，不绕过系统保护。

## 必须由运行验证覆盖的路径

1. 使用独立系统用户与合成数据，先断网启动。确认主窗口与翻译浮窗均未触发辅助功能、输入监控或录屏权限请求。设置中没有站外更新、快捷取词或引导开启辅助功能的入口。
2. 用无敏感信息的文本验证手动翻译、查词和生词收藏。验证手动切换引擎后重启仍保留。检查聚焦和快捷操作，确认其他应用的选区和剪贴板保持不变。
3. 用测试文件读写用户选中路径，覆盖导出备份、恢复、取消、目录只读、拖放、跨启动及中文路径。检查系统沙盒拒绝记录。未经批准，不申请额外文件权限或读取旧版容器，不假设原有用户资料自动迁移。
4. 联网后验证公告前后台提醒、域名打开、浏览器选择和无网络时的错误恢复。拒绝额外权限后仍应可操作。未获授权前不连接收费模型，不写入真实凭据。
5. 最终使用分发身份和目标硬件复核签名、权限、实际最低系统需求、兼容架构、分发许可、隐私清单、商店收据及升级回退。继续以[商店矩阵](README.md)追踪提审条件。

沙盒权限依据 Apple [App Sandbox](https://developer.apple.com/documentation/security/protecting-user-data-with-app-sandbox) 与[用户选择文件访问](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox)。更新渠道参照 [App Review Guidelines 2.4.5](https://developer.apple.com/app-store/review/guidelines/#hardware-compatibility)。正式签名与上传见 [Tauri 的商店流程](https://v2.tauri.app/distribute/app-store/)。预检与站外版功能的最终取舍仍需在正式发布前确认。

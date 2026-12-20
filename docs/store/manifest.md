# M08 · Mac 隐私清单核查

**P1 待验，暂缓放行。** 2026-12-20 只读检查了本地 Mac 商店预检包。缺少 `PrivacyInfo.xcprivacy` 是已证实的成品状态。决定如何申报还缺两项证据，分别是联网功能及供应商对用户数据的实际留存方式，以及静态依赖 AWS-LC 的 SDK 归类。本次没有生成空清单、修改签名、上传或提交审核。

## 哪些规则适用

| 要求 | 对这个原生 Mac 包的判断 |
| --- | --- |
| 收集数据 | [Apple 隐私清单总则](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files)将数据收集信息列为全平台事项。有收集行为时，按类型及真实用途在相应清单记录。还须单独填写 [App Store Connect 隐私问卷](https://developer.apple.com/app-store/app-privacy-details/)，包含相关第三方实践。 |
| 需说明理由的 API | [Apple 对 Required Reason API 的说明](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)和总则都列出 iOS、iPadOS、tvOS、visionOS、watchOS，未列原生 macOS。本包为原生 Mac。当前不因命中下表符号就要求填写 `NSPrivacyAccessedAPITypes`。即使[属性列表字段](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype)标注 macOS 可用，也不能由此推断申报义务。换目标或规则变化须重核。 |
| 第三方 SDK | [Apple 指定 SDK 名单](https://developer.apple.com/support/third-party-SDK-requirements/)覆盖列名 SDK 的各版本及重新打包它们的 SDK。新应用包含或更新时新加入这些 SDK，要提供相应清单，作为二进制依赖使用时还涉及 SDK 签名。其他 SDK 也要根据是否收集数据、支持收集、接触跟踪域或使用需说明用途的 API 核对。应用自己的清单不能替代 SDK 自身所需声明。 |
| 文件位置与格式 | [Apple 打包规范](https://developer.apple.com/documentation/bundleresources/adding-a-privacy-manifest-to-your-app-or-third-party-sdk)规定 Mac 应用放在 `Contents/Resources/PrivacyInfo.xcprivacy`。Mac 框架示例位于 `Versions/A/Resources/`。清单使用属性列表格式，非法键和值可导致上传被拒。 |

## 检查对象和权限用途

样本为 `output/mas-preflight/target/release/bundle/macos/方寸商店预检.app`。可执行文件 SHA-256 为 `2c812af541026927e7f8998d315c302f253783ab511ef1984a97b3bb38d55500`。与[预检说明](preflight.md)早期记录的样本哈希不同。以下结果只适用于这个文件。核对当前工作区调用路径时，基线为 `e115235`，不能据此推断该提交的每项修改均已进入样本。

- 标识 `com.fangcun.mas-preflight`，版本 0.5.2，Mach-O arm64，`LC_BUILD_VERSION` 平台 1，最低系统 11.0，SDK 15.5。严格验签通过，签名标志为 `adhoc,runtime`，无团队身份。未验证商店签名、收据和 Intel 产物。
- 包内 6 个文件，含一个可执行文件、Info.plist、签名资源索引、图标和两份许可文件。没有嵌套框架或隐私清单。`otool -L` 列出的 22 项动态依赖全部位于系统框架目录或 `/usr/lib`。静态编入主程序的代码需另核。
- 以下三项[签名权利](../../src-tauri/mas/Entitlements.plist)均从成品读回为真。权限决定系统允许的操作范围。清单描述实际行为，用户同意和商业授权也需独立验证。

| 权利或能力 | 业务用途与证据 | 仍需实测 |
| --- | --- | --- |
| [App Sandbox](https://developer.apple.com/documentation/security/app-sandbox) | `com.apple.security.app-sandbox`。资料库和提醒缓存使用应用目录。预检与正式版用不同标识。 | 在用户环境核实容器、重开、升级和回退。 |
| [所选文件读写](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox) | `com.apple.security.files.user-selected.read-write`。检出 `NSOpenPanel`、`NSSavePanel` 字符串。[备份与恢复](../../src/features/settings/BackupService.ts)选择 ZIP 后检查类型、大小及完整性。[Markdown](../../src/features/tools/LocalTools.tsx)选择保存目标。 | 核对取消、只读路径、云端未下载文件、关闭后再打开和越出授权范围时的反馈。 |
| [出站网络](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.network.client) | `com.apple.security.network.client`。[服务登记](services.md)覆盖公开公告、联网补全、翻译、查词、模型、论文和网络工具。没有网络服务端权利。 | 针对每个服务核对初始状态、显式操作、关闭、撤回和重启。商店渠道另验不请求站外更新。 |
| 系统框架 | `SecItem` 系列符号与[钥匙串凭据](../../src-tauri/src/ai_service.rs)一致。[本地识别](../../src-tauri/src/image_tools.m)使用 Vision 处理用户提供的图像。可见 CloudKit 链接，未见 iCloud 权利或 `CKContainer` 标记。 | 验证真实分发身份下的钥匙串读写、取消和离线 OCR。单凭链接不足以认定用户资料被同步。没有读取个人钥匙串。 |

## 第三方 SDK 核对

1. 对照 Apple 当日名单的 86 项记录，检查随包告知文件的 558 条记录及锁定的 arm64 预检运行依赖树。树中去重后 304 个包版本，含方寸自己。比较时按 ` / ` 拆分别名，去除 npm 命名空间，忽略大小写和非字母数字。未发现直接同名项。告知文件还覆盖站外渠道和构建工具，名称匹配不能排除静态合并、分叉和重打包。
2. **需要确认 AWS-LC 的归类。** 依赖链包含 `reqwest 0.13.4 → rustls 0.23.43 → aws-lc-rs 1.18.0 → aws-lc-sys 0.44.0`。主程序内有 `_AWSLC_` 前缀符号。随包告知文件第 6179 行说明其分叉历史，[上游项目](https://github.com/aws/aws-lc)也说明包含来自 BoringSSL 和 OpenSSL 的代码。Apple 列名 BoringSSL / openssl_grpc 和 OpenSSL，未单列 AWS-LC。没有找到明确覆盖该分叉的官方判定。本机这两个 crate 源码目录未见 `PrivacyInfo.xcprivacy`。
3. 由发行方对照实际构建来源与产物，向供应商或 Apple 核实这里的分叉是否属于重新打包，保存版本、结论和可复核依据。若适用，取得有清单的依赖并按发布形态正确打包，另核二进制 SDK 签名适用性。禁止根据字符串相似直接代填。系统 WebKit、SQLite C 代码也不等同于名称类似的第三方插件。

## API 用途与理由码证据

下列代码用于解释检查结果。**本包未据此填报任何理由码。** 类别名省略 `NSPrivacyAccessedAPICategory` 前缀。若将来支持需填报的平台，应核实实际调用方、用途、派生信息的去向，再按 [Apple API 名录](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype)和[理由定义](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons)重做判断。

| 类别 | 检查结果 | 理由码判断 |
| --- | --- | --- |
| FileTimestamp | 主程序导入 `_stat`、`_fstat`、`_fstatat`、`_lstat`。[已有数据库检查](../../src-tauri/src/database_backup.rs)对容器内路径执行存在性检查。[备份选择](../../src/features/settings/BackupService.ts)对用户明确选择的文件执行 `stat`。 | 容器内文件元数据可对照 `C617.1`，所选文件可对照 `3B52.1`。尚未将每个调用点逐一归属。备份界面显示归档内部创建时间，不能据此选文件系统时间展示用途。 |
| DiskSpace | 导入 `_statfs`、`_fstatfs`。静态 SQLite 符号和锁定的 `libsqlite3-sys 0.30.1` 一致。其 `sqlite3/sqlite3.c` 第 44078、44827、46249 行附近对文件系统类型、只读标志及锁定方式作判断。此为依赖源码线索，未证明二进制中所有调用均来自这些分支。 | 未发现向用户展示磁盘容量或按剩余容量改变可见行为的证据。不能据此选 `85F4.1` 或 `E174.1`。文件自身大小与磁盘剩余容量应分开。 |
| SystemBootTime | [刷新冷却](../../src-tauri/src/reset_monitor.rs)和[测速](../../src-tauri/src/speed_test.rs)使用 Rust `Instant`。成品导入 `_clock_gettime`、`_clock_gettime_nsec_np`，未见 `mach_absolute_time`、`systemUptime`。 | 不能由计时功能直接推出命中受列 API。若实际调用受列 API 计算应用内间隔或计时，再核对 `35F9.1` 及其外发限制。 |
| UserDefaults | 未见 `NSUserDefaults`、`standardUserDefaults` 标记。网页存储、钥匙串和 SQLite 各有独立实现。 | 没有足够证据使用 `CA92.1`。该码对应仅应用自身可访问的用户默认值。 |
| ActiveKeyboards | 未见 `activeInputModes` 标记。 | 普通键盘快捷键不足以推断正在读取已启用的键盘列表。 |

## 数据收集申报草表

Apple 将能在实时请求所需时长之外继续访问传出设备的数据视为收集。先确认接收者是否属于开发者或相关第三方、是否留存及留存目的。用户点选并不自动满足[可选披露的全部条件](https://developer.apple.com/app-store/app-privacy-details/)。不应将一次授权后持续发生的收集当作单次反馈。以下均为待判定候选，[类型名称](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatype)省略 `NSPrivacyCollectedDataType` 前缀。

| 路径 | 核实哪些信息 | 可能涉及的类型 |
| --- | --- | --- |
| 仅在本机操作 | 书签库、提示词、技能、备份、OCR、全局搜索。确认关闭可选联网后数据没有离开设备。 | 本地处理本身没有传出设备。外部补全、远程插图和 AI 处理另列。 |
| 翻译、查词、公式、AI 整理与截图 | 文本、用户保存的背景、图片和配置服务。区分本机模型、用户自选远程端点及内置服务。核实日志、训练用途、留存、账户关联。 | `OtherUserContent`、`PhotosorVideos`。存在账户级别关联信息时另核 `UserID`。 |
| 书签补全、远程图片、论文检索 | 网址、网页摘要、图片来源、搜索词。确认是否记录用户浏览内容、检索历史或订阅偏好。 | 按具体含义判定 `BrowsingHistory`、`SearchHistory`、`OtherUserContent`。不能把全部网址请求直接归为浏览历史。 |
| IP 检测、测速及其他联网服务 | [服务登记](services.md)已有 IPLogs 访问日志保留 30 天的线索。区分出口 IP、推断位置、测速结果、长期标识及一般传输元数据。核对供应方角色和留存范围。 | 实际推断并收集粗略位置时核 `CoarseLocation`。性能数据、其他诊断或设备级标识须按用途逐一判断，不把出口 IP 直接等同于设备 ID。 |

- 对确认收集的每种数据，在 `NSPrivacyCollectedDataTypes` 内分别记录 `NSPrivacyCollectedDataType`、`NSPrivacyCollectedDataTypeLinked`、`NSPrivacyCollectedDataTypeTracking`、`NSPrivacyCollectedDataTypePurposes`。只有实际用于提供功能时才采用 [`NSPrivacyCollectedDataTypePurposeAppFunctionality`](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatypepurposes)。工具自身的使用目的不能代替供应方实际用途。
- 当前未见 `ATTrackingManager` 或 `NSUserTrackingUsageDescription` 标记，仍需查明合作方是否实施 Apple 定义的跟踪。`NSPrivacyTracking` 为真时按规则填写 `NSPrivacyTrackingDomains`，只列从事跟踪的域。不要将普通网络端点清单复制为跟踪域。
- 对照[隐私政策草案](privacy.md)和[服务登记](services.md)，逐项保存调用触发条件、接收方、保留期限、删除办法及证明来源。尚无依据声明「不收集」或把所有关联和跟踪字段设为假。

## 复核与放行条件

原始证据在本机 `output/goal/manifest/`。包括包文件哈希、签名和权限、动态依赖、导入符号、Objective-C 方法名、标记摘要、Cargo 树与静态链接证据。检查覆盖单个 arm64 包。符号、源码、许可和字符串只作交叉验证，动态调用、系统内部实现、服务端处理和其他架构仍存在盲区。

在仓库根目录执行下列只读核查，检查前先确认包路径及哈希。若已重建，以新样本重新留证，不能混用旧结果。

```sh
app='output/mas-preflight/target/release/bundle/macos/方寸商店预检.app'
bin="$app/Contents/MacOS/fangcun"
shasum -a 256 -c output/goal/manifest/package.sha256
codesign --verify --deep --strict "$app"
codesign -d --entitlements - --xml "$app"
find "$app" -name '*.xcprivacy' -o -name '*.framework'
otool -L "$bin"
nm -uj "$bin" | sort -u
cargo tree --locked --offline --manifest-path src-tauri/Cargo.toml \
  --no-default-features --features mas-preflight --edges normal \
  --target aarch64-apple-darwin -i aws-lc-sys
```

- [ ] 完成第三方 SDK 归类与实际数据留存核实，记录每种数据的关联、跟踪和[收集用途](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests)。同步更新隐私政策、授权提示和商店问卷。
- [ ] 对适用的应用和 SDK 分别准备清单，在封包签名前纳入对应资源目录。对最终成品核对路径、枚举和值类型。`plutil -lint` 仅检查属性列表语法，另按 [TN3181](https://developer.apple.com/documentation/technotes/tn3181-debugging-invalid-privacy-manifest) 排查非法字段。
- [ ] 本机当前选择 Command Line Tools。需用完整 Xcode 对最终归档执行 Organizer 中的 Generate Privacy Report，核对应用与各 SDK 的汇总、人工数据流登记和问卷，再验证目标架构及分发签名。正式提交另需明确授权。

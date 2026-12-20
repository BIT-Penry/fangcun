# W04 · Windows 本地文字识别

**P1 已获准接入，待实机验收。** 2026-12-20，用户允许方寸在逐次点选后，将一张本机原图的路径交给已安装的 Microsoft PowerToys Advanced Paste 做本机识别。保留 NSIS 分发，方寸不安装组件、不更改系统策略、不注册新包身份。用户未授权将图片发给模型、云端或其他工具。权限只涵盖本节指定动作。

## 产品范围

- [Windows 构建](../../src-tauri/tauri.windows.conf.json)使用 NSIS，[现有 CI](../../.github/workflows/windows-preview.yml)未见额外的 MSIX 身份注册步骤。Tauri 标识不能代替 Windows 包身份。此路线使用 PowerToys 自己的识别功能，不依赖方寸具备包身份。
- [工具箱](../../src/features/tools/toolCatalog.ts)保留「文字识别」和 OCR 搜索词。[校对页](../../src/features/tools/ImageTools.tsx)支持粘贴文字、合并与恢复断行、校对、复制及草稿保护。可选识别通过原生文件选择器单选本机图片。入口应明确说明所用引擎、处理范围与结果如何写入。没有合适的工具时仍可手动校对。
- Mac [识别实现](../../src-tauri/src/image_tools.m)使用 [Apple Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images) 在设备上识别简体中文和英文。两端一致性的目标是交给方寸一张图，得到可编辑、可复制的识别结果。二维码解码、模型图片翻译和公式转写另验。

## PowerToys 技术核查

以下按微软 [v0.102.2933.0 发布说明](https://github.com/microsoft/PowerToys/releases/tag/v0.102.2933.0)与同一标签的源码核对。0.102 版新增此命令行工具。不能仅凭安装了 PowerToys、装有 Text Extractor 或显示版本号就认定可用。

| 项目 | 官方依据与验收要求 |
| --- | --- |
| 系统与路径 | [安装指南](https://learn.microsoft.com/en-us/windows/powertoys/install)列出 Windows 10 2004（19041）及以上或 Windows 11、64 位处理器和 WebView2。该页将当前用户安装位置写作 `Local\Programs`，但此版 [WiX 引导程序](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/installer/PowerToysSetupVNext/PowerToys.wxs)与 [MSI 配置](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/installer/PowerToysSetupVNext/Product.wxs)默认使用 `%LOCALAPPDATA%\PowerToys`，x64 计算机范围安装使用 `%ProgramFiles%\PowerToys`。升级可保留旧路径，目录也可自定义。实际以目标机核对结果为准。 |
| 实际程序 | [命令映射](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/tools/CliShim/CliShimManifest.props)指向安装目录下的 `WinUI3Apps\PowerToys.AdvancedPaste.Cli.exe`。限定可信安装位置和实际目标，不从 PATH、当前目录或用户输入解析命令。 |
| 签名 | 微软 [ESRP 发布签名配置](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/.pipelines/ESRPSigning_core.json)将上述 EXE、同名 DLL 和引擎 DLL 列为签名及验证对象。尚未取得目标机实物验证签名。验收时核对文件版本、有效 Authenticode 信任链及签名者 Microsoft Corporation，不能只看文件名或公司描述。若需全程离线验证，微软要求 [WinVerifyTrust 使用缓存限定标记](https://learn.microsoft.com/en-us/windows/win32/api/wintrust/ns-wintrust-wintrust_data)。缺少信任证据时保留校对，不放宽校验。 |
| 图片 | 微软[端到端样例](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/src/modules/AdvancedPaste/AdvancedPaste.CLI/E2E/README.md)使用 PNG。其[解码逻辑](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/src/modules/AdvancedPaste/AdvancedPaste/Helpers/DataPackageHelpers.cs)根据系统已注册的 BitmapDecoder 取得扩展名并尝试解码。方寸应限定允许格式，至少用 PNG、JPEG 分别验证。不可保证每台电脑都支持相同格式。 |
| 语言 | [OCR 实现](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/src/modules/AdvancedPaste/AdvancedPaste/Helpers/OcrHelpers.cs)按用户的语言顺序选择首个匹配的已安装识别语言，无匹配时尝试按用户配置创建引擎。空白结果会报错。不能预设中英混排、自动切换语言或缺语言包时仍可用。 |

**固定调用范围**　按微软 [CLI 使用说明](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/doc/devdocs/modules/advancedpaste.md)，将下列参数分别传给已核实的程序。方括号内仅表示用户点选的单个本机原图绝对路径。

```text
transform --action image-to-text --input [本机原图路径] --stdout
```

两端参数均不可省略，省略会默认使用系统剪贴板。方寸不通过剪贴板交换图片或结果，不创建临时图片，不从标准输入传图片，不自动调用其他动作或模型。只在用户主动复制校对稿时改写剪贴板。退出码 0 后仍需检查成功得到非空文本，1 表示运行失败，2 表示参数错误。不要向用户显示含路径或原文的原始日志。

**隐私提示**　[微软说明](https://learn.microsoft.com/en-us/windows/powertoys/advanced-paste)将图片取字列为本地 OCR。选择此操作时 PowerToys 进程可读取整张原图，路径也可能被系统进程记录看到。工具启动会加载自身配置、策略和凭据库等快照。[命令入口](https://github.com/microsoft/PowerToys/blob/v0.102.2933.0/src/modules/AdvancedPaste/AdvancedPaste.CLI/Program.cs)会初始化工具日志，尝试记录命令类别和成功状态的遥测事件，帮助命令也经过该逻辑。仅凭这些源码无法判断实机是否上传诊断。方寸不读取该工具的凭据，不选择 AI 提供商，不应承诺外部工具绝无联网或诊断记录。除非用户实际选择识别，避免启动 CLI。

## Windows 验收

[托管环境](https://github.com/actions/runner-images)的 `windows-latest` 核查时指向 Windows Server 2025。[软件清单](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-VS2026-Readme.md)版本 20261213.340.1 未列 PowerToys。清单没有列出某项软件仅代表没有预装保证。现有 CI 的下载、构建和安装步骤需要联网，不能将整个作业称为断网验证。

1. **无需安装额外组件的检查**　已有测试产物可离线验证文件选择取消、缺工具、签名失败、无效输入、白名单范围和错误反馈。[界面测试](../../src/features/tools/ImageTools.test.tsx)模拟原生命令返回，[桌面脚本](../../scripts/windows-product-fixture.ps1)的预置文字只能证明校对流程。运行前记录宿主版本及是否有受信引擎，缺少时将图片实测标为未执行，不自动下载安装任何工具、语言包或模型。
2. **需要实机的检查**　使用已有受信引擎和识别语言包的 Windows 10 与 11 x64 隔离测试机，记录系统、方寸、PowerToys 实际版本和签名结果。断网后从已安装方寸选择包含合成文字的 PNG 和 JPEG。逐行对照纯中文、纯英文、混排、数字及旋转图，记录识别差异、行序与等待时间。不得预先注入答案。
3. **异常与隐私**　验证空白、超限、损坏、网络位置、非本机占位文件、策略受限、缺语言、连续选择、超时及取消。识别过程中追加的文字不能丢失，迟到结果不能覆盖新内容。检查剪贴板未改变、不生成临时图片、方寸日志不含原文及本机路径。再对照诊断策略复查工具进程实际行为。联网图片传输和云端后备均不在授权范围。
4. **分发与回退**　核对[商店政策 10.2.4 与 10.2.9](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)中的依赖、安装及签名要求。分别验证只安装方寸、另有兼容引擎、引擎升级或移除。用户的数据库、偏好和未完成的草稿必须保持可用，手工校对不依赖 PowerToys。

## 其他路线与适用边界

| 路径 | 官方支持边界 | 对方寸的决定 |
| --- | --- | --- |
| 纯 NSIS 直接调用 `Windows.Media.Ocr.OcrEngine` | [命名空间说明](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr)明确要求桌面应用具备包身份。[类本身](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine)在 Windows 10 已提供。 | 操作系统存在此类或个别机器可调用，均不能证明当前分发模式受支持。不能以 PowerShell 临时调用、加载 WinRT 类型成功或一次试跑作为商用兼容依据。 |
| 保留 NSIS，附带外部位置身份包 | [微软打包比较](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/packaging/)列明此方式可以继续用 EXE 安装器并具备包身份。自 Windows 10 2004，内部版本 19041 起适用。[手动注册指南](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/grant-identity-to-nonpackaged-apps)要求身份包、可执行文件清单与受信签名匹配。 | 此路线未获授权。原程序仍由 NSIS 安装。需增加身份包构建、签名、注册、升级与卸载处理。身份成立是前提，微软上述通用说明没有对方寸的具体 OCR 组合做运行保证。旧系统及未注册用户继续使用校对。 |
| 完整 MSIX | [应用打包方式](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/modernize-packaged-apps)提供包身份。 | 会改变安装、更新和文件访问行为。现阶段不迁移。 |
| Windows App SDK 新版 Text Recognition | [微软 OCR 指南](https://learn.microsoft.com/en-us/windows/ai/apis/text-recognition)和[硬件支持表](https://learn.microsoft.com/en-us/windows/ai/apis/)的文字识别行要求 Copilot+ PC 的 NPU，未提供通用 CPU、GPU 路径。[运行要求](https://learn.microsoft.com/en-us/windows/ai/apis/troubleshooting)还涉及包身份和 `systemAIModels` 能力。 | 无法覆盖普通 x64 电脑。不能把其他 Windows AI 功能的 CPU 或 GPU 支持推及 OCR，也不能靠安装 Windows App SDK 来补身份。 |
| 启动截图工具或使用 WebView2 | [截图工具协议](https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-snipping-tool)描述图像和视频捕获。回调及兑换文件令牌有身份约束，没有从任意图片直接返回识别文本的流程。[Chromium 的 TextDetector 说明](https://developer.chrome.com/docs/capabilities/shape-detection)也不保证每个平台都返回文字。 | 没有找到 WebView2 在目标范围内稳定提供中英文字识别的官方保证。不启用实验开关、不模拟按键、不后台轮询剪贴板。 |

**身份路径的技术起点。** [现有 Rust 依赖](../../src-tauri/Cargo.toml)锁定 `windows 0.61.3`。本机只读核对发现该版本已有 `Media_Ocr`、`Graphics_Imaging`、`Globalization` 和 `Win32_Storage_Packaging_Appx` 功能开关。可在获准后优先使用已有绑定，评估仅启用所需模块，不随包携带通用模型。仍需在 Windows 构建和运行后判断体积、耗时、权限与稳定性。OCR 语言包由用户或管理员管理，缺少时不擅自安装。

## 用户已有工具能做什么

| 工具 | 适合的操作 | 能否算方寸自动识别 |
| --- | --- | --- |
| Windows 11 截图工具 | 新版可按 [Win + Shift + T](https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows)选区取字。没有该快捷键时可截图后选[「文本操作 → 复制所有文本」](https://support.microsoft.com/zh-cn/windows/apps/use-snipping-tool-to-capture-screenshots)。微软说明在设备上完成识别。 | 手动复制和粘贴，只计校对。 |
| [PowerToys Text Extractor](https://learn.microsoft.com/en-us/windows/powertoys/text-extractor) | 选区提取到剪贴板。其默认按键也为 Win + Shift + T，取决于已启用的工具和快捷键设置。只能识别已安装对应 OCR 语言包的语言。 | 手动取字。不能假设该按键一定唤起微软截图工具。 |
| [PowerToys Advanced Paste](https://learn.microsoft.com/en-us/windows/powertoys/advanced-paste) 的 Image to text | 有本地 OCR 动作。[0.102 发布说明](https://github.com/microsoft/PowerToys/releases/tag/v0.102.2933.0)确认已加入命令行工具。用户已有兼容版本时，可以评估把文件交给该动作并读回文本。 | 手动使用只计校对。已批准的调用仅限前述本地 OCR 动作，须单独验收，不能宣称所有电脑都内置支持。 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | 用户自行安装的命令行 OCR 引擎可本地运行。需要检查[语言模型](https://tesseract-ocr.github.io/tessdoc/Data-Files.html)，简体中文和英文应分别核对 `chi_sim` 和 `eng`。 | 当前授权不包括此工具。内置引擎另涉及依赖、语言数据、许可、体积及签名，当前不引入。 |

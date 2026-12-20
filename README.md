<div align="center">
  <img src="src-tauri/icons/icon.png" width="88" alt="方寸图标">
  <h1>方寸 · Fangcun</h1>
  <p><strong>把书签、提示词和 Agent Skills 收在本机，一次搜索就能找回。</strong></p>
  <p>适用于 macOS 和 Windows，免费开源，无需注册。还可以在网页和 PDF 里划词翻译，按研究方向追踪 arXiv 论文。</p>
  <p>
    <strong>下载 v0.5.2</strong> &nbsp;·&nbsp;
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/Fangcun_0.5.2_aarch64.dmg"><strong>Mac · Apple 芯片 · DMG</strong></a>
    &nbsp;&nbsp;│&nbsp;&nbsp;
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/Fangcun_0.5.2_windows_x64-setup.exe"><strong>Windows · x64 · EXE</strong></a>
  </p>
  <p>
    <a href="https://github.com/BIT-Penry/fangcun/releases/tag/v0.5.2">v0.5.2 更新日志</a>  ·
    <a href="#安装与升级">安装与升级</a>  ·
    <a href="docs/usage.md">使用指南</a>  ·
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/SHA256SUMS.txt">SHA-256 校验值</a>
  </p>
</div>

> [!WARNING]
> **v0.5.2 使用提醒**　部分删除和放弃编辑操作可能在你确认前就已执行。请先保存工作、[创建数据库备份](docs/usage.md#备份与恢复)，暂缓删除重要资料。导入少量书签时「导入后补全卡片资料」可能已勾选，会访问网站，还可能调用 AI。含私密链接时请先[查看导入说明](docs/usage.md#导入书签与联网选择)。

| macOS · 最近更改的资料 | Windows · 首次添加资料 |
| :---: | :---: |
| [![Mac 上的方寸首页，含置顶书签和论文追踪](docs/assets/screens/home.png)](docs/assets/screens/home.png) | [![Windows 上的方寸首页，可导入书签、写提示词和导入技能](docs/assets/screens/windows-home.png)](docs/assets/screens/windows-home.png) |

[快速上手](#快速上手) · [划词翻译](#划词翻译) · [书签与搜索](#书签与搜索) · [论文与简报](#论文与简报) · [工具箱](#工具箱) · [数据与隐私](#数据与隐私) · [参与开发](#参与开发)

**v0.5.2 新增**　Mac 和 Windows 均支持[额度重置提醒](#额度重置提醒)。从首页查看 Codex、Gemini（Antigravity）和 Claude Code 的最新公告，切到其他应用时也能收到桌面提醒。

**候选版尚未发布**　上方 v0.5.2 下载包不含以下改动。[查看改动与界面预览](docs/releases/next.md)

- 添加和导入书签默认在本机处理。保留网站图标地址，只有在单条书签编辑器点「加载网站图标」才请求远程图标。技能与公式预览中的外部图片也可逐张加载。
- 首页可调整模块顺序，置顶超过 4 个工具时可点「全部置顶」。提示词正文为空时会提示尚未保存，确认删除后暂时停止编辑。
- Mac 暂停下载后重新检查同一更新包可保留进度。Windows 可粘贴文字校对，另有[可选的 PowerToys 本机取字](docs/usage.md#windows-文字识别)，真实图片识别仍待实机验证。

## 安装与升级

| v0.5.2 | Mac · Apple 芯片 | Windows · x64 |
| --- | --- | --- |
| 安装 | [下载 DMG](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/Fangcun_0.5.2_aarch64.dmg) 或 [备用 ZIP](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/Fangcun_0.5.2_aarch64.app.zip)，拖入「应用程序」 | [下载 EXE](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.2/Fangcun_0.5.2_windows_x64-setup.exe)，运行安装向导 |
| 升级 | v0.4.0 起可在「设置 → 关于」检查更新 | 退出方寸，手动安装新版 |
| 划词快捷键（需开启） | `⌘⇧T` | `Ctrl+Alt+T` |
| 本机图片文字识别 | 支持 | 暂不支持 |

升级前请在「设置 → 数据与恢复」创建备份。Mac 版未经 Apple Developer ID 签名和公证，Windows 安装包未做发行商签名。请按[安装指南](docs/usage.md#安装与升级)核对文件，遇到校验不符或恶意软件警告时停止安装。

**Mac 下载中断**　v0.5.1 和 v0.5.2 在慢速网络下可能超过 3 分钟的下载时限。可重试，或使用上方 DMG、ZIP 手动安装。[查看失败处理方法](docs/usage.md#mac-下载更新失败怎么办)

## 快速上手

1. **导入资料**　在首页点「导入浏览器书签」，选择浏览器导出的 HTML 文件。检查导入选项，不需要联网时取消勾选「导入后补全卡片资料」。也可以点「写一条提示词」，保存常用指令。
2. **找回并复制**　在方寸中按 `⌘K` 或 `Ctrl+K`，输入标题或正文中的关键词。用方向键选中书签或提示词，按 `⌘C` 或 `Ctrl+C` 复制链接或正文。
3. **打开工具**　在同一搜索框输入「翻译」或「配色」，选中工具后按回车。基础资料管理和有道极速翻译都无需配置 API Key。

<details>
<summary>查看分步引导示例</summary>

引导会带你进入实际页面。每组默认只出现一次，可勾选「下次仍显示」。在「设置 → 通用」可以重看或关闭引导，也可以单独关闭悬停提示。

![首次进入工具箱，跟随引导认识分类和搜索框](docs/assets/screens/guide.gif)

</details>

## 划词翻译

在「工具箱 → 翻译 → 划词设置」开启浮条。阅读网页或文字版 PDF 时，选中英文，点「译」看中文，点「词」查看释义，按 `Esc` 收起。也可以单独开启划词快捷键。有道极速无需 API Key，翻译时会将原文发给翻译服务。

![Windows 实测，在 Edge 内置 PDF 里选中两句英文，方寸在选区旁显示完整中文译文](docs/assets/screens/windows-edge-pdf.png)

Windows 上已实测 Chrome 和 Edge 的网页、两者内置的 PDF 阅读器以及 SumatraPDF。仅 Edge 内置 PDF 和 SumatraPDF 可能临时复制选区并尝试还原剪贴板，系统剪贴板历史仍可能保留选区。[了解取词方式与手动粘贴](docs/usage.md#windows-划词)

## 书签与搜索

在「书签 → 导入 HTML」中逐个导入不同浏览器导出的文件。导入前可检查重复和无效链接，导入后保留原有文件夹层级。方寸独立保存这些书签，不会改写浏览器里的收藏。

在「设置 → 通用 → 默认浏览器」选择 Chrome、Edge、Firefox 或跟随系统。Mac 还可选择 Safari。搜索结果中点「打开网页」会使用你选的浏览器，按回车则进入书签编辑。

**“上次那个能从图片里提取配色的网站，叫什么来着？”**

打开「智能寻签」，说说你记得的用途。方寸先在本机找出候选。想让 AI 帮你挑，可以先看一遍候选资料，移除不想发送的条目，再点「确认发送」。

![从方寸首页进入书签，输入“从图片提取配色的网站”，从两条本地候选中找回 ColorKit](docs/assets/screens/finder.gif)

本文演示动图使用示例资料，AI 回复、译文和网络检测结果均为模拟数据。

<details>
<summary>全局搜索 · 输入「论文」，直接复制摘要润色提示词</summary>

![按下 ⌘K，输入论文，用方向键选中论文摘要润色并按 ⌘C 复制](docs/assets/screens/search.gif)

</details>

<details>
<summary>常用书签 · 把 Zotero 置顶到侧栏</summary>

![在文件夹视图打开学术写作，置顶 Zotero，再回到全部书签](docs/assets/screens/bookmark-folders.gif)

</details>

<details>
<summary>提示词 · 按标签整理常用指令，随手复制</summary>

![切换到按标签分组，复制图表检查提示词](docs/assets/screens/prompt-groups.gif)

</details>

<details>
<summary>技能库 · 打开 paper-reader，查看和复制阅读笔记模板</summary>

可以从 GitHub、Markdown 或 ZIP 导入技能。更新前可对比正文变化，导入时不会执行脚本。

![从技能库打开 paper-reader，查看研究问题、方法与证据、局限并复制正文](docs/assets/screens/skill-reader.gif)

</details>

## 论文与简报

在首页打开「论文追踪」，按研究方向订阅 arXiv。输入英文关键词和学科代码即可检索，无需 AI。看到感兴趣的标题，展开读摘要，再决定是否打开 PDF 或收藏到书签。

<details>
<summary>新建订阅 · 用中文描述研究方向，生成英文检索词</summary>

![在首页新建订阅，生成关键词，排除综述，检索近三天的论文](docs/assets/screens/paper-subscription.gif)

</details>

<details>
<summary>AI 解读 · 从一篇摘要中读出研究问题、方法和贡献</summary>

解读时只发送所选论文的标题与摘要，同一版本的完整解读会保存在本机。[查看检索规则与重试方法](docs/usage.md#论文追踪)

![展开室内导航论文，查看中文解读，收起后保留一句话结论](docs/assets/screens/paper-reading.gif)

</details>

<details>
<summary>每日简报 · 筛选具身智能资讯，收藏到书签</summary>

在「自定义首页」中开启简报，可按基模与 AI、具身智能、低空经济筛选，离线也能回看当天的缓存。

![切到具身智能，收藏有关室内导航的文章，再查看全部简报](docs/assets/screens/daily-brief.gif)

</details>

## 工具箱

v0.5.2 的[工具箱](docs/assets/screens/tools-preview.png)有 15 个工具，首排推荐翻译、公式识别和额度重置提醒。按 `/` 输入关键词，只有一个结果时按回车即可打开。点图钉可以置顶常用工具。[查看各工具用法](docs/usage.md#工具箱常用的小工具随手打开)

| 想做的事 | 打开这些工具 |
| --- | --- |
| 读外文资料 | 翻译、查词、单词本 |
| 整理图片和公式 | 文字识别（仅 Mac）、公式识别、图片处理 |
| 写作与开发 | 文本处理、Markdown、JSON 工具 |
| 制图和日常操作 | 颜色工具、二维码、时间转换 |
| 了解当前网络 | 网速测量、IP 纯净度 |

**给论文折线图配色**时，先选主色，切换到柱状图或表格看效果，再打开灰度预览，看看黑白打印时能否分清各组。满意后可以直接复制 Matplotlib 或 LaTeX 代码。

![在颜色工具里选青绿，切换柱状图、灰度和表格，最后回到折线图](docs/assets/screens/color-palette.gif)

<details>
<summary>AI 配色 · 保留朱砂主色，给另外三条曲线配冷色</summary>

![输入配色需求，从三组推荐中选中烟岚，预览并保存到我的色板](docs/assets/screens/ai-palette.gif)

</details>

<details>
<summary>翻译 · 按 ⌘ Return 或 Ctrl+Enter 翻译英文段落，复制译文</summary>

有道极速无需 API Key。也可以选用自己的 AI 服务，或开启划词浮条，在其他应用里查词和翻译。

![打开翻译工作台，粘贴室内导航的英文段落，查看逐步显示的译文并复制](docs/assets/screens/translation.gif)

</details>

<details>
<summary>文本处理 · 合并从 PDF 复制的断行，保留段落</summary>

![对比开关前后的英文段落并复制本机处理结果](docs/assets/screens/pdf-text.gif)

</details>

<details>
<summary>公式识别 · 把截图转成 LaTeX，边修改边预览</summary>

需在智能服务中选择支持图片输入的模型。

![识别正态分布密度函数，把 p(x) 改为 f(x)，预览并复制独立公式](docs/assets/screens/formula.gif)

</details>

<details>
<summary>网速测量 · 依次查看延迟、下载和上传</summary>

测量会访问 Cloudflare 并消耗网络流量。演示中的数值仅用于说明界面。

![测速表盘依次显示三个阶段，完成后查看延迟与双向带宽](docs/assets/screens/speed.gif)

</details>

<details>
<summary>IP 纯净度 · 切换节点后，看看公网出口有没有变化</summary>

点「检测本机 IP」才会向 [IPLogs](https://iplogs.com/docs) 发起查询。公网地址默认隐藏。切换节点后留在同一页，点「重新检测」即可比较出口。代理特征分越高，说明代理特征越明显。近期滥用记录单独列出。

使用分流时，方寸和浏览器可能走不同出口。点「用 IP.SB 对照」会打开浏览器，比较前请先核对两边的地址。

![用两组示例数据演示出口变化，地址始终隐藏](docs/assets/screens/ip.gif)

</details>

## 额度重置提醒

从首页点选 Codex、Gemini（Antigravity）或 Claude Code。首次使用时自动检查默认关闭，可以选择「仅检查一次」或「开启自动检查」。选中一条公告就能查看时间线、适用范围和来源。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screens/reset-alerts-dark.png">
  <img src="docs/assets/screens/reset-alerts.png" alt="额度重置提醒。左侧按平台和类型筛选，右侧查看适用范围、时间线与公告原帖">
</picture>

*图中使用示例公告。时间按本机时区显示，重置卡发放后需自行兑换。*

开启自动检查后，首次同步只载入记录。此后遇到新预告、重置完成或重置卡发放时，方寸在前台弹窗，在后台显示桌面浮窗。在「工具箱 → 额度重置提醒 → 提醒设置」可以单独关闭某个平台的弹窗。[查看设置与测试方法](docs/usage.md#额度重置提醒)

公告由第三方网站 [AI 哨兵](https://airesetalert.com/) 整理，可能延迟。方寸不读取你的账户，也无法推算个人额度的恢复时间。实际可用额度以各平台账户为准。

## 数据与隐私

- **本机保存**　书签、提示词、技能和单词本可以离线使用，不会在设备间自动同步。数据库 ZIP 备份不含论文订阅与解读、色板、额度提醒设置与公告、首页布局和 AI 凭据。[查看备份范围](docs/usage.md#备份与恢复)
- **网页资料**　v0.5.2 中，输入网址后按 `Tab`、查看带远程图标的书签或预览含外部图片的技能和公式，都可能访问相应网站。书签补全还可能将完整网址、标题、简介和正文片段发给已配置的 AI 服务。[核对各版本的联网范围](docs/usage.md#导入书签与联网选择)
- **按需联网**　翻译、论文检索、简报和网络检测会访问各自的服务。智能寻签先在本机搜索，确认后才将问题和选定的候选资料发给 AI。
- **自动检查**　Mac 版默认在启动时向 GitHub 检查更新，可在「设置 → 关于」关闭。额度重置提醒默认关闭自动检查，开启后在方寸运行期间约每 5 分钟查询一次公开公告。
- **自选模型**　在「设置 → 智能服务」配置服务商，也支持自定义 OpenAI 兼容接口。Mac 将 API Key 保存在钥匙串，Windows 使用 DPAPI 按当前用户加密保存在本机。第三方服务可能收费。远程服务请使用 HTTPS，候选版仅允许本机回环地址使用 HTTP。[配置方法](docs/usage.md#ai-服务配置)

## 参与开发

已发布版本以 [GitHub Releases](https://github.com/BIT-Penry/fangcun/releases) 为准。平台开发分别在 [dev/macos](https://github.com/BIT-Penry/fangcun/tree/dev/macos) 和 [codex/windows](https://github.com/BIT-Penry/fangcun/tree/codex/windows) 进行，共用改动在两端验证后合入 `main`。

欢迎[反馈问题或建议](https://github.com/BIT-Penry/fangcun/issues/new/choose)。请先隐藏截图中的私密网址、个人资料和密钥。

[从源码运行](docs/usage.md#从源码运行) · [开发与测试](docs/development.md) · [常用快捷键](docs/usage.md#常用快捷键) · [MIT 许可](LICENSE)

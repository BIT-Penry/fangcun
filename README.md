<div align="center">
  <img src="src-tauri/icons/icon.png" width="88" alt="方寸图标">
  <h1>方寸 · Fangcun</h1>
  <p>方寸之间，自有天地。</p>
  <p><strong>把书签、提示词和技能收在本机，在浏览器和 PDF 里随手查词、翻译。</strong></p>
  <p>
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/Fangcun_0.5.1_aarch64.dmg"><strong>下载 Mac 版 · Apple 芯片 · DMG</strong></a>
    &nbsp;&nbsp;│&nbsp;&nbsp;
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/Fangcun_0.5.1_windows_x64-setup.exe"><strong>下载 Windows 版 · x64 · EXE</strong></a>
  </p>
  <p>
    <a href="https://github.com/BIT-Penry/fangcun/releases/tag/v0.5.1">v0.5.1 更新日志</a>  ·
    <a href="#安装与升级">安装与升级</a>  ·
    <a href="docs/usage.md">使用指南</a>  ·
    <a href="https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/SHA256SUMS.txt">SHA-256 校验值</a>
  </p>
</div>

| macOS · 最近使用的资料 | Windows · 首次添加资料 |
| :---: | :---: |
| [![Mac 上的方寸首页，含置顶书签和论文追踪](docs/assets/screens/home.png)](docs/assets/screens/home.png) | [![Windows 上的方寸首页，可导入书签、写提示词和导入技能](docs/assets/screens/windows-home.png)](docs/assets/screens/windows-home.png) |

方寸免费开源，无需注册。导入不同浏览器的书签后，按 `⌘K` 或 `Ctrl+K` 就能一起搜索。还可以追踪 arXiv 论文、整理生词、为图表配色。资料保存在当前电脑，两台设备之间不会自动同步。

[划词翻译](#划词翻译) · [书签与搜索](#书签与搜索) · [论文与简报](#论文与简报) · [工具箱](#工具箱) · [数据与隐私](#数据与隐私) · [参与开发](#参与开发)

## 安装与升级

| | Mac · Apple 芯片 | Windows · x64 |
| --- | --- | --- |
| 安装 | [下载 DMG](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/Fangcun_0.5.1_aarch64.dmg) 或 [备用 ZIP](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/Fangcun_0.5.1_aarch64.app.zip)，拖入「应用程序」 | [下载 EXE](https://github.com/BIT-Penry/fangcun/releases/download/v0.5.1/Fangcun_0.5.1_windows_x64-setup.exe)，运行安装向导 |
| 升级 | v0.4.0 起可在「设置 → 关于」检查更新 | 退出方寸，手动安装新版 |
| 划词快捷键 | `⌘⇧T` | `Ctrl+Alt+T` |
| 本机图片文字识别 | 支持 | 暂不支持 |

升级前请在「设置 → 数据与恢复」创建备份。Mac 版未经 Apple Developer ID 签名和公证，Windows 安装包未做发行商签名。请按[安装指南](docs/usage.md#安装与升级)核对文件，遇到校验不符或恶意软件警告时停止安装。

<details>
<summary>第一次用方寸？看看新版的分步引导</summary>

引导会带你进入实际页面。每组默认只出现一次，可勾选「下次仍显示」。在「设置 → 通用」可以重看或关闭引导，也可以单独关闭悬停提示。

![首次进入工具箱，跟随引导认识分类和搜索框](docs/assets/screens/guide.gif)

</details>

## 划词翻译

在「工具箱 → 翻译 → 划词设置」开启浮条。阅读网页或文字版 PDF 时，选中英文，点「译」看中文，点「词」查看释义，按 `Esc` 收起。也可以单独开启划词快捷键。有道极速无需 API Key，翻译时会将原文发给翻译服务。

![Windows 实测，在 Edge 内置 PDF 里选中两句英文，方寸在选区旁显示完整中文译文](docs/assets/screens/windows-edge-pdf.png)

Windows 上已实测 Chrome 和 Edge 的网页、两者内置的 PDF 阅读器以及 SumatraPDF。仅 Edge 内置 PDF 和 SumatraPDF 可能临时复制选区并尝试还原剪贴板，系统剪贴板历史仍可能保留选区。[了解取词方式与手动粘贴](docs/usage.md#windows-划词)

## 书签与搜索

**“上次那个能从图片里提取配色的网站，叫什么来着？”**

打开「智能寻签」，说说你记得的用途。方寸先在本机找出候选。想让 AI 帮你挑，可以先看一遍候选资料，移除不想发送的条目，再点「确认发送」。

![从方寸首页进入书签，输入“从图片提取配色的网站”，从两条本地候选中找回 ColorKit](docs/assets/screens/finder.gif)

下方及本节的演示动图使用示例资料，AI 回复、译文和网络检测结果均为模拟数据。

1. 从浏览器导出书签 HTML 文件，在「书签 → 导入 HTML」中逐个导入。原来的文件夹层级会保留，导入前可检查重复和无效链接。
2. 在「设置 → 通用 → 默认浏览器」选择 Chrome、Edge、Firefox 或跟随系统。Mac 还可选择 Safari。
3. 按 `⌘K` 或 `Ctrl+K` 搜索书签、提示词、技能、工具和设置。用方向键选中书签或提示词，按 `⌘C` 或 `Ctrl+C` 复制链接或正文。

方寸独立保存导入的书签，不会改写浏览器里的收藏。以后想在不同浏览器之间共用一个链接，直接把它存进方寸即可。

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

[14 个工具](docs/assets/screens/tools.png)可以按用途搜索。按 `/` 输入关键词，只有一个结果时按回车就能打开。常用工具可以置顶。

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

## 数据与隐私

- **本机保存**　书签、提示词、技能和单词本可以离线使用。数据库 ZIP 备份不含论文订阅、解读、色板和 AI 凭据。[查看备份范围](docs/usage.md#数据保存与联网行为)
- **按需联网**　翻译、论文检索、简报和网络检测会访问各自的服务。智能寻签先在本机搜索，确认后才将问题和选定的候选资料发给 AI。
- **自选模型**　在「设置 → 智能服务」配置服务商，也支持自定义 OpenAI 兼容接口。Mac 将 API Key 保存在钥匙串，Windows 使用 DPAPI 按当前用户加密保存在本机。第三方服务可能收费。[配置方法](docs/usage.md#ai-服务配置)

## 参与开发

`main` 展示稳定版本。平台开发分别在 [dev/macos](https://github.com/BIT-Penry/fangcun/tree/dev/macos) 和 [codex/windows](https://github.com/BIT-Penry/fangcun/tree/codex/windows) 进行，共用改动在两端验证后合入。

欢迎[反馈问题或建议](https://github.com/BIT-Penry/fangcun/issues/new/choose)。请先隐藏截图中的私密网址、个人资料和密钥。

[从源码运行](docs/usage.md#从源码运行) · [开发与测试](docs/development.md) · [常用快捷键](docs/usage.md#常用快捷键) · [MIT 许可](LICENSE)

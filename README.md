# <img src="src-tauri/icons/icon.png" width="42" align="center" alt=""> 方寸 · Fangcun

**在 Mac 上追踪新论文、整理资料、为图表配色。**

方寸是一个免费开源的本地工作台，无需注册。按 `⌘K` 搜「论文」，可以找到写作指南、润色提示词、阅读技能和配色工具。用 `↑` `↓` 选中书签或提示词，按 `⌘C` 复制链接或正文。

**[下载 v0.3.0 · Apple 芯片 Mac（DMG）](https://github.com/BIT-Penry/fangcun/releases/download/v0.3.0/Fangcun_0.3.0_aarch64.dmg)** · [安装与升级](#安装与升级) · [使用指南](docs/usage.md)

![将今日状态设为「看论文」，按 ⌘K 搜索「论文」，选中「论文摘要润色」并按 ⌘C 复制](docs/assets/screens/search.gif)

[论文追踪](#论文追踪) · [每日简报](#每日简报) · [书签与提示词](#书签与提示词) · [技能库](#技能库) · [工具箱](#工具箱) · [论文图表配色](#论文图表配色)

演示使用示例论文和简报，译文、公式识别结果及 AI 回复均为预设内容。

## 论文追踪

在首页按关键词和学科订阅 arXiv，查看近 1、3 或 7 天更新的论文。每天首次展开时自动刷新，修订版会重新标为未读。订阅和阅读都无需 AI。

**先读摘要，再决定要不要打开 PDF。** 点击「AI 解读」，查看研究问题、方法和贡献。解读保存在本机，值得细读的论文可以直接收藏到书签。

![展开室内导航论文，逐项查看中文解读，再将论文存入书签](docs/assets/screens/paper-reading.gif)

<details>
<summary>新建订阅 · 用一句话生成英文检索词</summary>

输入「关注移动机器人在室内的视觉导航，排除综述论文」，核对 AI 生成的关键词、排除词和学科代码，选好时间范围，点击「保存并检索」。

![用中文描述研究方向，生成并核对检索条件，查看近 3 天的论文](docs/assets/screens/paper-subscription.gif)

</details>

生成检索词时，方寸只向 AI 服务商发送你填写的研究方向。解读时只发送所选论文的标题和摘要。[查看订阅规则与解读重试方法](docs/usage.md#论文追踪)

## 每日简报

在首页按「基模与AI」「具身智能」「低空经济」筛选技术动态。当天的简报可以离线回看，自动刷新和 AI 摘要可在「自定义首页」里开启。

<details>
<summary>筛选具身智能资讯，收藏文章</summary>

![切到具身智能，收藏一篇室内导航文章，再回到全部简报查看收藏标记](docs/assets/screens/daily-brief.gif)

</details>

## 书签与提示词

从浏览器导入书签时保留文件夹层级，常用网页可以置顶到侧栏。提示词按标签整理，编辑时自动保存，支持 Markdown 预览。

<details>
<summary>书签 · 在「学术写作」文件夹里置顶 Zotero</summary>

![从链接列表切换到文件夹，置顶 Zotero，返回全部书签查看常用置顶](docs/assets/screens/bookmark-folders.gif)

</details>

<details>
<summary>提示词 · 按标签分组，复制「图表检查」正文</summary>

![将提示词从最近更新切换为按标签分组，复制设计分组里的图表检查指令](docs/assets/screens/prompt-groups.gif)

</details>

## 技能库

从 GitHub、Markdown 或 ZIP 导入 Agent Skill，正文、脚本和参考资料一起保存。更新前可以对比正文变化，导入时不会执行脚本。

<details>
<summary>打开 paper-reader，查看阅读笔记模板并复制正文</summary>

![从技能库打开 paper-reader，查看研究问题、方法与证据、局限三个部分并复制正文](docs/assets/screens/skill-reader.gif)

</details>

## 工具箱

在工具箱按 `/` 搜索，点击图钉把常用工具置顶。除了下面的示例，还可以[查看全部 13 个工具](docs/assets/screens/tools.png)。

### 英文翻译

粘贴英文段落，按 `⌘ Return` 翻译，左右对照阅读。遇到生词，可以选中查词，连同原句一起存进单词本。

![粘贴介绍正态分布的英文段落，查看逐步显示的中文译文并复制](docs/assets/screens/translation.gif)

### 数学公式识别

拖入公式截图，识别为可编辑的 LaTeX。修改源码时，右侧预览同步更新。核对后可按行内公式、独立公式或 `equation` 环境复制。

![将标准正态分布的密度函数截图转成 LaTeX，把 p(x) 改为 f(x)，预览并复制独立公式](docs/assets/screens/formula.gif)

翻译需要联网，公式识别需要配置支持图片输入的 AI 模型。

### PDF 断行合并

从 PDF 复制的文字经常在句子中间换行。打开「文本处理」，粘贴原文，就能在右侧看到合并后的段落。整个过程在本机完成。

<details>
<summary>粘贴摘录，合并断行并保留分段</summary>

![打开文本处理，粘贴两段摘录，核对合并后的段落并复制结果](docs/assets/screens/pdf-text.gif)

</details>

### 论文图表配色

选择预设或从图片提取主色，保留主色换一组搭配。在折线图、柱状图或表格中预览，切到灰度检查黑白打印效果，再复制为 Matplotlib 或 LaTeX 代码。

![从朱砂切换到青绿，保留主色更换配色，查看柱状图与灰度效果，复制 Matplotlib 配色代码](docs/assets/screens/color-palette.gif)

#### AI 推荐

想保留朱砂色主线，给三条对照曲线换上深浅不同的冷色？在「AI 推荐」里写下需求，选择「保留主色」，就能在图表上逐组试色，选好后保存到「我的色板」。

![输入配色需求，试用第一组推荐，比较三组折线图效果，最后保存「暮色鸢尾」色板](docs/assets/screens/ai-palette.gif)

配置支持流式输出的 AI 服务后，第一组配色出现时就能试色。[查看图片取色、图表预览与色板导出方法](docs/usage.md#论文图表配色)

### 其他工具

- **图像处理**　提取中英文文字，压缩图片、转换格式，生成和识别二维码。
- **写作与开发**　预览 Markdown 和数学公式，校验并格式化 JSON。
- **日常工具**　取色、换算时区、测量网速。

## 数据与隐私

在线翻译和 AI 功能会把相关内容发送给所选服务商，第三方服务可能收费。

书签、提示词、技能和单词本都能离线使用，可导出 ZIP 备份。论文订阅、阅读记录、解读和本地色板不包含在数据库备份中。[查看联网范围与备份内容](docs/usage.md#数据保存与联网行为)

## 安装与升级

当前安装包仅适用于 **Apple 芯片 Mac**。已有用户请先在「设置 → 数据与恢复」创建备份，再退出方寸。

1. 从 [GitHub 发布页](https://github.com/BIT-Penry/fangcun/releases/tag/v0.3.0) 下载 DMG，按[安装指南](docs/usage.md#安装与升级)核对文件。
2. 打开 DMG，将「方寸」拖入「应用程序」，再从那里启动。

> v0.3.0 未经 Apple Developer ID 签名和公证。若 macOS 无法验证开发者，请查看[首次打开指引](docs/usage.md#首次打开时提示无法验证开发者)。若提示应用已损坏或含有恶意软件，请停止安装。

[常用快捷键](docs/usage.md#常用快捷键) · [反馈问题](https://github.com/BIT-Penry/fangcun/issues/new/choose) · [从源码运行](docs/usage.md#从源码运行) · [开发指南](docs/development.md) · [MIT 许可](LICENSE)

# <img src="src-tauri/icons/icon.png" width="42" align="center" alt=""> 方寸 · Fangcun

**按 `⌘K`，同时搜索书签、提示词和 Agent Skill。**

方寸是一个免费开源的 Mac 工作台。无需注册，资料保存在本机。内置 13 个工具，读论文、整理摘录、处理图片时都能用上。

**[下载 v0.3.0 · Apple 芯片 Mac（DMG）](https://github.com/BIT-Penry/fangcun/releases/download/v0.3.0/Fangcun_0.3.0_aarch64.dmg)** · [安装与升级](#安装与升级) · [使用指南](docs/usage.md)

![在方寸首页按 ⌘ K 搜索「论文」，用方向键选中「论文摘要润色」，按 ⌘ C 复制正文](docs/assets/screens/search.gif)

## 书签与提示词

搜「论文」，就能同时找到收藏的写作指南和上次用过的润色提示词。按 `↑` `↓` 选中结果，再按 `⌘C` 复制链接或正文。

**书签**　从浏览器导入收藏，保留原有文件夹层级。把常用网页置顶到侧栏，随时打开。

[![书签列表中的置顶标记、文件夹和标签](docs/assets/screens/bookmark-list.png)](docs/assets/screens/bookmarks.png)

**提示词**　按标签整理常用指令，编辑时自动保存。支持 Markdown 预览和一键复制。

[![按最近更新排列的提示词和复制按钮](docs/assets/screens/prompt-list.png)](docs/assets/screens/prompts.png)

## 技能库

从 GitHub、Markdown 或 ZIP 导入 Agent Skill，正文、脚本和参考资料一起保存。更新前可以对比正文变化，导入时不会执行脚本。

![技能库中的论文阅读、设计审查、引文核对等示例技能](docs/assets/screens/skills.png)

## 每日简报与论文追踪

在首页读量子位、雷峰网和研究团队的技术动态，或切换到「论文追踪」，按关键词和学科订阅 arXiv 论文。展开标题就能读摘要，感兴趣的论文可以直接存进书签。

订阅和阅读无需 AI。配置智能服务后，可按需解读单篇论文，只向所选服务发送该论文的标题和摘要。[查看订阅与解读示例](docs/usage.md#论文追踪)

## 工具箱

在工具箱按 `/` 搜索，点击图钉把常用工具置顶。除了下面的示例，还可以[查看全部 13 个工具](docs/assets/screens/tools.png)。

### 英文翻译

粘贴英文段落，按 `⌘ Return` 翻译，左右对照阅读。遇到生词，可以选中查词，连同原句一起存进单词本。

![粘贴介绍正态分布的英文段落，查看逐步显示的中文译文并复制](docs/assets/screens/translation.gif)

### 数学公式识别

拖入公式截图，识别为可编辑的 LaTeX。修改源码时，右侧预览同步更新。核对后可按行内公式、独立公式或 `equation` 环境复制。

![将标准正态分布的密度函数截图转成 LaTeX，把 p(x) 改为 f(x)，预览并复制独立公式](docs/assets/screens/formula.gif)

以上两段动图使用预设译文和识别结果演示操作。实际翻译需要联网，公式识别需要配置支持图片输入的 AI 模型。

### PDF 断行合并

从 PDF 复制的文字经常在句子中间换行。打开「文本处理」，粘贴原文，就能在右侧看到合并后的段落。整个过程在本机完成。

![深色模式下打开文本处理，粘贴摘录，合并断行并复制结果](docs/assets/screens/pdf-text.gif)

### 论文图表配色

选择预设或从图片提取主色，保留主色换一组搭配。在折线图、柱状图或表格中预览，切到灰度检查黑白打印效果，再复制为 Matplotlib 或 LaTeX 代码。

![从朱砂切换到青绿，保留主色更换配色，查看柱状图与灰度效果，复制 Matplotlib 配色代码](docs/assets/screens/color-palette.gif)

#### AI 推荐

想保留朱砂色主线，给三条对照曲线换上深浅不同的冷色？在「AI 推荐」里写下需求，选择「保留主色」，就能在图表上逐组试色，选好后保存到「我的色板」。

![输入配色需求，试用第一组推荐，比较三组折线图效果，最后保存「暮色鸢尾」色板](docs/assets/screens/ai-palette.gif)

动图使用三组预设示例。实际使用需配置 AI 服务，支持流式输出时可边生成边试色。

[查看图片取色、图表预览与色板导出方法](docs/usage.md#论文图表配色)

### 其他工具

- **图像处理**　提取中英文文字，压缩图片、转换格式，生成和识别二维码。
- **写作与开发**　预览 Markdown 和数学公式，校验并格式化 JSON。
- **日常工具**　取色、换算时区、测量网速。

## 数据与隐私

书签、提示词、技能和单词本都能离线使用，可导出 ZIP 备份。在线翻译和 AI 功能会把相关内容发送给所选服务商，第三方服务可能收费。[查看联网范围与备份内容](docs/usage.md#数据保存与联网行为)

## 安装与升级

当前安装包仅适用于 **Apple 芯片 Mac**。已有用户请先在「设置 → 数据与恢复」创建备份，再退出方寸。

1. 从 [GitHub 发布页](https://github.com/BIT-Penry/fangcun/releases/tag/v0.3.0) 下载 DMG，按[安装指南](docs/usage.md#安装与升级)核对文件。
2. 打开 DMG，将「方寸」拖入「应用程序」，再从那里启动。

> v0.3.0 未经 Apple Developer ID 签名和公证。若 macOS 无法验证开发者，请查看[首次打开指引](docs/usage.md#首次打开时提示无法验证开发者)。若提示应用已损坏或含有恶意软件，请停止安装。

[常用快捷键](docs/usage.md#常用快捷键) · [反馈问题](https://github.com/BIT-Penry/fangcun/issues/new/choose) · [从源码运行](docs/usage.md#从源码运行) · [开发指南](docs/development.md) · [MIT 许可](LICENSE)

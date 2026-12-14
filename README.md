# <img src="src-tauri/icons/icon.png" width="42" align="center" alt=""> 方寸 · Fangcun

**按 `⌘K`，同时搜索书签、提示词和 Agent Skill。**

方寸是一个免费开源的 Mac 工作台。无需注册，资料保存在本机。内置 13 个工具，读论文、整理摘录、处理图片时都能用上。

**[下载 v0.2.0 · Apple 芯片 Mac（DMG）](https://github.com/BIT-Penry/fangcun/releases/download/v0.2.0/Fangcun_0.2.0_aarch64.dmg)** · [安装与升级](#安装与升级) · [使用指南](docs/usage.md)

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

## 工具箱

从 PDF 复制的文字经常在句子中间换行。打开「文本处理」，粘贴原文，就能在右侧看到合并后的段落。整个过程在本机完成。

![深色模式下打开文本处理，粘贴摘录，合并断行并复制结果](docs/assets/screens/pdf-text.gif)

- **阅读与语言**　划词翻译，把查过的生词连同原句存入单词本。
- **图像与公式**　从截图提取文字，把公式转成 LaTeX，或压缩图片、转换格式。
- **写作与开发**　清理文本、预览 Markdown 和数学公式、校验并格式化 JSON。
- **日常工具**　生成和识别二维码、取色、换算时区、测量网速。

在工具箱按 `/` 搜索，点击图钉把常用工具置顶。

### 论文图表配色

选择预设或从图片提取主色，保留主色换一组搭配。在折线图、柱状图或表格中预览，切到灰度检查黑白打印效果，再复制为 Matplotlib 或 LaTeX 代码。

![从朱砂切换到青绿，保留主色更换配色，查看柱状图与灰度效果，复制 Matplotlib 配色代码](docs/assets/screens/color-palette.gif)

[新版颜色工具](docs/usage.md#论文图表配色)已加入 `main` 分支，尚未包含在 v0.2.0 安装包中。

## 数据与隐私

书签、提示词、技能和单词本都能离线使用，可导出 ZIP 备份。在线翻译和 AI 功能会把相关内容发送给所选服务商，第三方服务可能收费。[查看联网范围与备份内容](docs/usage.md#数据保存与联网行为)

## 安装与升级

当前安装包仅适用于 **Apple 芯片 Mac**。已有用户请先在「设置 → 数据与恢复」创建备份，再退出方寸。

1. 从 [GitHub 发布页](https://github.com/BIT-Penry/fangcun/releases/tag/v0.2.0) 下载 DMG，按[安装指南](docs/usage.md#安装与升级)核对文件。
2. 打开 DMG，将「方寸」拖入「应用程序」，再从那里启动。

> v0.2.0 未经 Apple Developer ID 签名和公证。若 macOS 无法验证开发者，请查看[首次打开指引](docs/usage.md#首次打开时提示无法验证开发者)。若提示应用已损坏或含有恶意软件，请停止安装。

[常用快捷键](docs/usage.md#常用快捷键) · [反馈问题](https://github.com/BIT-Penry/fangcun/issues/new/choose) · [从源码运行](docs/usage.md#从源码运行) · [开发指南](docs/development.md) · [MIT 许可](LICENSE)

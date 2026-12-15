import { isWindows } from "../../shared/platform";
import {
  BookOpen, ChartColumn, Copy, ImageUp, KeyRound, Layers, Link2, MessageSquareText,
  Palette, Search, SlidersHorizontal, Sparkles, type LucideIcon,
} from "lucide-react";

export type TourStep = { target: string; icon: LucideIcon; title: string; body: string; next?: string };

export const featureTours = {
  prompts: [
    { target: '[data-tour="prompt-new"]', icon: MessageSquareText, title: "存下常用的提示词",
      body: "把常用的指令粘贴到正文，方寸会自动保存。加上「写作」或「翻译」等标签，方便以后找。" },
    { target: '[data-tour="prompt-reuse"]', icon: Copy, title: "搜到就能复制",
      body: "输入正文里的几个字就能搜。点卡片右下角的「复制」，再粘贴到对话里。" },
  ],
  skills: [
    { target: '[data-tour="skill-import"]', icon: Link2, title: "把技能收进来",
      body: "粘贴 GitHub 链接即可导入。已有 SKILL.md 或 ZIP 文件，也可以用旁边的「导入文件」。" },
    { target: '[data-tour="skill-search"]', icon: Search, title: "按用途找技能",
      body: "搜名称、正文或标签。点卡片看详情，也可以直接复制正文或导出文件。" },
  ],
  tools: [
    { target: '[data-tour="tool-categories"]', icon: Layers, title: "按分类逛工具箱",
      body: "「阅读与语言」里有翻译，「图像与公式」里能识别公式。点图钉就能置顶常用工具。" },
    { target: '[data-tour="tool-search"]', icon: Search, title: "按 / 快速查找",
      body: "在当前分类里输入用途试试。比如在「全部工具」搜「配色」，就能找到颜色工具。" },
  ],
  translation: [
    { target: '[data-tour="translation-image"]', icon: ImageUp, title: "图片里的字也能翻译",
      body: "选一张截图，或直接在原文区粘贴图片。截图翻译需要支持图片的 AI 模型。" },
    isWindows() ? { target: "#translation-source", icon: Copy, title: "粘贴后直接翻译",
      body: "按 Ctrl+V 粘贴原文，再按 Ctrl+Enter 翻译。也可以选中原文中的单词，查词并收藏。" }
    : { target: '[data-guide="selection"]', icon: SlidersHorizontal, title: "在其他应用里划词",
      body: "打开划词设置，授权后可以启用划词浮条或快捷键。选中一段文字，就能在原处看译文。" },
  ],
  palette: [
    { target: '[data-guide="palette"]', icon: Sparkles, title: "说说想要的配色",
      body: "试试「浅色背景的论文折线图」。可以保留主色，也可以让 AI 重新搭配。" },
    { target: '[data-tour="palette-chart"]', icon: ChartColumn, title: "换张图看效果",
      body: "切换折线图、柱状图和表格。打开灰度预览，还能检查黑白打印时是否容易区分。" },
    { target: '[data-tour="palette-name"]', icon: Palette, title: "留一份给下次用",
      body: "给这组颜色起个名字，点「保存色板」。下次在「我的色板」里就能找到。" },
  ],
  papers: [
    { target: '[data-tour="paper-keywords"], [data-guide="subscribe"]', icon: BookOpen, title: "订阅你的研究方向",
      body: "用英文关键词订阅 arXiv 论文。同义词用逗号分隔，也可以让 AI 把中文研究方向转成检索词。" },
    { target: '[data-tour="paper-results"]', icon: Sparkles, title: "从摘要读懂论文",
      body: "检索后，点论文标题展开摘要。配置智能服务后，点「AI 解读」就能查看研究问题、方法和贡献。" },
  ],
  ai: [
    { target: '[data-tour="ai-providers"]', icon: Sparkles, title: "选择你的服务商",
      body: "选一个已有账号的服务商。使用其他兼容 OpenAI 的接口时，选「自定义」填写服务地址。" },
    { target: '[data-tour="ai-key"]', icon: KeyRound, title: "连接模型",
      body: "填入 API Key，选择或输入模型，再点「验证并启用」。智能寻签、论文解读和配色都能用它。" },
  ],
} satisfies Record<string, TourStep[]>;

export type Feature = keyof typeof featureTours;

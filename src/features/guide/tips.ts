import { shortcut } from "../../shared/shortcut";

const tips = {
  "/": "查看最近更改，展开每日简报或追踪论文。",
  "/bookmarks": "集中管理不同浏览器的书签，忘了名字可用智能寻签。",
  "/prompts": "保存常用提示词，按标签整理并一键复制。",
  "/skills": "从本地或 GitHub 导入技能，查看内容与更新。",
  "/tools": "翻译、识别公式、为论文图表配色。",
  "/formula": "将公式截图转换为 LaTeX。",
  "/settings": "指定默认浏览器、连接智能服务或备份数据。",
  search: `按 ${shortcut("K")} 搜索资料、工具和设置。`,
  add: `按 ${shortcut("N")} 快速添加，选项随当前页面变化。`,
  import: "选择从浏览器导出的 HTML 文件，预览后再导入。",
  finder: "试试「从图片提取配色的网站」。先在本机找，确认后才发给 AI。",
  news: "展开简报后按主题浏览，喜欢的文章可以存为书签。",
  papers: "按研究方向订阅 arXiv 新论文，已有订阅也在这里。",
  subscribe: "用研究关键词或 arXiv 分类限定范围，例如 cs.CV。",
  selection: "设置划词浮条和翻译快捷键，也可以合并 PDF 断行。",
  palette: "描述图表用途和风格，选择是否保留主色，再生成配色。",
  ai: "配置模型后可用 AI 精选书签、解读论文和推荐配色。",
};

export function tip(id: keyof typeof tips) {
  return { "data-guide": id, "aria-description": tips[id] };
}

import {
  ArrowRight,
  BookMarked,
  BookOpen,
  Gauge,
  Languages,
  Sigma,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";

type ToolDefinition = {
  name: string;
  description: string;
  detail: string;
  category: string;
  tone: "language" | "formula" | "network";
  highlights: readonly string[];
  icon: LucideIcon;
  path: string;
};

const TOOLS: readonly ToolDefinition[] = [
  {
    name: "翻译",
    description: "用已有的 AI 服务，翻译单词、句子与论文段落。",
    detail: "支持中英流式互译、领域术语背景，以及 macOS 全局划词浮窗。",
    category: "阅读与语言",
    tone: "language",
    highlights: ["中英流式互译", "macOS 划词浮窗", "论文术语背景"],
    icon: Languages,
    path: "/tools/translation",
  },
  {
    name: "公式识别",
    description: "把公式截图转换成可编辑的 LaTeX 源码。",
    detail: "支持剪贴板粘贴、拖入图片与 KaTeX 渲染预览，方便论文排版。",
    category: "图像与公式",
    tone: "formula",
    highlights: ["截图粘贴直传", "LaTeX 源码编辑", "KaTeX 实时预览"],
    icon: Sigma,
    path: "/tools/formula",
  },
  {
    name: "网速测量",
    description: "测量当前网络的下载、上传与响应延迟。",
    detail: "通过 Cloudflare 边缘节点自适应测速，测速记录不留存本地。",
    category: "网络诊断",
    tone: "network",
    highlights: ["上下行带宽", "延迟与抖动分析", "零历史留存"],
    icon: Gauge,
    path: "/tools/speed-test",
  },
];

function ToolCard({ tool }: { tool: ToolDefinition }) {
  const Icon = tool.icon;
  return (
    <Link className={`tool-card tone-${tool.tone}`} to={tool.path} aria-label={`打开${tool.name}`}>
      <header className="tool-card-header">
        <span className="tool-card-icon" aria-hidden="true"><Icon size={21} /></span>
        <span className="tool-category">{tool.category}</span>
      </header>
      <div className="tool-card-content">
        <h2>{tool.name}</h2>
        <p>{tool.description}</p>
        <small>{tool.detail}</small>
      </div>
      <div className="tool-highlights" aria-label={`${tool.name}核心能力`}>
        {tool.highlights.map((item) => <span key={item}>{item}</span>)}
      </div>
      <footer className="tool-card-footer">
        <span>打开工具</span>
        <ArrowRight aria-hidden="true" size={15} />
      </footer>
    </Link>
  );
}

export function ToolboxPage() {
  return (
    <section className="toolbox-page">
      <header className="bookmarks-header toolbox-header">
        <div>
          <h1>工具箱</h1>
          <p className="page-description">把高频、轻量的科研与效率小工具收在一个安静的工作台里。</p>
        </div>
        <div className="toolbox-badge" aria-label="工具箱概览">
          <strong>{TOOLS.length}</strong>
          <span>项核心工具就绪</span>
        </div>
      </header>

      <div className="toolbox-grid" aria-label="工具列表">
        {TOOLS.map((tool) => <ToolCard key={tool.name} tool={tool} />)}
      </div>

      <section className="toolbox-quick-strip" aria-label="语言学习直达入口">
        <div className="toolbox-quick-copy">
          <h2>语言工具直达</h2>
          <p>查词与生词复习独立成页，无需先打开翻译面板。</p>
        </div>
        <div className="toolbox-quick-links">
          <Link to="/tools/dictionary" className="toolbox-quick-link">
            <BookOpen aria-hidden="true" size={16} />
            <div>
              <strong>专业查词</strong>
              <span>结合论文上下文查术语释义</span>
            </div>
            <ArrowRight aria-hidden="true" size={14} />
          </Link>
          <Link to="/tools/vocabulary" className="toolbox-quick-link">
            <BookMarked aria-hidden="true" size={16} />
            <div>
              <strong>单词本</strong>
              <span>分类管理已收藏的专业生词</span>
            </div>
            <ArrowRight aria-hidden="true" size={14} />
          </Link>
        </div>
      </section>
    </section>
  );
}

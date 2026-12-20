import { macAppStore } from "../../shared/distribution";
import { isWindows } from "../../shared/platform";

export const CATEGORIES = ["阅读与语言", "图像与公式", "写作与开发", "日常工具"] as const;
type Category = typeof CATEGORIES[number];

export const TOOLS = [
  { id: "translation", name: "翻译", group: "阅读与语言", detail: macAppStore ? "中英互译、粘贴图片翻译" : "中英互译、截图翻译与全局划词", access: "联网 · 有道或 AI", aliases: "translate" },
  { id: "formula", name: "公式识别", group: "图像与公式", detail: "从截图提取可编辑的 LaTeX", access: "需支持图片的 AI 模型", aliases: "数学 数学公式 math" },
  { id: "reset-alerts", name: "额度重置提醒", group: "写作与开发", detail: "Codex、Gemini、Claude Code 公告", access: "联网 · AI 哨兵", aliases: "Antigravity 反重力 重置卡 重置通知 发卡 配额 reset alerts" },
  { id: "ocr", name: "文字识别", group: "图像与公式", detail: isWindows() ? "截图取字与校对，可选 PowerToys 本机识别" : "从图片提取中英文", aliases: "OCR 截图 扫描 取字" },
  { id: "dictionary", name: "查词", group: "阅读与语言", detail: "音标、释义与例句", access: "联网 · 有道或 AI", aliases: "dictionary 词典 原句" },
  { id: "vocabulary", name: "单词本", group: "阅读与语言", detail: "收藏生词，遮住释义自测", aliases: "vocabulary 记忆 复习" },
  { id: "image", name: "图片处理", group: "图像与公式", detail: "压缩、缩放与格式转换", aliases: "图像 尺寸 png jpeg jpg webp" },
  { id: "text", name: "文本处理", group: "写作与开发", detail: "清理断行、空格与字数统计", aliases: "PDF 文字 整理" },
  { id: "markdown", name: "Markdown", group: "写作与开发", detail: "编辑、排版与公式预览", aliases: "md 语法 数学 LaTeX" },
  { id: "json", name: "JSON 工具", group: "写作与开发", detail: "校验、格式化与压缩", aliases: "代码 美化" },
  { id: "qr", name: "二维码", group: "日常工具", detail: "生成二维码或从图片识别", aliases: "qr code 扫码" },
  { id: "color", name: "颜色工具", group: "日常工具", detail: "取色、HEX 与 RGB 转换、论文配色", access: "本机处理 · AI 推荐可选", aliases: "配色工作台 智能配色 图片取色 色板 色彩 调色 color palette" },
  { id: "time", name: "时间转换", group: "日常工具", detail: "时间戳、日期与时区换算", aliases: "timestamp unix time" },
  { id: "speed-test", name: "网速测量", group: "日常工具", detail: "测量网速与网络延迟", access: "联网 · 消耗流量", aliases: "测速 下载 上传 speed test" },
  { id: "ip", name: "IP 纯净度", group: "日常工具", detail: "查看当前出口、代理特征与滥用记录", access: "联网 · IPLogs", aliases: "IP纯净度 IP 信誉 IP信誉 Clash VPN 代理 IP查询 网络出口 IP地址 IPv4 IPv6 风险 iplogs" },
] as const satisfies readonly { id: string; name: string; group: Category; detail: string; access?: string; aliases: string }[];

export type ToolId = typeof TOOLS[number]["id"];

export function matchesTool(tool: typeof TOOLS[number], search: string) {
  return [tool.name, tool.detail, tool.aliases, tool.group].some((value) => value.toLowerCase().includes(search));
}

import { macAppStore } from "../../shared/distribution";
import { Database, Info, Languages, SlidersHorizontal, Sparkles } from "lucide-react";

import { isWindows } from "../../shared/platform";

export const SECTIONS = [
  { id: "general", label: "通用", icon: SlidersHorizontal,
    description: "外观主题、默认浏览器与书签导入", aliases: "新手引导 重看引导 下次仍显示 每次启动 悬停提示 hover 浅色 深色 暗色 夜间模式 跟随系统 Chrome Edge Firefox HTML" + (isWindows() ? "" : " Safari") },
  { id: "language", label: "语言与权限", icon: Languages,
    description: macAppStore ? "翻译与查词的输入和联网范围" : isWindows() ? "全局划词、取词方式与翻译快捷键" : "全局划词、翻译快捷键与辅助功能权限", aliases: macAppStore ? "翻译 查词 粘贴" : "选区 划词即译 划词设置 剪贴板" },
  { id: "ai", label: "智能服务", icon: Sparkles,
    description: "配置 AI 服务、模型与 API Key", aliases: "DeepSeek Kimi Qwen MiniMax GLM Xiaomi MiMo 火山引擎 自定义 OpenAI 兼容接口 Base URL 密钥" },
  { id: "data", label: "数据与恢复", icon: Database,
    description: "创建备份、恢复资料与查看本机数据目录", aliases: "数据库 安全副本 ZIP 数据路径" },
  { id: "about", label: "关于", icon: Info,
    description: "方寸版本、项目源码与问题反馈", aliases: "Fangcun 隐私 更新 AI 内容举报 举报不当 AI 内容 " + (macAppStore ? "Mac App Store" : "下载 GitHub Issues") },
];

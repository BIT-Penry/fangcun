import type { NewsFeedSource } from "./types";

export const NEWS_TOPICS = ["基模与AI", "具身智能", "低空经济"] as const;
export type NewsTopic = (typeof NEWS_TOPICS)[number];

export const NEWS_RETENTION_DAYS = 14;

/** 综合科技媒体需做关键词过滤，垂直源、学术源与搜索源本身聚焦主题。 */
const AI_TECH_KEYWORDS = [
  "大模型", "LLM", "多模态", "推理", "Transformer", "Agent", "开源", "具身",
  "机器人", "无人机", "低空", "eVTOL", "DeepSeek", "Qwen", "OpenAI", "Claude",
  "Gemini", "世界模型",
];

export const DEFAULT_NEWS_SOURCES: NewsFeedSource[] = [
  // 基模与AI
  { url: "https://www.qbitai.com/feed", source: "量子位", topic: "基模与AI" },
  {
    url: "https://www.bing.com/news/search?q=%22%E6%9C%BA%E5%99%A8%E4%B9%8B%E5%BF%83%22&qft=sortbydate%3d%221%22&setlang=zh-hans&cc=CN&format=RSS",
    source: "聚合:机器之心",
    topic: "基模与AI",
  },
  { url: "https://papers.takara.ai/api/feed", source: "HF Papers", topic: "基模与AI" },
  { url: "https://openai.com/news/rss.xml", source: "OpenAI", topic: "基模与AI" },
  { url: "https://blog.google/technology/google-deepmind/rss/", source: "DeepMind", topic: "基模与AI" },
  { url: "https://huggingface.co/blog/feed.xml", source: "Hugging Face", topic: "基模与AI" },
  { url: "https://www.leiphone.com/feed", source: "雷峰网", topic: "基模与AI", keywords: AI_TECH_KEYWORDS },

  // 具身智能（单 arXiv 源避免触发限流；UAV/MAV 论文会自动路由到「低空经济」）
  {
    url: "https://export.arxiv.org/api/query?search_query=cat:cs.RO&sortBy=submittedDate&sortOrder=descending&max_results=24",
    source: "arXiv cs.RO",
    topic: "具身智能",
  },
  { url: "https://spectrum.ieee.org/feeds/topic/robotics.rss", source: "IEEE Robotics", topic: "具身智能" },
  { url: "https://www.therobotreport.com/feed/", source: "Robot Report", topic: "具身智能" },
  {
    url: "https://www.bing.com/news/search?q=%E5%85%B7%E8%BA%AB%E6%99%BA%E8%83%BD&qft=sortbydate%3d%221%22&setlang=zh-hans&cc=CN&format=RSS",
    source: "聚合:具身智能",
    topic: "具身智能",
  },

  // 低空经济
  { url: "https://dronelife.com/feed/", source: "DroneLife", topic: "低空经济" },
  {
    url: "https://www.bing.com/news/search?q=%E4%BD%8E%E7%A9%BA%E7%BB%8F%E6%B5%8E&qft=sortbydate%3d%221%22&setlang=zh-hans&cc=CN&format=RSS",
    source: "聚合:低空经济",
    topic: "低空经济",
  },
  {
    url: "https://www.bing.com/news/search?q=eVTOL&qft=sortbydate%3d%221%22&setlang=zh-hans&cc=CN&format=RSS",
    source: "聚合:低空经济",
    topic: "低空经济",
  },
];

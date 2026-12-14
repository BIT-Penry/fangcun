import type { NewsFeedSource } from "./types";

export const NEWS_TOPICS = ["基模与AI", "具身智能", "低空经济"] as const;
export type NewsTopic = (typeof NEWS_TOPICS)[number];

export const NEWS_RETENTION_DAYS = 14;

const AI_TECH_KEYWORDS = [
  "模型", "LLM", "多模态", "推理", "Transformer", "Agent", "智能体", "开源", "具身",
  "机器人", "无人机", "飞控", "eVTOL", "DeepSeek", "Qwen", "世界模型", "算法", "数据集",
  "训练", "强化学习", "自动驾驶", "神经网络", "芯片", "架构", "基准测试", "算力",
];
const ROBOTICS_KEYWORDS = [
  "autonom", "navigat", "vision", "perception", "simulation", "sensor", "mapping",
  "learning", "control", "dataset", "model", "open source", "gripper", "manipulation", "lidar",
];

export const DEFAULT_NEWS_SOURCES: NewsFeedSource[] = [
  { url: "https://www.qbitai.com/feed", source: "量子位", topic: "基模与AI", keywords: AI_TECH_KEYWORDS },
  { url: "https://www.leiphone.com/feed", source: "雷峰网", topic: "基模与AI", keywords: AI_TECH_KEYWORDS },
  { url: "https://openai.com/news/rss.xml", source: "OpenAI", topic: "基模与AI" },
  { url: "https://blog.google/technology/google-deepmind/rss/", source: "DeepMind", topic: "基模与AI" },
  { url: "https://huggingface.co/blog/feed.xml", source: "Hugging Face", topic: "基模与AI" },
  { url: "https://developer.nvidia.com/blog/feed/", source: "NVIDIA", topic: "基模与AI" },
  { url: "https://spectrum.ieee.org/feeds/topic/robotics.rss", source: "IEEE Robotics", topic: "具身智能" },
  { url: "https://www.therobotreport.com/feed/", source: "Robot Report", topic: "具身智能", keywords: ROBOTICS_KEYWORDS },
  { url: "https://dronelife.com/feed/", source: "DroneLife", topic: "低空经济", keywords: ROBOTICS_KEYWORDS },
];

import { Navigate, Route, Routes } from "react-router-dom";
import { BookmarksPage } from "../features/bookmarks/BookmarksPage";
import { FormulaPage } from "../features/formula/FormulaPage";
import type { HomeStore } from "../features/home/HomeRepository";
import { HomePage } from "../features/home/HomePage";
import { PromptsPage } from "../features/prompts/PromptsPage";
import { ResetAlertsPage } from "../features/resetAlerts/ResetAlertsPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SkillDetailPage } from "../features/skills/SkillDetailPage";
import { SkillsPage } from "../features/skills/SkillsPage";
import { ToolboxPage } from "../features/tools/ToolboxPage";
import { IpPage } from "../features/tools/IpPage";
import { SpeedTestPage } from "../features/tools/SpeedTestPage";
import { ImagePage, OcrPage, QrPage } from "../features/tools/ImageTools";
import { ColorPage, JsonPage, MarkdownPage, TextPage, TimePage } from "../features/tools/LocalTools";
import { TranslationPage } from "../features/translation/TranslationPage";
import { DictionaryPage } from "../features/translation/DictionaryPage";

export function AppRoutes({ homeRepository }: { homeRepository: HomeStore }) {
  return (
    <Routes>
      <Route path="/" element={<HomePage repository={homeRepository} />} />
      <Route path="/bookmarks" element={<BookmarksPage />} />
      <Route path="/prompts" element={<PromptsPage />} />
      <Route path="/skills" element={<SkillsPage />} />
      <Route path="/skills/:skillId" element={<SkillDetailPage />} />
      <Route path="/tools" element={<ToolboxPage />} />
      <Route path="/tools/formula" element={<FormulaPage />} />
      <Route path="/tools/ip" element={<IpPage />} />
      <Route path="/tools/reset-alerts" element={<ResetAlertsPage />} />
      <Route path="/tools/speed-test" element={<SpeedTestPage />} />
      <Route path="/tools/translation" element={<TranslationPage />} />
      <Route path="/tools/dictionary" element={<DictionaryPage key="dictionary" />} />
      <Route path="/tools/vocabulary" element={<DictionaryPage key="vocabulary" notebook />} />
      <Route path="/tools/ocr" element={<OcrPage />} />
      <Route path="/tools/image" element={<ImagePage />} />
      <Route path="/tools/qr" element={<QrPage />} />
      <Route path="/tools/text" element={<TextPage />} />
      <Route path="/tools/json" element={<JsonPage />} />
      <Route path="/tools/markdown" element={<MarkdownPage />} />
      <Route path="/tools/time" element={<TimePage />} />
      <Route path="/tools/color" element={<ColorPage />} />
      <Route path="/formula" element={<Navigate to="/tools/formula" replace />} />
      <Route path="/settings" element={<SettingsPage />} />
    </Routes>
  );
}

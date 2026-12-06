import { Navigate, Route, Routes } from "react-router-dom";
import { BookmarksPage } from "../features/bookmarks/BookmarksPage";
import { FormulaPage } from "../features/formula/FormulaPage";
import { HomePage } from "../features/home/HomePage";
import { PromptsPage } from "../features/prompts/PromptsPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SkillDetailPage } from "../features/skills/SkillDetailPage";
import { SkillsPage } from "../features/skills/SkillsPage";
import { ToolboxPage } from "../features/tools/ToolboxPage";
import { SpeedTestPage } from "../features/tools/SpeedTestPage";
import { TranslationPage } from "../features/translation/TranslationPage";
import { DictionaryPage } from "../features/translation/DictionaryPage";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/bookmarks" element={<BookmarksPage />} />
      <Route path="/prompts" element={<PromptsPage />} />
      <Route path="/skills" element={<SkillsPage />} />
      <Route path="/skills/:skillId" element={<SkillDetailPage />} />
      <Route path="/tools" element={<ToolboxPage />} />
      <Route path="/tools/formula" element={<FormulaPage />} />
      <Route path="/tools/speed-test" element={<SpeedTestPage />} />
      <Route path="/tools/translation" element={<TranslationPage />} />
      <Route path="/tools/dictionary" element={<DictionaryPage key="dictionary" />} />
      <Route path="/tools/vocabulary" element={<DictionaryPage key="vocabulary" notebook />} />
      <Route path="/formula" element={<Navigate to="/tools/formula" replace />} />
      <Route path="/settings" element={<SettingsPage />} />
    </Routes>
  );
}

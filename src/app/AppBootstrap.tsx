import { useEffect, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { BookmarksProvider } from "../features/bookmarks/BookmarksContext";
import { BookmarksRepository } from "../features/bookmarks/BookmarksRepository";
import { NewsProvider } from "../features/news/NewsContext";
import { NewsRepository } from "../features/news/NewsRepository";
import { PromptsProvider } from "../features/prompts/PromptsContext";
import { PromptsRepository } from "../features/prompts/PromptsRepository";
import { BackupProvider } from "../features/settings/BackupContext";
import { BackupService } from "../features/settings/BackupService";
import { StatusProvider } from "../features/status/StatusContext";
import { StatusRepository } from "../features/status/StatusRepository";
import { initializeDatabase } from "../shared/db/database";
import type { DatabasePort } from "../shared/db/types";
import { SettingsRepository } from "../shared/settings/SettingsRepository";
import { HomeRepository } from "../features/home/HomeRepository";
import { AppShell } from "./AppShell";
import { BrowserPreferenceProvider } from "./browser/BrowserPreferenceProvider";
import type { ThemePreference } from "./theme/theme";
import { ThemeProvider } from "./theme/ThemeProvider";
import type { BrowserPreference } from "../shared/openExternal";
import { SkillsProvider } from "../features/skills/SkillsContext";
import { SkillsRepository } from "../features/skills/SkillsRepository";
import { VocabularyRepository } from "../features/translation/VocabularyRepository";

type BootstrapState =
  | { status: "loading" }
  | {
      status: "ready";
      theme: ThemePreference;
      browser: BrowserPreference;
      homeRepository: HomeRepository;
      settingsRepository: SettingsRepository;
      bookmarksRepository: BookmarksRepository;
      promptsRepository: PromptsRepository;
      skillsRepository: SkillsRepository;
      newsRepository: NewsRepository;
      statusRepository: StatusRepository;
      backupService: BackupService;
      vocabularyRepository: VocabularyRepository;
    }
  | { status: "error" };

export function AppBootstrap({ loadDatabase = initializeDatabase }: {
  loadDatabase?: () => Promise<DatabasePort>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootstrapState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    loadDatabase()
      .then(async (db) => {
        const settingsRepository = new SettingsRepository(db);
        const [theme, browser] = await Promise.all([
          settingsRepository.getThemePreference(),
          settingsRepository.getBrowserPreference(),
        ]);
        return {
          theme,
          browser,
          homeRepository: new HomeRepository(db),
          settingsRepository,
          bookmarksRepository: new BookmarksRepository(db),
          promptsRepository: new PromptsRepository(db),
          skillsRepository: new SkillsRepository(db),
          newsRepository: new NewsRepository(db),
          statusRepository: new StatusRepository(db),
          backupService: new BackupService(db),
          vocabularyRepository: new VocabularyRepository(db),
        };
      })
      .then((ready) => active && setState({ status: "ready", ...ready }))
      .catch(() => active && setState({ status: "error" }));
    return () => { active = false; };
  }, [attempt, loadDatabase]);

  const vocabularyRepository = state.status === "ready" ? state.vocabularyRepository : null;
  useEffect(() => {
    if (!vocabularyRepository || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ term: string; definition: string; context: string; replyEvent: string }>(
      "fangcun:quick-save-vocabulary",
      async (event) => {
        if (disposed) return;
        const { term, definition, context, replyEvent } = event.payload;
        const added = await vocabularyRepository.add(term, definition, context).catch(() => null);
        if (added) window.dispatchEvent(new CustomEvent("fangcun:vocabulary-changed"));
        // A duplicate is a successful no-op. A failed write reports null to the waiting panel.
        await emitTo({ kind: "App" }, replyEvent, added).catch(() => {
          // The panel reports a timeout when the acknowledgement cannot be delivered.
        });
      },
    ).then((off) => {
      if (disposed) off();
      else unlisten = off;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [vocabularyRepository]);

  if (state.status === "loading") return <p>正在打开方寸…</p>;
  if (state.status === "error") {
    return <div role="alert">无法打开本地数据库。请保留应用数据目录和其中的备份文件，确认磁盘可用后重试。 <button onClick={() => setAttempt((value) => value + 1)}>重试</button></div>;
  }
  return (
    <ThemeProvider
      initialPreference={state.theme}
      onPreferenceChange={(value) => state.settingsRepository.setThemePreference(value)}
    >
      <BrowserPreferenceProvider
        initialPreference={state.browser}
        onPreferenceChange={(value) => state.settingsRepository.setBrowserPreference(value)}
      >
        <BookmarksProvider repository={state.bookmarksRepository}>
          <PromptsProvider repository={state.promptsRepository}>
            <SkillsProvider repository={state.skillsRepository}>
              <NewsProvider repository={state.newsRepository}>
                <StatusProvider repository={state.statusRepository}>
                  <BackupProvider service={state.backupService}>
                    <AppShell homeRepository={state.homeRepository} />
                  </BackupProvider>
                </StatusProvider>
              </NewsProvider>
            </SkillsProvider>
          </PromptsProvider>
        </BookmarksProvider>
      </BrowserPreferenceProvider>
    </ThemeProvider>
  );
}

import { lazy } from "react";
import { DraftHistoryGuard } from "./useDraftGuard";
import { macAppStore } from "../shared/distribution";
import { BrowserRouter } from "react-router-dom";
import { AppBootstrap } from "./AppBootstrap";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { ThemeProvider } from "./theme/ThemeProvider";
import { DesktopNotice } from "../features/resetAlerts/DesktopNotice";
// Keep shared tool states available and let the ink theme override page styles.
import "../features/tools/palette.css";
import "../features/tools/localTools.css";
import "../features/translation/dictionary.css";
import "../features/translation/translation.css";
import "./ink.css";

const SelectionBar = macAppStore ? null : lazy(() => import("../features/translation/SelectionBar").then((m) => ({ default: m.SelectionBar })));
const TranslationPage = lazy(() => import("../features/translation/TranslationPage").then((m) => ({ default: m.TranslationPage })));

function MainWindow() {
  const overlay = "__TAURI_INTERNALS__" in window && navigator.platform.startsWith("Mac");
  return <>
    {overlay && <div className="window-title" data-tauri-drag-region="" aria-hidden="true">
      方寸之间，自有天地
    </div>}
    <AppBootstrap />
  </>;
}

export function App() {
  const query = new URLSearchParams(window.location.search);
  const popup = SelectionBar && query.get("selectionBar") === "1" ? <SelectionBar />
    : query.get("translation") === "1" ? <TranslationPage popup />
    : query.get("resetNotice") === "1" ? <DesktopNotice /> : null;
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        {!popup && <DraftHistoryGuard />}
        {popup ? <ThemeProvider>{popup}</ThemeProvider> : <MainWindow />}
      </BrowserRouter>
    </AppErrorBoundary>
  );
}

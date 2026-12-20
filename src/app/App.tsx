import { DraftHistoryGuard } from "./useDraftGuard";
import { macAppStore } from "../shared/distribution";
import { BrowserRouter } from "react-router-dom";
import { AppBootstrap } from "./AppBootstrap";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { TranslationPage } from "../features/translation/TranslationPage";
import { ThemeProvider } from "./theme/ThemeProvider";
import { SelectionBar } from "../features/translation/SelectionBar";
import { DesktopNotice } from "../features/resetAlerts/DesktopNotice";
import "./ink.css";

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
  const popup = !macAppStore && query.get("selectionBar") === "1" ? <SelectionBar />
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

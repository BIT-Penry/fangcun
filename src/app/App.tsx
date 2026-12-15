import { BrowserRouter } from "react-router-dom";
import { AppBootstrap } from "./AppBootstrap";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { TranslationPage } from "../features/translation/TranslationPage";
import { ThemeProvider } from "./theme/ThemeProvider";
import { SelectionBar } from "../features/translation/SelectionBar";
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
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        {new URLSearchParams(window.location.search).get("selectionBar") === "1" ? <ThemeProvider><SelectionBar /></ThemeProvider> : new URLSearchParams(window.location.search).get("translation") === "1"
          ? <ThemeProvider><TranslationPage popup /></ThemeProvider>
          : <MainWindow />}
      </BrowserRouter>
    </AppErrorBoundary>
  );
}

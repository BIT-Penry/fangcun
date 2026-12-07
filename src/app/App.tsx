import { BrowserRouter } from "react-router-dom";
import { AppBootstrap } from "./AppBootstrap";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { TranslationPage } from "../features/translation/TranslationPage";
import { ThemeProvider } from "./theme/ThemeProvider";
import { SelectionBar } from "../features/translation/SelectionBar";

export function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        {new URLSearchParams(window.location.search).get("selectionBar") === "1" ? <ThemeProvider><SelectionBar /></ThemeProvider> : new URLSearchParams(window.location.search).get("translation") === "1"
          ? <ThemeProvider><TranslationPage popup /></ThemeProvider>
          : <AppBootstrap />}
      </BrowserRouter>
    </AppErrorBoundary>
  );
}

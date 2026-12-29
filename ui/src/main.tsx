/* eslint-disable react-refresh/only-export-components -- entry mounts the themed shell; nothing to export */
import { initializeLanguage } from "./i18n/language";
import React from "react";
import ReactDOM from "react-dom/client";
import { CssBaseline, ThemeProvider } from "@mui/material";
import App from "./App";
import "./App.css";
import "./ui/workbench.css";
import { geneCodeTheme, geneCodeThemeDark } from "./ui/theme";
import "./ui/embeddedWorkbench.css";
import { hostPalette, shellTheme, subscribeHostTheme } from "./platform/embeddedHost";
import { subscribeTheme } from "./ui/themePreference";

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, fontFamily: "system-ui, sans-serif", color: "var(--color-text, #1c1f24)" }}>
          <h3 style={{ margin: "0 0 8px" }}>GeneCode UI Error</h3>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, opacity: 0.85 }}>
            {this.state.error.stack || this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function ThemedShell() {
  const [, forceUpdate] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => subscribeTheme(forceUpdate), []);
  const palette = React.useSyncExternalStore(subscribeHostTheme, hostPalette);
  const useDark = (palette?.mode ?? document.documentElement.dataset.theme) === "dark";
  const theme = React.useMemo(() => shellTheme(useDark ? geneCodeThemeDark : geneCodeTheme, palette), [useDark, palette]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  );
}

initializeLanguage();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <ThemedShell />
    </RootErrorBoundary>
  </React.StrictMode>,
);

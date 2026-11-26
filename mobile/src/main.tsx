import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { I18nProvider } from "./lib/i18n";
import { initializeTheme } from "./lib/theme";
import { initializeTextSize } from "./lib/textSize";
import { initializeAndroidDeviceStorage, usesAndroidDeviceStorage } from "./lib/androidDeviceStorage";
import "./text-size.css";
import "./search-fields.css";
import "./interaction-motion.css";

const stopTheme = initializeTheme();
if (import.meta.hot) import.meta.hot.dispose(stopTheme);
const stopTextSize = initializeTextSize();
if (import.meta.hot) import.meta.hot.dispose(stopTextSize);

const root = document.getElementById("root");
if (!root) throw new Error("Uygulama kök elemanı bulunamadı.");

window.addEventListener("unhandledrejection", (event) => {
  console.error("Unhandled mobile promise rejection", event.reason);
});

const appRoot = createRoot(root);
function renderApp() {
  appRoot.render(
    <StrictMode>
      <ErrorBoundary><I18nProvider><App /></I18nProvider></ErrorBoundary>
    </StrictMode>,
  );
}

if (usesAndroidDeviceStorage()) {
  void initializeAndroidDeviceStorage().then(renderApp, renderApp);
} else {
  renderApp();
}

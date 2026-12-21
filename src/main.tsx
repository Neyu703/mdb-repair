import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
// The latin subsets carry no unicode-range, so only latin is loaded (it covers English and German)
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import { App } from "./components/App";
import { createAppStore } from "./store/diagnosis";
import { browserStorage } from "./store/browserStorage";
import { initI18n } from "./i18n";
import "./styles/global.scss";

const root = document.getElementById("root");
if (root) {
  // The catalogs are inline, so i18next is ready right after init and the first render is already translated
  void initI18n();
  createRoot(root).render(<Provider store={createAppStore(browserStorage())}><App /></Provider>);
}

import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
// The latin subsets carry no unicode-range, so only latin is loaded (it covers German)
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import { App } from "./components/App";
import { createAppStore } from "./store/diagnosis";
import type { OptionsStorage } from "./store/options";
import "./styles/global.scss";

// Merely touching localStorage throws when the browser blocks site data; the options are then not remembered
function browserStorage(): OptionsStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<Provider store={createAppStore(browserStorage())}><App /></Provider>);
}

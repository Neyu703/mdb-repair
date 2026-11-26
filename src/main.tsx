import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { App } from "./components/App";
import { createAppStore } from "./store/diagnosis";
import "./styles/global.scss";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<Provider store={createAppStore()}><App /></Provider>);
}

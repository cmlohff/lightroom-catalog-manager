import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/globals.css";
import { applyDocumentTheme, readCachedTheme } from "./lib/theme";

// Apply persisted theme preset and mode before React mounts to prevent flash on startup
const { preset, mode } = readCachedTheme();
applyDocumentTheme(preset, mode);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

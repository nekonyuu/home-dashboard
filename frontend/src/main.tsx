import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Styles globaux d'abord : une feuille propre à une page (importée par App) passe après eux.
import "./ds/tokens.css";
import "./ds/ds.css";
import "./styles.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

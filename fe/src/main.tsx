import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "@fontsource-variable/noto-sans-kr";
import "@fontsource-variable/source-code-pro";
import "./styles/tailwind.css";
import DesignApp from "./design/DesignApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <DesignApp />
    </BrowserRouter>
  </StrictMode>
);

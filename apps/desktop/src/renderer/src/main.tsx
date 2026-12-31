import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { DrawView } from "./draw/DrawView.tsx";
import "@xyflow/react/dist/style.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

// The hidden window that draws pictures for a handoff loads this same page with #draw and shows only one artboard.
// No StrictMode there: it runs effects twice, and the page may only ask main for its artboard once.
if (window.location.hash === "#draw") createRoot(root).render(<DrawView />);
else
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

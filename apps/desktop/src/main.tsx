import { invoke } from "@tauri-apps/api/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "./api.ts";
import { App } from "./App.tsx";
import "./app.css";
import { connection } from "./connect.ts";

const root = createRoot(document.getElementById("root")!);

connection((command) => invoke(command))
  .then((daemon) =>
    root.render(
      <StrictMode>
        <App client={createClient(daemon)} />
      </StrictMode>,
    ),
  )
  .catch((error: unknown) => root.render(<p role="alert">Tandem's background service did not start: {String(error)}</p>));

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "./api.ts";
import { App } from "./App.tsx";
import "./app.css";
import { connection } from "./connect.ts";
import { followTheme } from "./prefs.ts";

// Before anything is drawn, the start-up error included.
followTheme();

const root = createRoot(document.getElementById("root")!);

connection((command) => invoke(command))
  .then((daemon) =>
    root.render(
      <StrictMode>
        <App start="home" client={createClient(daemon)} pickFolder={() => open({ directory: true, title: "Add a project folder" })} />
      </StrictMode>,
    ),
  )
  .catch((error: unknown) => root.render(<p role="alert">Tandem's background service did not start: {String(error)}</p>));

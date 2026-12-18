import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "./api.ts";
import { App } from "./App.tsx";
import "./app.css";
import { connection, shellFor } from "./connect.ts";
import { DaemonFailed } from "./Daemon.tsx";
import type { Connection } from "./api.ts";
import { FirstRun, needsOnboarding } from "./Onboarding.tsx";
import { followTheme } from "./prefs.ts";

// Before anything is drawn, the start-up error included.
followTheme();

const root = createRoot(document.getElementById("root")!);

// Filled in once the daemon says where it is, and again each time it is restarted.
const daemon = {} as Connection;
const shell = shellFor((command) => invoke(command), daemon);

async function launch() {
  try {
    Object.assign(daemon, await connection((command) => invoke(command)));
    const client = createClient(daemon);
    const app = <App start="home" shell={shell} client={client} pickFolder={() => open({ directory: true, title: "Add a project folder" })} />;
    const pickStorage = () => open({ directory: true, title: "Choose where Tandem keeps your work" });
    const first = await needsOnboarding(client);
    root.render(
      <StrictMode>
        {first ? (
          <FirstRun client={client} shell={shell} pickFolder={pickStorage}>
            {app}
          </FirstRun>
        ) : (
          app
        )}
      </StrictMode>,
    );
  } catch (error) {
    root.render(<DaemonFailed error={String(error)} shell={shell} onRestarted={() => void launch()} />);
  }
}

void launch();

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "./api.ts";
import { App } from "./App.tsx";
import "./app.css";
import { connection, menuShellFor, shellFor } from "./connect.ts";
import { DaemonFailed } from "./Daemon.tsx";
import type { Connection } from "./api.ts";
import { FirstRun, needsOnboarding } from "./Onboarding.tsx";
import { MenuBar, MenuBarHost } from "./MenuBar.tsx";
import { followTheme, typeAsTyped } from "./prefs.ts";
import { UpdatesProvider, updaterFor } from "./Updates.tsx";

// A file dropped outside the composer must not open in place of the app.
for (const name of ["dragover", "drop"]) window.addEventListener(name, (event) => event.preventDefault());

typeAsTyped();

// Before anything is drawn, the start-up error included.
followTheme();

const root = createRoot(document.getElementById("root")!);

// Filled in once the daemon says where it is, and again each time it is restarted.
const daemon = {} as Connection;
const shell = shellFor((command) => invoke(command), daemon);
// A plain browser, as tests use, has no menu bar to talk to, and asks for the panel by address.
const inShell = "__TAURI_INTERNALS__" in window;
const menu = inShell ? menuShellFor((command, args) => invoke(command, args), listen) : menuShellFor(async () => false, async () => () => {});
// The same page is the app's window and the menu bar's panel.
const panel = inShell ? getCurrentWindow().label === "menubar" : location.search === "?menubar";
if (panel) document.documentElement.dataset["window"] = "menubar";

// The first banner asks macOS for permission, at the moment there is something to say.
const say = (title: string, body: string) =>
  void (async () => {
    if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return;
    sendNotification({ title, body });
  })().catch(() => undefined);

async function launch() {
  try {
    Object.assign(daemon, await connection((command) => invoke(command)));
    const client = createClient(daemon);
    if (panel) return root.render(<MenuBar client={client} menu={menu} reconnect={shell.reconnect} />);
    const app = (
      <MenuBarHost client={client} menu={menu}>
        {(inbound) => <App start="home" shell={shell} client={client} pickFolder={() => open({ directory: true, title: "Add a project folder" })} notify={say} inbound={inbound} />}
      </MenuBarHost>
    );
    const pickStorage = () => open({ directory: true, title: "Choose where Tandem keeps your work" });
    const first = await needsOnboarding(client);
    root.render(
      <StrictMode>
        <UpdatesProvider updater={updaterFor(check, relaunch)}>
          {first ? (
            <FirstRun client={client} shell={shell} pickFolder={pickStorage}>
              {app}
            </FirstRun>
          ) : (
            app
          )}
        </UpdatesProvider>
      </StrictMode>,
    );
  } catch (error) {
    root.render(<DaemonFailed error={String(error)} shell={shell} onRestarted={() => void launch()} />);
  }
}

void launch();

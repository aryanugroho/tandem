import { defaultPaths, start } from "./start.ts";

const daemon = await start(defaultPaths());
// Never print the token: clients read it from the owner-only file.
process.stdout.write(`tandemd listening on 127.0.0.1:${daemon.port}\n`);
const stop = () => void daemon.stop().then(() => process.exit(0));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop);
// Started by the desktop app: its end of the pipe closes however the app ends.
if (process.env["TANDEM_PARENT_PIPE"]) process.stdin.once("end", stop).resume();

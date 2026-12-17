import { defaultPaths, start } from "./start.ts";

const daemon = await start(defaultPaths());
// Never print the token: clients read it from the owner-only file.
process.stdout.write(`tandemd listening on 127.0.0.1:${daemon.port}\n`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void daemon.stop().then(() => process.exit(0)));
}

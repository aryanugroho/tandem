import { start } from "./start.ts";

const { port, token } = await start();
// The parent process (app shell or CLI) reads this one line from the pipe. It is never logged.
process.stdout.write(`${JSON.stringify({ port, token })}\n`);

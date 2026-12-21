// A stand-in for an agent's own commands: what its status, sign-out and usage print, and how they end.
const mode = process.argv[2] ?? "";
const usage = {
  command: { name: "usage", data: { groups: [{ name: "A", buckets: [{ window: "weekly", remaining_fraction: 0.75, reset_time: "2026-12-28T17:22:14Z" }, { window: "5h", remaining_fraction: 0.5, reset_time: "2026-12-21T22:22:14Z" }] }] } },
};
const prints: Record<string, [string, string, number]> = {
  "json-in": ['{"loggedIn": true, "email": "me@example.com", "orgName": "Me\'s Organization"}', "", 0],
  "json-out": ['{"loggedIn": false}', "", 0],
  "text-in": ["Signed in as me@example.com (Google OAuth).", "", 0],
  "text-out": ["Not signed in.", "", 1],
  "text-out-clean": ["Not logged in.", "", 0],
  noisy: ["Signed in.", "W1 admin_settings.go: could not read settings\n", 0],
  fail: ["", "boom\n", 2],
  silent: ["", "", 1],
  ok: ["", "", 0],
  usage: [JSON.stringify(usage), "", 0],
};
if (mode === "hang") setInterval(() => {}, 1000);
else {
  const [out, err, code] = prints[mode] ?? ["", "unknown mode", 9];
  process.stdout.write(out);
  process.stderr.write(err);
  process.exitCode = code;
}

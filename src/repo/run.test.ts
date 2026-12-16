import assert from "node:assert/strict";
import test from "node:test";
import { findServerUrl, runServer } from "./run.js";

test("runServer resolves with a failure code when the command isn't installed", async () => {
  const code = await runServer(
    process.cwd(),
    { cmd: "breakinggood-no-such-command", args: [], label: "breakinggood-no-such-command" },
    { open: false, knownPorts: [] },
  );
  assert.equal(code, 1);
});

test("findServerUrl strips ANSI escape codes from coloured Vite output", () => {
  const viteOutput = "\u001b[32m  ➜  \u001b[1mLocal:\u001b[22m   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n";
  assert.equal(findServerUrl(viteOutput), "http://localhost:5173/");
});

test("findServerUrl matches Next.js output", () => {
  const nextOutput = "  ▲ Next.js 15.0.0\n  - Local:        http://localhost:3000\n";
  assert.equal(findServerUrl(nextOutput), "http://localhost:3000");
});

test("findServerUrl rewrites 0.0.0.0 to localhost", () => {
  assert.equal(findServerUrl("Listening on http://0.0.0.0:4173/app"), "http://localhost:4173/app");
});

test("findServerUrl skips ignored ports when mock server logs before app server", () => {
  const mockFirst = "[1] mock api listening on http://localhost:8787\n[0] ➜ Local: http://localhost:5173/\n";
  assert.equal(findServerUrl(mockFirst, [8787]), "http://localhost:5173/");
  assert.equal(findServerUrl("[1] listening on port 8787", [8787]), null);
  assert.equal(findServerUrl("[1] listening on port 8787\n[0] listening on port 5173", [8787]), "http://localhost:5173");
});

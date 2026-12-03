import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prepareEnv } from "./env-file.js";

function tempRepo(example: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "breakinggood-env-"));
  writeFileSync(path.join(dir, ".env.example"), example);
  return dir;
}

test("fills a placeholder secret with 64 hex characters", () => {
  const dir = tempRepo("JWT_SECRET=change-me\n");
  const report = prepareEnv(dir);

  assert.deepEqual(report.autoFilled, ["JWT_SECRET"]);
  assert.match(readFileSync(path.join(dir, ".env"), "utf8"), /^JWT_SECRET=[a-f0-9]{64}\n$/);
});

test("leaves a real secret value alone", () => {
  const dir = tempRepo("JWT_EXPIRES_IN=7d\nSESSION_COOKIE_NAME=sid\n");
  const report = prepareEnv(dir);

  assert.deepEqual(report.autoFilled, []);
  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), "JWT_EXPIRES_IN=7d\nSESSION_COOKIE_NAME=sid\n");
});

test("reports an empty database URL as needing input", () => {
  const dir = tempRepo("DATABASE_URL=\n");

  assert.deepEqual(prepareEnv(dir).needsYou, [{ key: "DATABASE_URL", hint: "(empty)" }]);
});

test("strips an unquoted inline comment", () => {
  const dir = tempRepo("DEBUG=true # off in prod\n");
  prepareEnv(dir);

  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), "DEBUG=true\n");
});

test("keeps a hash inside a quoted value", () => {
  const dir = tempRepo('LABEL="a # b"\n');
  prepareEnv(dir);

  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), 'LABEL="a # b"\n');
});

test("never touches an existing env file", () => {
  const dir = tempRepo("JWT_SECRET=change-me\n");
  writeFileSync(path.join(dir, ".env"), "KEEP=existing\n");

  assert.deepEqual(prepareEnv(dir), { created: null, autoFilled: [], needsYou: [] });
  assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), "KEEP=existing\n");
});

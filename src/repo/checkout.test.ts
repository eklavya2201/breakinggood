import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../cli.js", import.meta.url));

test("local CLI scans in place; remote reuse requires the checkout's own matching origin", (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "breakinggood-checkout-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = path.join(cwd, "my app");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "package.json"), '{"name":"fixture","scripts":{"dev":"node index.js"}}');
  writeFileSync(path.join(dir, ".env.example"), "PORT=3000");
  const invoke = (...args: string[]) => spawnSync(process.execPath, [cli, ...args, "--scan-only", "--no-ai"], { cwd, encoding: "utf8" });
  const remote = "https://github.com/example/app";
  const reuse = () => invoke(remote, "--dir", dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
  const local = invoke("./my app");
  assert.equal(local.status, 0, local.stderr);
  assert.match(local.stdout, /Read the dependencies/);
  assert.equal(existsSync(path.join(dir, ".env")), false);
  assert.equal(existsSync(path.join(dir, ".git")), false);
  assert.equal(invoke("./missing").status, 1);
  assert.equal(invoke("./my app", "--dir", dir).status, 1);
  assert.match(reuse().stderr, /Cannot reuse/);
  git("init", "--quiet");
  assert.match(reuse().stderr, /Cannot reuse/);
  git("remote", "add", "origin", "git@github.com:example/app.git");
  const matched = reuse();
  assert.equal(matched.status, 0, matched.stderr);
  const nested = path.join(dir, "child");
  mkdirSync(nested);
  assert.match(invoke(remote, "--dir", nested).stderr, /Cannot reuse/);
  git("remote", "set-url", "origin", "https://github.com/other/app.git");
  const mismatch = reuse();
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /origin does not match/);
  assert.doesNotMatch(mismatch.stdout, /Detect the stack/);
});

test("clone into breakinggood review, then reuse that checkout", (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "breakinggood-clone-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const source = path.join(cwd, "source");
  const dest = path.join(cwd, "breakinggood review");
  mkdirSync(source);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: source, encoding: "utf8" }).trim();
  git("init", "--quiet");
  writeFileSync(path.join(source, "package.json"), '{"name":"fixture","scripts":{"dev":"node index.js"}}');
  git("add", "package.json");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "-c", "commit.gpgSign=false", "commit", "-qm", "fixture");
  const url = "https://github.com/eklavya2201/breakinggood";
  const args = [cli, url, "--dir", "breakinggood review", "--scan-only", "--no-ai"];
  // Redirect only the download to the fixture. The clone records the requested remote.
  const downloadEnv = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${source.replaceAll("\\", "/")}.insteadOf`,
    GIT_CONFIG_VALUE_0: url + ".git",
  };
  const first = spawnSync(process.execPath, args, { cwd, env: downloadEnv, encoding: "utf8" });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /cloned into/);
  assert.match(first.stdout, /Read the dependencies/);
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: dest, encoding: "utf8" }).trim(), git("rev-parse", "HEAD"));
  writeFileSync(path.join(dest, "local-note.txt"), "keep");
  const second = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /matching origin/);
  assert.match(second.stdout, /Read the dependencies/);
  assert.ok(existsSync(path.join(dest, "local-note.txt")));
});

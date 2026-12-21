import { test } from "node:test";
import assert from "node:assert/strict";
import { cloneFailureMessage } from "./git-errors.js";

test("missing or private repo → friendly message", () => {
  const msg = cloneFailureMessage("remote: Repository not found.\nfatal: repository 'https://github.com/x/y.git/' not found");
  assert.match(msg, /private or doesn't exist/);
  assert.doesNotMatch(msg, /fatal:/);
});

test("auth prompt suppressed → friendly message", () => {
  const msg = cloneFailureMessage("fatal: could not read Username for 'https://github.com': terminal prompts disabled");
  assert.match(msg, /breakinggood <folder>/);
});

test("other git failures keep git's output", () => {
  const msg = cloneFailureMessage("fatal: unable to access 'https://x/': Could not resolve host\n");
  assert.equal(msg, "git clone failed:\nfatal: unable to access 'https://x/': Could not resolve host");
});

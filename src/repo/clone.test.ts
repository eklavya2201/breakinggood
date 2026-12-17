import { test } from "node:test";
import assert from "node:assert/strict";
import { explainCloneFailure } from "./index.js";

test("repository not found → private-or-missing message", () => {
  const out = "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found";
  assert.match(explainCloneFailure(out), /this repo is private or doesn't exist/);
});

test("auth failure without a prompt → private-or-missing message", () => {
  const out = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
  assert.match(explainCloneFailure(out), /this repo is private or doesn't exist/);
});

test("other git errors keep the original output", () => {
  assert.equal(explainCloneFailure("fatal: unable to access x: Could not resolve host\n"), "git clone failed:\nfatal: unable to access x: Could not resolve host");
});

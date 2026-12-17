import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTarget } from "./detect-url.js";
import { parseFileBlocks } from "../ai/files.js";

test("github https url → repo", () => {
  const t = parseTarget("https://github.com/gxurav1710/YouPI-PG");
  assert.equal(t.mode, "repo");
  assert.equal(t.cloneUrl, "https://github.com/gxurav1710/YouPI-PG.git");
  assert.equal(t.name, "YouPI-PG");
});

test("github tree url keeps branch", () => {
  const t = parseTarget("github.com/owner/repo/tree/dev/apps/web");
  assert.equal(t.mode, "repo");
  assert.equal(t.branch, "dev");
});

test("ssh url → repo", () => {
  const t = parseTarget("git@github.com:owner/repo.git");
  assert.equal(t.mode, "repo");
  assert.equal(t.name, "repo");
});

test("website → site", () => {
  const t = parseTarget("stripe.com/pricing");
  assert.equal(t.mode, "site");
  assert.equal(t.name, "stripe-clone");
  assert.equal(t.url, "https://stripe.com/pricing");
});

test("file blocks parse, with and without fences", () => {
  const text = `=== FILE: package.json ===
{"name":"x"}
=== END FILE ===
=== FILE: src/App.jsx ===
\`\`\`jsx
export default () => null
\`\`\`
=== END FILE ===`;
  const files = parseFileBlocks(text);
  assert.equal(files.size, 2);
  assert.equal(files.get("package.json"), '{"name":"x"}\n');
  assert.equal(files.get("src/App.jsx"), "export default () => null\n");
});

test("file blocks refuse path traversal", () => {
  assert.throws(() => parseFileBlocks("=== FILE: ../evil ===\nx\n=== END FILE ==="));
});

test("bad url → one friendly error, not a TypeError", () => {
  assert.throws(
    () => parseTarget("http://"),
    (e: Error) => e.constructor === Error && /is not a valid URL/.test(e.message) && /github\.com\/owner\/repo/.test(e.message),
  );
});

test("bad url keeps the user's input in the message", () => {
  assert.throws(() => parseTarget("not a url"), /"not a url" is not a valid URL/);
});

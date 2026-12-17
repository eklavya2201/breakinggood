import assert from "node:assert/strict";
import test from "node:test";
import { BADGE_MARKDOWN, formatBadgeSnippet, normalizeRepoUrl } from "./badge.js";

test("normalizeRepoUrl converts SSH and .git remotes to clean HTTPS URLs", () => {
  assert.equal(normalizeRepoUrl("git@github.com:eklavya2201/breakinggood.git"), "https://github.com/eklavya2201/breakinggood");
  assert.equal(normalizeRepoUrl("https://github.com/eklavya2201/breakinggood.git"), "https://github.com/eklavya2201/breakinggood");
  assert.equal(normalizeRepoUrl("https://github.com/eklavya2201/breakinggood"), "https://github.com/eklavya2201/breakinggood");
});

test("formatBadgeSnippet includes the shields.io badge and npx breakinggood one-liner", () => {
  const withUrl = formatBadgeSnippet("git@github.com:acme/demo.git");
  assert.ok(withUrl.includes(BADGE_MARKDOWN));
  assert.ok(withUrl.includes("npx breakinggood https://github.com/acme/demo"));

  const fallback = formatBadgeSnippet();
  assert.ok(fallback.includes(BADGE_MARKDOWN));
  assert.ok(fallback.includes("npx breakinggood https://github.com/<owner>/<repo>"));
});

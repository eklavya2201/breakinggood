import { execFileSync } from "node:child_process";

export const BADGE_IMAGE_URL = "https://img.shields.io/badge/run%20with-breakinggood-10b981?style=flat-square";
export const BADGE_LINK_URL = "https://github.com/eklavya2201/breakinggood#what-it-actually-does";
export const BADGE_MARKDOWN = `[![Run with breakinggood](${BADGE_IMAGE_URL})](${BADGE_LINK_URL})`;

/**
 * Normalizes a git remote URL (including SSH remotes like `git@github.com:o/r.git`)
 * into a clean HTTPS repository URL suitable for `npx breakinggood <url>`.
 */
export function normalizeRepoUrl(raw: string): string {
  const trimmed = raw.trim();
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  return trimmed.replace(/\.git$/i, "");
}

/**
 * Formats the README badge markdown snippet and optional `npx breakinggood <url>` one-liner.
 */
export function formatBadgeSnippet(repoUrl?: string): string {
  const target = repoUrl ? normalizeRepoUrl(repoUrl) : "https://github.com/<owner>/<repo>";
  return `${BADGE_MARKDOWN}\n\n\`\`\`sh\nnpx breakinggood ${target}\n\`\`\``;
}

/**
 * Attempts to read `remote.origin.url` from the current git repository.
 */
export function detectGitRemoteUrl(cwd: string = process.cwd()): string | undefined {
  try {
    const out = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

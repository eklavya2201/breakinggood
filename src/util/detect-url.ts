export type Mode = "repo" | "site";

export interface ParsedTarget {
  mode: Mode;
  url: string;
  /** For repos: a clean clone URL. For sites: the normalised page URL. */
  cloneUrl?: string;
  /** Suggested directory name. */
  name: string;
  /** Optional branch/subpath for GitHub tree URLs. */
  branch?: string;
}

const GIT_HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "codeberg.org", "gitea.com"];

export function parseTarget(input: string): ParsedTarget {
  let raw = input.trim();
  if (!/^[a-z]+:\/\//i.test(raw) && !raw.startsWith("git@")) raw = "https://" + raw;

  // git@github.com:owner/repo.git
  const ssh = raw.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (ssh) {
    const [, host, p] = ssh;
    return { mode: "repo", url: raw, cloneUrl: raw, name: p.split("/").pop()!, };
  }

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(
      `"${input.trim()}" is not a URL breakinggood understands. ` +
        "Give a repo (https://github.com/owner/repo) or a website (https://example.com).",
    );
  }
  const host = u.hostname.toLowerCase();

  if (GIT_HOSTS.includes(host) || u.pathname.endsWith(".git")) {
    const parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length >= 2) {
      if (host === "gitlab.com") {
        const marker = parts.indexOf("-");
        const projectParts = marker === -1 ? parts : parts.slice(0, marker);
        if (projectParts.length >= 2) {
          const repo = projectParts.at(-1)!.replace(/\.git$/, "");
          return {
            mode: "repo",
            url: raw,
            cloneUrl: `${u.protocol}//${host}/${projectParts.join("/")}.git`,
            name: repo,
            branch: marker !== -1 && parts[marker + 1] === "tree" ? parts[marker + 2] : undefined,
          };
        }
      }
      const [owner, repoRaw, kind, branch] = parts;
      const repo = repoRaw.replace(/\.git$/, "");
      const cloneUrl = `${u.protocol}//${host}/${owner}/${repo}.git`;
      return {
        mode: "repo",
        url: raw,
        cloneUrl,
        name: repo,
        branch: kind === "tree" && branch ? branch : undefined,
      };
    }
  }

  const name = host.replace(/^www\./, "").split(".")[0] || "site";
  return { mode: "site", url: u.toString(), name: `${name}-clone` };
}

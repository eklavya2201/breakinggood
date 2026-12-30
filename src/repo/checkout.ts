import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { normalizeRepoUrl } from "../util/badge.js";

export function localDirectory(input: string): string | undefined {
  const explicit = path.isAbsolute(input) || /^\.{1,2}([\\/]|$)/.test(input);
  if (!explicit && (input.includes("://") || input.startsWith("git@") || !existsSync(input))) return;
  if (!statSync(input, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Local folder does not exist or is not a directory: ${input}`);
  }
  return path.resolve(input);
}

export function verifyCheckout(dir: string, expected: string): void {
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  let origin: string;
  try {
    // Git reports a relative prefix consistently for Windows short and long paths.
    if (git("rev-parse", "--is-inside-work-tree") !== "true" || git("rev-parse", "--show-prefix") !== "") {
      throw new Error("nested directory");
    }
    origin = git("remote", "get-url", "origin");
  } catch {
    throw new Error(`Cannot reuse ${dir}: expected a Git checkout root with an origin. Choose another --dir.`);
  }
  const normalize = (url: string) => normalizeRepoUrl(url.replace(/\/+$/, ""));
  if (normalize(origin) !== normalize(expected)) {
    throw new Error(`Cannot reuse ${dir}: its Git origin does not match the requested repository. Choose another --dir.`);
  }
}

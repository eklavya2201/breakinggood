#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { createRequire } from "node:module";
import { listProviders } from "./ai/resolve.js";
import { localDirectory } from "./repo/checkout.js";
import { clone, prepareAndRun } from "./repo/index.js";
import { reverseEngineerAndRun } from "./site/index.js";
import { detectGitRemoteUrl, formatBadgeSnippet } from "./util/badge.js";
import { parseTarget } from "./util/detect-url.js";
import { banner, log } from "./util/ui.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

const program = new Command();

program
  .name("breakinggood")
  .description("One command. Any URL. Cloned, reverse-engineered, running.")
  .version(version)
  .argument("[target]", "Local folder → run in place. GitHub/GitLab repo URL → clone & run.  Any other URL → rebuild as code & run.")
  .option("-d, --dir <path>", "target directory (default: derived from the URL)")
  .option("-y, --yes", "don't ask, just go", false)
  .option("--no-open", "don't open the browser")
  .option("--provider <name>", "ai provider: anthropic | openai | groq | openrouter | gemini | ollama")
  .option("--model <id>", "model id for the provider")
  .option("--no-ai", "repo mode: never call an AI, heuristics only")
  .option("--no-services", "repo mode: don't start databases/caches in Docker")
  .option("--scan-only", "repo mode: prepare checkout + safety scan, then stop", false)
  .option("--sanitize", "site mode: swap brand names/logos for neutral placeholders", false)
  .option("--capture-only", "site mode: save screenshots/DOM/API capture and stop (no AI needed)", false)
  .action(async (url: string | undefined, opts) => {
    banner(version);
    if (!url) {
      program.help();
      return;
    }
    try {
      const local = localDirectory(url);
      if (local && opts.dir !== undefined) throw new Error("--dir is only for remote targets. A local folder runs in place.");
      const target = local ? undefined : parseTarget(url);
      if (!target || target.mode === "repo") {
        const repoOpts = {
          dir: opts.dir,
          yes: opts.yes,
          open: opts.open,
          noAi: !opts.ai,
          scanOnly: opts.scanOnly,
          services: opts.services,
          provider: opts.provider,
          model: opts.model,
        };
        if (local) log.step(1, 6, `Use local folder ${local}`);
        const dir = target ? await clone(target, repoOpts) : local!;
        await prepareAndRun(dir, repoOpts);
      } else {
        await reverseEngineerAndRun(target, {
          dir: opts.dir,
          yes: opts.yes,
          open: opts.open,
          sanitize: opts.sanitize,
          captureOnly: opts.captureOnly,
          provider: opts.provider,
          model: opts.model,
        });
      }
    } catch (e) {
      log.blank();
      log.err((e as Error).message);
      process.exitCode = 1;
    }
  });

program
  .command("providers")
  .description("show which AI providers are configured in this shell")
  .action(() => {
    banner(version);
    for (const p of listProviders()) {
      console.log(
        `  ${p.available ? pc.green("●") : pc.dim("○")} ${p.id.padEnd(11)} ${pc.dim("default model: " + p.defaultModel)}`,
      );
    }
    console.log();
    console.log(pc.dim("  set ANTHROPIC_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY or OLLAMA_HOST"));
    console.log(pc.dim("  override with --provider / --model or BREAKINGGOOD_PROVIDER / BREAKINGGOOD_MODEL"));
  });

program
  .command("badge")
  .description("print a 'Run with breakinggood' README badge snippet")
  .argument("[url]", "repository URL (defaults to current git origin remote)")
  .action((url?: string) => {
    const resolved = url ?? detectGitRemoteUrl();
    console.log(formatBadgeSnippet(resolved));
  });

program
  .command("mcp")
  .description("run as an MCP server (stdio) for Claude Code, Cursor, Codex and friends")
  .action(async () => {
    const { startMcpServer } = await import("./mcp.js");
    await startMcpServer();
  });

program.parseAsync(process.argv);

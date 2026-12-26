import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { RepoFacts } from "./detect-stack.js";

/**
 * The commands an AI planner may ask for. The planner reads a README written by
 * a stranger, so its answer is untrusted: a command runs only when every one of
 * its arguments matches a form below. The forms run the repository's own code
 * and install its own dependencies, nothing else.
 *
 * Placeholders:
 *   <script>  a script in package.json           <task>  a task in deno.json
 *   <dir>     a folder in the repo, "." or "./x"
 *   <.py>     an existing file in the repo with that extension (`|` separates several)
 *   <app>     a Python "module:attribute"        <name>  a plain identifier
 *   <host>, <port>, <host:port>
 */
export interface AllowedForm {
  /** Arguments that must come first, in this order. */
  args: string;
  /** Optional flags that may follow, in any order. */
  flags?: readonly string[];
}

const forms = (flags: readonly string[], ...args: string[]): AllowedForm[] => args.map((a) => ({ args: a, flags }));

const SERVE_FLAGS = ["--host <host>", "--host", "--port <port>", "-p <port>"];
const SCRIPT_FLAGS = ["--", ...SERVE_FLAGS, "--open"];
const JS = "<.js|.mjs|.cjs|.ts|.mts>";

const PYTHON_SERVERS: AllowedForm[] = [
  ...forms([...SERVE_FLAGS, "--app <name>", "--debug"], "flask run"),
  ...forms([...SERVE_FLAGS, "--reload"], "uvicorn <app>"),
  ...forms(["-b <host:port>", "--bind <host:port>", "--reload"], "gunicorn <app>"),
  ...forms(["--server.port <port>"], "streamlit run <.py>"),
];
const PIP: AllowedForm[] = forms(["-q", "--quiet"], "install -r <.txt>", "install -q -r <.txt>", "install .", "install -q .");
const PYTHON: AllowedForm[] = [
  { args: "-m venv .venv" },
  ...prefix("-m pip", PIP),
  ...prefix("-m", PYTHON_SERVERS),
  { args: "-m http.server" },
  { args: "-m http.server <port>" },
  { args: "manage.py migrate" },
  { args: "manage.py runserver" },
  { args: "manage.py runserver <port>" },
  { args: "manage.py runserver <host:port>" },
  ...forms(SERVE_FLAGS, "<.py>"),
];
const PYTHON_RUNNER: AllowedForm[] = [...prefix("run", PYTHON_SERVERS), ...forms(SERVE_FLAGS, "run python <.py>")];
const MAVEN: AllowedForm[] = forms(
  ["-DskipTests", "-q", "-B"],
  "spring-boot:run", "quarkus:dev", "jetty:run", "compile", "package", "install", "clean package", "clean install",
);
const GRADLE: AllowedForm[] = forms(["--no-daemon"], "bootRun", "run", "build", "assemble");
const COMPOSE: AllowedForm[] = [
  ...forms(["--build", "-d", "--detach"], "up", "-f <.yml|.yaml> up"),
  { args: "build" },
  { args: "pull" },
];

export const ALLOWED_COMMANDS: ReadonlyMap<string, readonly AllowedForm[]> = new Map([
  ["npm", [
    ...forms(["--legacy-peer-deps", "--no-audit", "--no-fund"], "install", "i", "ci"),
    ...forms(SCRIPT_FLAGS, "run <script>"),
    { args: "start" },
  ]],
  ["pnpm", [...forms(["--frozen-lockfile"], "install", "i"), ...forms(SCRIPT_FLAGS, "run <script>", "<script>")]],
  ["yarn", [...forms(["--frozen-lockfile", "--immutable"], "", "install"), ...forms(SCRIPT_FLAGS, "run <script>", "<script>")]],
  ["bun", [...forms(["--frozen-lockfile"], "install"), ...forms(SCRIPT_FLAGS, "run <script>", "<script>", `run ${JS}`, JS)]],
  ["node", forms(SERVE_FLAGS, JS)],
  ["deno", [
    { args: "install" },
    { args: "task <task>" },
    ...forms(["--port <port>"], ...["-A ", "--allow-all ", ""].map((permission) => `run ${permission}${JS}`)),
  ]],
  ["python", PYTHON],
  ["python3", PYTHON],
  ...[".venv/bin/python", ".venv/bin/python3", ".venv\\Scripts\\python.exe", ".venv/Scripts/python.exe"].map(
    (cmd): [string, AllowedForm[]] => [cmd, PYTHON],
  ),
  ["pip", PIP],
  ["pip3", PIP],
  ["uv", [{ args: "sync" }, { args: "venv" }, ...prefix("pip", PIP), ...PYTHON_RUNNER]],
  ["poetry", [{ args: "install" }, ...PYTHON_RUNNER]],
  ["go", [{ args: "mod download" }, { args: "build" }, { args: "build ./..." }, { args: "run <dir>" }, { args: "run <.go>" }]],
  ["cargo", [{ args: "fetch" }, ...forms(["--release", "--bin <name>", "--features <name>"], "build", "run")]],
  ["mvn", MAVEN],
  ["./mvnw", MAVEN],
  ["mvnw.cmd", MAVEN],
  ["gradle", GRADLE],
  ["./gradlew", GRADLE],
  ["gradlew.bat", GRADLE],
  ["dotnet", [
    { args: "restore" },
    ...forms(["--project <dir>", "--project <.csproj|.fsproj>"], "build", "run", "watch", "watch run"),
  ]],
  ["composer", forms(["--no-interaction", "--no-dev"], "install")],
  ["php", [
    ...forms(SERVE_FLAGS, "artisan serve"),
    { args: "artisan key:generate" },
    { args: "artisan migrate" },
    ...forms(["-t <dir>"], "-S <host:port>"),
  ]],
  ["bundle", [
    { args: "install" },
    ...forms(["-p <port>", "-b <host>"], "exec rails server", "exec rails s", "exec rackup"),
    ...forms(["--port <port>", "--host <host>", "--livereload"], "exec jekyll serve"),
  ]],
  ["mix", [{ args: "deps.get" }, { args: "setup" }, { args: "phx.server" }, { args: "run --no-halt" }]],
  ["docker", prefix("compose", COMPOSE)],
  ["docker-compose", COMPOSE],
  ["hugo", forms(["-D", "--buildDrafts", "--port <port>"], "server", "serve")],
]);

/** Flags that make a tool run code or a command given on the command line. */
const INLINE_CODE_FLAGS = /^(?:-e|-c|-ec|-enc|-encodedcommand|-command|-exec|--eval|--exec|--command|--print)$/i;
/** Everything else can mean something to a shell, and commands run through one on Windows. */
const PLAIN_ARGUMENT = /^[A-Za-z0-9_@+=:,./\\-]+$/;

function prefix(start: string, list: readonly AllowedForm[]): AllowedForm[] {
  return list.map((f) => ({ ...f, args: `${start} ${f.args}` }));
}

const words = (s: string): string[] => s.split(" ").filter(Boolean);

/** Returns why a command must not run, or null when it matches an allowed form. */
export function rejectionReason(cmd: string, args: readonly string[], facts: RepoFacts): string | null {
  const allowed = ALLOWED_COMMANDS.get(cmd);
  if (!allowed) return "this tool is not on the allowlist";

  // "--port=3000" is checked as "--port 3000".
  const parts = args.flatMap((a) => {
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    return eq > 0 ? [a.slice(0, eq), a.slice(eq + 1)] : [a];
  });
  const inline = parts.find((p) => INLINE_CODE_FLAGS.test(p));
  if (inline) return `"${inline}" runs code given on the command line`;
  if (parts.some((p) => !PLAIN_ARGUMENT.test(p))) return "an argument has characters that a shell could interpret";

  // When nothing matches, report the form that got furthest.
  let furthest = -1;
  let reason = "";
  for (const form of allowed) {
    const expected = words(form.args);
    const at = expected.findIndex((e, i) => parts[i] === undefined || mismatch(e, parts[i], facts) !== null);
    if (at < 0) {
      const extra = unexpectedFlag(parts.slice(expected.length), form.flags ?? [], facts);
      if (extra === null) return cmd === "npm" && form.args === "start" ? mismatch("<script>", "start", facts) : null;
      if (expected.length > furthest) [furthest, reason] = [expected.length, `"${extra}" is not an allowed argument here`];
    } else if (at > furthest || (at === furthest && expected[at].startsWith("<"))) {
      furthest = at;
      reason = parts[at] === undefined ? "the command is incomplete" : mismatch(expected[at], parts[at], facts)!;
    }
  }
  return reason;
}

/** The first argument that is not one of the allowed flags, or null. */
function unexpectedFlag(rest: readonly string[], flags: readonly string[], facts: RepoFacts): string | null {
  for (let i = 0; i < rest.length; ) {
    const flag = flags.map(words).find((f) => f.every((e, j) => rest[i + j] !== undefined && mismatch(e, rest[i + j], facts) === null));
    if (!flag) return rest[i];
    i += flag.length;
  }
  return null;
}

/** Why `value` does not fit one word of a form, or null when it does. */
function mismatch(expected: string, value: string, facts: RepoFacts): string | null {
  const unless = (ok: boolean, reason: string) => (ok ? null : reason);
  switch (expected) {
    case "<script>":
      return unless(hasScript(facts.packageJson?.scripts, value), `package.json has no "${value}" script`);
    case "<task>":
      return unless(hasScript(denoTasks(facts.dir), value), `deno.json has no "${value}" task`);
    case "<app>":
      return unless(/^[A-Za-z_][\w.]*:[A-Za-z_]\w*$/.test(value), `"${value}" is not a module:attribute name`);
    case "<name>":
      return unless(/^[A-Za-z_][\w-]*$/.test(value), `"${value}" is not a plain name`);
    case "<port>":
      return unless(isPort(value), `"${value}" is not a port`);
    case "<host>":
      return unless(isHost(value), `"${value}" is not a local address`);
    case "<host:port>": {
      const colon = value.lastIndexOf(":");
      return unless(isHost(value.slice(0, colon)) && isPort(value.slice(colon + 1)), `"${value}" is not a local address and port`);
    }
    case "<dir>":
      return unless(/^\.(?:[\\/]|$)/.test(value) && isInRepo(facts.dir, value, "dir"), `"${value}" is not a folder in this repository`);
  }
  if (expected.startsWith("<.")) {
    const extensions = expected.slice(1, -1).split("|");
    return unless(
      extensions.includes(path.extname(value)) && isInRepo(facts.dir, value, "file"),
      `"${value}" is not a ${extensions.join(" or ")} file in this repository`,
    );
  }
  return unless(expected === value, `"${value}" is not an allowed argument here`);
}

const isPort = (s: string) => /^[1-9]\d{0,4}$/.test(s) && Number(s) <= 65535;
const isHost = (s: string) => ["localhost", "127.0.0.1", "0.0.0.0"].includes(s);

function hasScript(scripts: unknown, name: string): boolean {
  return !name.startsWith("-") && !!scripts && typeof scripts === "object" && Object.hasOwn(scripts, name);
}

function denoTasks(dir: string): unknown {
  try {
    return JSON.parse(readFileSync(path.join(dir, "deno.json"), "utf8")).tasks;
  } catch {
    return undefined;
  }
}

/** True for an existing path that is still inside the repo after symlinks are followed. */
function isInRepo(dir: string, value: string, kind: "file" | "dir"): boolean {
  // A colon makes a path a URL, a package specifier or a Windows drive for some tools.
  if (value.startsWith("-") || value.includes(":") || path.isAbsolute(value)) return false;
  const full = path.join(dir, value);
  if (!existsSync(full)) return false;
  const rel = path.relative(realpathSync(dir), realpathSync(full));
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return false;
  const stat = statSync(full);
  return kind === "file" ? stat.isFile() : stat.isDirectory();
}

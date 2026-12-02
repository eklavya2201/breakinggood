import { existsSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { run, which } from "../util/shell.js";

/**
 * Backing services a repo needs to boot (Postgres, MySQL, MongoDB, Redis).
 * We read what the repo asks for (.env keys, URL schemes, Prisma provider,
 * dependencies), start each one in Docker on a free port, and write the
 * connection URLs into .env, so a full-stack app runs instead of crashing on
 * a missing DATABASE_URL.
 */

export type ServiceId = "postgres" | "mysql" | "mongo" | "redis";

interface ServiceSpec {
  image: string;
  port: number;
  env: Record<string, string>;
  /** Command run inside the container; exit 0 = ready. */
  ready: string[];
  url: (port: number) => string;
}

export const SERVICES: Record<ServiceId, ServiceSpec> = {
  postgres: {
    image: "postgres:16-alpine",
    port: 5432,
    env: { POSTGRES_USER: "postgres", POSTGRES_PASSWORD: "postgres", POSTGRES_DB: "app" },
    ready: ["pg_isready", "-U", "postgres", "-d", "app"],
    url: (p) => `postgresql://postgres:postgres@localhost:${p}/app`,
  },
  mysql: {
    image: "mysql:8.4",
    port: 3306,
    env: { MYSQL_ROOT_PASSWORD: "root", MYSQL_DATABASE: "app" },
    // mysqladmin ping answers during init too, so ask for the real database.
    ready: ["mysql", "-uroot", "-proot", "-h127.0.0.1", "-e", "SELECT 1", "app"],
    url: (p) => `mysql://root:root@localhost:${p}/app`,
  },
  mongo: {
    image: "mongo:7",
    port: 27017,
    env: {},
    ready: ["mongosh", "--quiet", "--eval", "db.runCommand({ ping: 1 }).ok"],
    url: (p) => `mongodb://localhost:${p}/app`,
  },
  redis: {
    image: "redis:7-alpine",
    port: 6379,
    env: {},
    ready: ["redis-cli", "ping"],
    url: (p) => `redis://localhost:${p}`,
  },
};

export interface ServiceNeed {
  service: ServiceId;
  /** .env keys that will get this service's URL. */
  keys: string[];
  why: string;
}

const DB_KEY_RE = /^(?:[A-Z0-9_]*_)?(DATABASE_URL|DB_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|POSTGRES_URL_NON_POOLING|DIRECT_URL|PG_URL|MYSQL_URL)$/;
const REDIS_KEY_RE = /^(?:[A-Z0-9_]*_)?(REDIS_URL|REDIS_URI|KV_URL|CACHE_URL|BROKER_URL|CELERY_BROKER_URL)$/;
const MONGO_KEY_RE = /^(?:[A-Z0-9_]*_)?(MONGO_URL|MONGO_URI|MONGODB_URL|MONGODB_URI|MONGO_DB_URL)$/;

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|db|database|postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|cache)$/i;

/** Parse KEY=value lines (comments and blanks skipped, surrounding quotes removed). */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^["']/.test(v)) v = v.replace(/^(["'])(.*)\1.*$/, "$2");
    else v = v.replace(/\s+#.*$/, "");
    out.set(m[1], v.trim());
  }
  return out;
}

/**
 * True when we may replace this value: empty, an obvious placeholder, or a URL
 * pointing at this machine / a compose service name. A real remote URL is the
 * user's choice and is never touched.
 */
export function isReplaceable(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (/^(your|change|replace|xxx|<|\.\.\.|todo|placeholder|dummy)/i.test(v)) return true;
  if (/USER(NAME)?:PASSWORD@|\[.+\]|<.+>/i.test(v)) return true;
  try {
    const host = new URL(v).hostname;
    return LOCAL_HOST_RE.test(host);
  } catch {
    return false;
  }
}

function serviceFromScheme(value: string): ServiceId | null {
  const s = value.trim().toLowerCase();
  if (/^postgres(ql)?(\+\w+)?:/.test(s)) return "postgres";
  if (/^(mysql|mariadb)(\+\w+)?:/.test(s)) return "mysql";
  if (/^mongodb(\+srv)?:/.test(s)) return "mongo";
  if (/^rediss?:/.test(s)) return "redis";
  return null;
}

export interface RepoSignals {
  /** Lower-cased dependency names from every manifest we could read. */
  deps: Set<string>;
  /** `provider` from prisma/schema.prisma, if any. */
  prismaProvider?: string;
}

const PG_DEPS = ["pg", "postgres", "@neondatabase/serverless", "@vercel/postgres", "psycopg", "psycopg2", "psycopg2-binary", "asyncpg", "github.com/lib/pq", "github.com/jackc/pgx/v5", "pg-promise"];
const MYSQL_DEPS = ["mysql", "mysql2", "pymysql", "mysqlclient", "github.com/go-sql-driver/mysql"];
const MONGO_DEPS = ["mongoose", "mongodb", "pymongo", "motor", "go.mongodb.org/mongo-driver"];
const REDIS_DEPS = ["redis", "ioredis", "bullmq", "bull", "@upstash/redis", "celery", "rq", "github.com/redis/go-redis/v9"];

/** Decide which services are needed from the env file text and repo signals. Pure: no IO. */
export function planServices(envText: string, signals: RepoSignals): ServiceNeed[] {
  const env = parseEnv(envText);
  const hasDep = (list: string[]) => list.some((d) => signals.deps.has(d));
  const sqlGuess = (): ServiceId | null => {
    const p = signals.prismaProvider;
    if (p === "postgresql" || p === "postgres") return "postgres";
    if (p === "mysql") return "mysql";
    if (p === "mongodb") return "mongo";
    if (p === "sqlite") return null;
    if (hasDep(PG_DEPS)) return "postgres";
    if (hasDep(MYSQL_DEPS)) return "mysql";
    if (hasDep(MONGO_DEPS)) return "mongo";
    return null;
  };

  const needs = new Map<ServiceId, ServiceNeed>();
  const add = (service: ServiceId, key: string, why: string) => {
    const n = needs.get(service) ?? { service, keys: [], why };
    if (!n.keys.includes(key)) n.keys.push(key);
    needs.set(service, n);
  };

  for (const [key, value] of env) {
    if (!isReplaceable(value)) continue;
    const upper = key.toUpperCase();
    // sqlite / file URLs work without a server
    if (/^(file:|sqlite)/i.test(value.trim())) continue;
    const scheme = serviceFromScheme(value);
    if (DB_KEY_RE.test(upper)) {
      const s = scheme ?? (/MYSQL/.test(upper) ? "mysql" : /POSTGRES|PG_/.test(upper) ? "postgres" : sqlGuess());
      if (s) add(s, key, `${key} in .env${scheme ? ` (${scheme} URL)` : signals.prismaProvider ? ` (prisma: ${signals.prismaProvider})` : ""}`);
    } else if (REDIS_KEY_RE.test(upper)) {
      if (scheme === "redis" || (!scheme && !/^amqp/i.test(value))) add("redis", key, `${key} in .env`);
    } else if (MONGO_KEY_RE.test(upper)) {
      add("mongo", key, `${key} in .env`);
    }
  }
  return [...needs.values()];
}

/** Replace KEY=... lines in env text; keys not present are appended. Keeps everything else as is. */
export function applyEnv(text: string, values: Record<string, string>): string {
  const pending = new Map(Object.entries(values));
  const lines = text.split(/\r?\n/).map((line) => {
    const m = line.match(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)/);
    if (!m || !pending.has(m[2])) return line;
    const v = pending.get(m[2])!;
    pending.delete(m[2]);
    return `${m[1]}${m[2]}=${v}`;
  });
  for (const [k, v] of pending) lines.push(`${k}=${v}`);
  return lines.join("\n");
}

/** Collect dependency names + Prisma provider from the usual manifests. */
export function readSignals(dir: string): RepoSignals {
  const deps = new Set<string>();
  const read = (f: string) => {
    try {
      return readFileSync(path.join(dir, f), "utf8");
    } catch {
      return "";
    }
  };
  try {
    const pkg = JSON.parse(read("package.json") || "{}");
    for (const k of ["dependencies", "devDependencies"]) for (const d of Object.keys(pkg[k] ?? {})) deps.add(d.toLowerCase());
  } catch {
    /* malformed */
  }
  for (const line of (read("requirements.txt") + "\n" + read("pyproject.toml") + "\n" + read("Pipfile")).split(/\r?\n/)) {
    const m = line.trim().match(/^["']?([A-Za-z0-9_.-]+)/);
    if (m) deps.add(m[1].toLowerCase());
  }
  for (const m of read("go.mod").matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w./-]+)\s+v/gm)) deps.add(m[1].toLowerCase());
  for (const m of read("Gemfile").matchAll(/gem\s+["']([\w-]+)["']/g)) deps.add(m[1].toLowerCase());

  let prismaProvider: string | undefined;
  for (const f of ["prisma/schema.prisma", "schema.prisma"]) {
    const ds = read(f).match(/datasource\s+\w+\s*\{[^}]*provider\s*=\s*"(\w+)"/);
    if (ds) {
      prismaProvider = ds[1];
      break;
    }
  }
  return { deps, prismaProvider };
}

/** The env file we should plan from: .env if it exists, else the example. */
export function envSource(dir: string): string | null {
  for (const f of [".env", ".env.local", ".env.example", ".env.sample", ".env.template"]) {
    if (existsSync(path.join(dir, f))) return path.join(dir, f);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Docker side

export async function dockerAvailable(): Promise<boolean> {
  if (!which("docker")) return false;
  const r = await run("docker", ["info", "--format", "{{.ServerVersion}}"], { cwd: process.cwd(), quiet: true }).catch(() => null);
  return !!r && r.code === 0;
}

export function containerName(repoName: string, service: ServiceId): string {
  return `bg-${repoName.toLowerCase().replace(/[^a-z0-9_.-]/g, "-").slice(0, 40)}-${service}`;
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

async function freePort(start: number): Promise<number> {
  for (let p = start; p < start + 100; p++) if (await portFree(p)) return p;
  throw new Error(`no free port near ${start}`);
}

const docker = (args: string[]) => run("docker", args, { cwd: process.cwd(), quiet: true });

/**
 * Starts our existing container if needed and returns its host port.
 * null = no such container, 0 = it exists but can't be used.
 * Args stay simple on purpose: on Windows run() goes through cmd, which
 * mangles Go templates that contain spaces or quotes.
 */
async function reuseContainer(name: string, inner: number): Promise<number | null> {
  const st = await docker(["inspect", "--format", "{{.State.Running}}", name]);
  if (st.code !== 0) return null;
  if (st.output.trim() !== "true" && (await docker(["start", name])).code !== 0) return 0;
  const p = await docker(["port", name, `${inner}/tcp`]);
  const m = p.output.match(/:(\d+)\s*$/m);
  return m ? Number(m[1]) : 0;
}

export interface StartedService {
  service: ServiceId;
  name: string;
  port: number;
  url: string;
  reused: boolean;
}

export async function startService(repoName: string, service: ServiceId, onStatus?: (s: string) => void): Promise<StartedService> {
  const spec = SERVICES[service];
  const name = containerName(repoName, service);
  let reused = false;
  let port: number;

  const existing = await reuseContainer(name, spec.port);
  if (existing) {
    port = existing;
    reused = true;
  } else {
    if (existing === 0) await docker(["rm", "-f", name]); // ours but unusable: replace it
    port = await freePort(spec.port);
    // Docker can hold ports the host doesn't see (a stopped container's binding
    // on Docker Desktop), so on "port is already allocated" try the next one.
    for (let attempt = 0; ; attempt++) {
      onStatus?.(`pulling/starting ${spec.image} on :${port}…`);
      const args = ["run", "-d", "--name", name, "--label", "breakinggood=1", "-p", `127.0.0.1:${port}:${spec.port}`];
      for (const [k, v] of Object.entries(spec.env)) args.push("-e", `${k}=${v}`);
      args.push(spec.image);
      const r = await docker(args);
      if (r.code === 0) break;
      await docker(["rm", "-f", name]);
      if (!/port is already allocated|address already in use/i.test(r.output) || attempt >= 10) {
        throw new Error(`docker run ${spec.image} failed:\n${r.output.trim().slice(-800)}`);
      }
      port = await freePort(port + 1);
    }
  }

  onStatus?.(`waiting for ${service} to accept connections…`);
  const deadline = Date.now() + 90_000;
  for (;;) {
    const r = await docker(["exec", name, ...spec.ready]);
    if (r.code === 0) break;
    if (Date.now() > deadline) throw new Error(`${service} didn't become ready in 90 s (docker logs ${name})`);
    await new Promise((res) => setTimeout(res, 1000));
  }
  return { service, name, port, url: spec.url(port), reused };
}

/** Write each started service's URL into .env for the keys that asked for it. Returns the keys written. */
export function writeServiceUrls(dir: string, needs: ServiceNeed[], started: StartedService[]): string[] {
  const target = path.join(dir, ".env");
  const text = existsSync(target) ? readFileSync(target, "utf8") : "";
  const current = parseEnv(text);
  const values: Record<string, string> = {};
  for (const n of needs) {
    const s = started.find((x) => x.service === n.service);
    if (!s) continue;
    for (const k of n.keys) {
      // .env may have been filled by hand since we planned from .env.example
      if (current.has(k) && !isReplaceable(current.get(k)!)) continue;
      values[k] = s.url;
    }
  }
  if (Object.keys(values).length) writeFileSync(target, applyEnv(text, values));
  return Object.keys(values);
}

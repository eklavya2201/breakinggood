import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyEnv, isReplaceable, parseEnv, planServices, readSignals, type RepoSignals } from "./services.js";

const none: RepoSignals = { deps: new Set<string>() };
const summary = (envText: string, signals = none) =>
  planServices(envText, signals).map((n) => `${n.service}:${n.keys.join(",")}`);

test("postgres from the URL scheme", () => {
  assert.deepEqual(summary("DATABASE_URL=postgresql://user:password@localhost:5432/mydb"), ["postgres:DATABASE_URL"]);
});

test("empty DATABASE_URL uses prisma's provider", () => {
  assert.deepEqual(summary("DATABASE_URL=", { deps: new Set(), prismaProvider: "postgresql" }), ["postgres:DATABASE_URL"]);
  assert.deepEqual(summary("DATABASE_URL=", { deps: new Set(), prismaProvider: "mysql" }), ["mysql:DATABASE_URL"]);
});

test("empty DATABASE_URL falls back to dependencies", () => {
  assert.deepEqual(summary('DATABASE_URL=""', { deps: new Set(["mongoose"]) }), ["mongo:DATABASE_URL"]);
  assert.deepEqual(summary("DATABASE_URL=", { deps: new Set(["psycopg2-binary"]) }), ["postgres:DATABASE_URL"]);
});

test("empty DATABASE_URL with no signal starts nothing", () => {
  assert.deepEqual(summary("DATABASE_URL="), []);
});

test("sqlite and file URLs need no server", () => {
  assert.deepEqual(summary("DATABASE_URL=file:./dev.db", { deps: new Set(["pg"]) }), []);
  assert.deepEqual(summary("DATABASE_URL=", { deps: new Set(["pg"]), prismaProvider: "sqlite" }), []);
});

test("real remote URLs are never replaced", () => {
  assert.deepEqual(summary("DATABASE_URL=postgres://app:s3cr3t@db.prod.example.com:5432/app"), []);
  assert.deepEqual(summary("REDIS_URL=rediss://default:abc@eu1.upstash.io:6379"), []);
});

test("compose service hostnames count as local", () => {
  assert.deepEqual(summary("DATABASE_URL=postgres://postgres:postgres@db:5432/app"), ["postgres:DATABASE_URL"]);
});

test("redis, mongo and several keys for one service", () => {
  const env = [
    "POSTGRES_PRISMA_URL=postgres://USER:PASSWORD@HOST/db",
    "POSTGRES_URL_NON_POOLING=postgres://USER:PASSWORD@HOST/db",
    "REDIS_URL=redis://localhost:6379",
    "MONGODB_URI=",
    "STRIPE_KEY=",
  ].join("\n");
  assert.deepEqual(summary(env), [
    "postgres:POSTGRES_PRISMA_URL,POSTGRES_URL_NON_POOLING",
    "redis:REDIS_URL",
    "mongo:MONGODB_URI",
  ]);
});

test("a non-redis broker URL is left alone", () => {
  assert.deepEqual(summary("CELERY_BROKER_URL=amqp://guest:guest@localhost//"), []);
});

test("isReplaceable", () => {
  assert.equal(isReplaceable(""), true);
  assert.equal(isReplaceable("your-database-url"), true);
  assert.equal(isReplaceable("postgres://localhost/x"), true);
  assert.equal(isReplaceable("postgres://a:b@neon.tech/x"), false);
  assert.equal(isReplaceable("7d"), false);
});

test("parseEnv strips quotes and inline comments", () => {
  const env = parseEnv('A="x # y"\nB=hello # note\nexport C=1\n# D=2');
  assert.equal(env.get("A"), "x # y");
  assert.equal(env.get("B"), "hello");
  assert.equal(env.get("C"), "1");
  assert.equal(env.has("D"), false);
});

test("applyEnv replaces in place, keeps other lines, appends new keys", () => {
  const out = applyEnv("# db\nDATABASE_URL=\nPORT=3000", { DATABASE_URL: "postgresql://x", REDIS_URL: "redis://y" });
  assert.equal(out, "# db\nDATABASE_URL=postgresql://x\nPORT=3000\nREDIS_URL=redis://y");
});

test("readSignals reads package.json, requirements.txt and prisma", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bg-svc-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { ioredis: "^5" } }));
  writeFileSync(path.join(dir, "requirements.txt"), "Django==5.0\npsycopg[binary]>=3\n");
  mkdirSync(path.join(dir, "prisma"));
  writeFileSync(path.join(dir, "prisma", "schema.prisma"), 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}');
  const s = readSignals(dir);
  assert.equal(s.prismaProvider, "postgresql");
  assert.ok(s.deps.has("ioredis"));
  assert.ok(s.deps.has("psycopg"));
  assert.ok(s.deps.has("django"));
});

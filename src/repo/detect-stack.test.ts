import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { heuristicPlan, nodeDefaultPort, readFacts, type RepoFacts } from "./detect-stack.js";

test("maps common Node frameworks to their default dev ports", () => {
  assert.equal(nodeDefaultPort({ dependencies: { next: "14.0.0" } }), 3000);
  assert.equal(nodeDefaultPort({ dependencies: { "react-scripts": "5.0.1" } }), 3000);
  assert.equal(nodeDefaultPort({ devDependencies: { vite: "5.0.0" } }), 5173);
  assert.equal(nodeDefaultPort({ devDependencies: { "@sveltejs/kit": "2.0.0" } }), 5173);
  assert.equal(nodeDefaultPort({ dependencies: { astro: "4.0.0" } }), 4321);
  assert.equal(nodeDefaultPort({ dependencies: { "@angular/core": "17.0.0" } }), 4200);
  assert.equal(nodeDefaultPort({ dependencies: { gatsby: "5.0.0" } }), 8000);
  assert.equal(nodeDefaultPort({ dependencies: { expo: "50.0.0" } }), 8081);
});

test("returns nothing for a plain Node project", () => {
  assert.equal(nodeDefaultPort({ dependencies: { express: "4.0.0" } }), undefined);
  assert.equal(nodeDefaultPort({}), undefined);
});

test("heuristicPlan fills ports for a Node repo", () => {
  const facts: RepoFacts = {
    dir: "/nonexistent",
    tree: "",
    readme: "",
    stack: "node",
    packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "5.0.0" } },
  };
  assert.deepEqual(heuristicPlan(facts).ports, [5173]);
});

function composePlan(filename: string, contents: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "bg-compose-"));
  try {
    writeFileSync(path.join(dir, filename), contents);
    return heuristicPlan(readFacts(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("Compose plans use host ports from short mappings across services", () => {
  const plan = composePlan("docker-compose.yml", `services:
  web:
    ports:
      - "3000:3000"
      - 8080:80 # HTTP
    volumes:
      - "9000:90"
  api:
    ports:
      - '127.0.0.1:5000:8000/tcp'
      - "8080:80"
`);
  assert.deepEqual(plan.run?.args, ["compose", "up"]);
  assert.deepEqual(plan.ports, [3000, 8080, 5000]);
});

test("Compose plans read numeric and quoted published ports in long syntax", () => {
  const plan = composePlan("compose.yaml", `services:
  web:
    ports: # public endpoints
      - target: 80
        published: 8080
      - published: "8443"
        target: 443
    environment:
      published: 9999
`);
  assert.deepEqual(plan.ports, [8080, 8443]);
});

test("Compose lists can line up with the ports key and stop at the next key", () => {
  const plan = composePlan("docker-compose.yaml", `services:
  web:
    ports:
    # alternate HTTP port
    - "8081:80"
    volumes:
    - "9000:90"
`);
  assert.deepEqual(plan.ports, [8081]);
});

test("Compose plans leave ports unknown without a fixed host mapping", () => {
  const plan = composePlan("compose.yml", `services:
  web:
    ports:
      - 80
      - target: 443
      - "\${HOST_PORT}:8080"
      - "8000-8005:80"
      - "0:80"
      - "70000:80"
    expose:
      - "3000"
`);
  assert.deepEqual(plan.ports, []);
});

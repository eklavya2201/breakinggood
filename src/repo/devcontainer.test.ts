import assert from "node:assert/strict";
import test from "node:test";
import type { RunPlan } from "./detect-stack.js";
import { generateDevcontainerFiles } from "./devcontainer.js";

const NODE_PLAN: RunPlan = {
  stack: "node",
  packageManager: "npm",
  install: [{ cmd: "npm", args: ["install"], label: "npm install" }],
  run: { cmd: "npm", args: ["run", "dev"], label: "npm run dev" },
  ports: [5173],
  reasons: ["package.json found"],
  confident: true,
};

test("generateDevcontainerFiles emits devcontainer.json for standalone plan", () => {
  const files = generateDevcontainerFiles(NODE_PLAN, [], "demo-app");
  assert.deepEqual(Object.keys(files), [".devcontainer/devcontainer.json"]);
  assert.deepEqual(JSON.parse(files[".devcontainer/devcontainer.json"]), {
    name: "demo-app",
    image: "mcr.microsoft.com/devcontainers/javascript-node:22",
    forwardPorts: [5173],
    postCreateCommand: "npm install",
  });
});

test("generateDevcontainerFiles emits docker-compose.yml and service env when services are present", () => {
  const pythonPlan: RunPlan = {
    stack: "python",
    install: [{ cmd: "pip", args: ["install", "-r", "requirements.txt"], label: "pip install" }],
    run: { cmd: "uvicorn", args: ["app:app"], label: "uvicorn" },
    ports: [8000],
    reasons: ["requirements.txt"],
    confident: true,
  };
  const files = generateDevcontainerFiles(pythonPlan, ["postgres", "redis"], "api-app");
  assert.deepEqual(Object.keys(files).sort(), [
    ".devcontainer/devcontainer.json",
    ".devcontainer/docker-compose.yml",
  ]);
  const json = JSON.parse(files[".devcontainer/devcontainer.json"]);
  assert.equal(json.dockerComposeFile, "docker-compose.yml");
  assert.equal(json.service, "app");
  assert.deepEqual(json.forwardPorts, [8000]);
  assert.equal(json.postCreateCommand, "pip install -r requirements.txt");
  assert.deepEqual(json.containerEnv, {
    DATABASE_URL: "postgresql://postgres:postgres@postgres:5432/app",
    REDIS_URL: "redis://redis:6379",
  });

  const compose = files[".devcontainer/docker-compose.yml"];
  assert.ok(compose.includes("image: mcr.microsoft.com/devcontainers/python:3.12"));
  assert.ok(compose.includes("image: postgres:16-alpine"));
  assert.ok(compose.includes("image: redis:7-alpine"));
});

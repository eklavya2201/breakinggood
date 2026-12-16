import type { RunPlan, Stack } from "./detect-stack.js";
import { SERVICES, type ServiceId } from "./services.js";

const STACK_IMAGES: Record<Stack, string> = {
  node: "mcr.microsoft.com/devcontainers/javascript-node:22",
  python: "mcr.microsoft.com/devcontainers/python:3.12",
  go: "mcr.microsoft.com/devcontainers/go:1.23",
  rust: "mcr.microsoft.com/devcontainers/rust:1",
  ruby: "mcr.microsoft.com/devcontainers/ruby:3.3",
  php: "mcr.microsoft.com/devcontainers/php:8.3",
  java: "mcr.microsoft.com/devcontainers/java:21",
  dotnet: "mcr.microsoft.com/devcontainers/dotnet:8.0",
  docker: "mcr.microsoft.com/devcontainers/base:ubuntu",
  static: "mcr.microsoft.com/devcontainers/javascript-node:22",
  unknown: "mcr.microsoft.com/devcontainers/base:ubuntu",
};

const SERVICE_ENV_KEYS: Record<ServiceId, { key: string; url: (host: string, port: number) => string }> = {
  postgres: { key: "DATABASE_URL", url: (h, p) => `postgresql://postgres:postgres@${h}:${p}/app` },
  mysql: { key: "DATABASE_URL", url: (h, p) => `mysql://root:root@${h}:${p}/app` },
  mongo: { key: "MONGODB_URI", url: (h, p) => `mongodb://${h}:${p}/app` },
  redis: { key: "REDIS_URL", url: (h, p) => `redis://${h}:${p}` },
};

/**
 * Pure function mapping a detected RunPlan and backing services into
 * `.devcontainer/*` files (`devcontainer.json` and, when services are present,
 * `docker-compose.yml`).
 */
export function generateDevcontainerFiles(
  plan: RunPlan,
  services: readonly ServiceId[] = [],
  name = "app",
): Record<string, string> {
  const image = STACK_IMAGES[plan.stack] ?? STACK_IMAGES.unknown;
  const installCmd = plan.install
    .map((c) => [c.cmd, ...c.args].join(" ").trim())
    .filter(Boolean)
    .join(" && ");

  const config: Record<string, unknown> = { name };

  if (services.length > 0) {
    config.dockerComposeFile = "docker-compose.yml";
    config.service = "app";
    config.workspaceFolder = "/workspaces/${localWorkspaceFolderBasename}";
    const containerEnv: Record<string, string> = {};
    for (const id of services) {
      const spec = SERVICES[id];
      const envSpec = SERVICE_ENV_KEYS[id];
      containerEnv[envSpec.key] = envSpec.url(id, spec.port);
    }
    config.containerEnv = containerEnv;
  } else {
    config.image = image;
  }

  if (plan.ports.length > 0) {
    config.forwardPorts = [...plan.ports];
  }
  if (installCmd) {
    config.postCreateCommand = installCmd;
  }

  const files: Record<string, string> = {
    ".devcontainer/devcontainer.json": JSON.stringify(config, null, 2) + "\n",
  };

  if (services.length > 0) {
    const lines: string[] = [
      "services:",
      "  app:",
      `    image: ${image}`,
      "    volumes:",
      "      - ..:/workspaces/${localWorkspaceFolderBasename:-app}:cached",
      "    command: sleep infinity",
    ];
    for (const id of services) {
      const spec = SERVICES[id];
      lines.push(`  ${id}:`, `    image: ${spec.image}`, "    restart: unless-stopped");
      const envEntries = Object.entries(spec.env);
      if (envEntries.length > 0) {
        lines.push("    environment:");
        for (const [k, v] of envEntries) {
          lines.push(`      ${k}: "${v}"`);
        }
      }
      lines.push("    ports:", `      - "${spec.port}:${spec.port}"`);
    }
    files[".devcontainer/docker-compose.yml"] = lines.join("\n") + "\n";
  }

  return files;
}

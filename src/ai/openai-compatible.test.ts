
import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleProvider } from "./openai-compatible.js";

function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();

  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    { status },
  );
}

async function withFetch<T>(
  response: Response,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response;

  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function provider() {
  return new OpenAICompatibleProvider(
    "Test",
    "test-model",
    "https://example.com/v1",
    "test-key",
  );
}

test("reassembles SSE data lines split across stream chunks", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"hel',
    'lo"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
    "data: [DONE]\n\n",
  ]);

  const result = await withFetch(response, () =>
    provider().complete({ system: "system", prompt: "prompt" }),
  );

  assert.equal(result, "hello world");
});

test("ignores keep-alive comments, blank lines, and the DONE sentinel", async () => {
  const response = streamResponse([
    ": keep-alive\n\n",
    'data: {"choices":[{"delta":{"content":"first"}}]}\n',
    "\n",
    ": another keep-alive\n",
    "data: [DONE]\n\n",
  ]);

  const result = await withFetch(response, () =>
    provider().complete({ system: "system", prompt: "prompt" }),
  );

  assert.equal(result, "first");
});

test("calls onChunk once for each content delta", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"one"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"two"}}]}\n\n',
    "data: [DONE]\n\n",
  ]);

  const chunks: string[] = [];

  const result = await withFetch(response, () =>
    provider().complete({
      system: "system",
      prompt: "prompt",
      onChunk: (chunk) => chunks.push(chunk),
    }),
  );

  assert.equal(result, "onetwo");
  assert.deepEqual(chunks, ["one", "two"]);
});

test("throws the output-limit error when the stream finishes with length", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
    "data: [DONE]\n\n",
  ]);

  await assert.rejects(
    withFetch(response, () =>
      provider().complete({ system: "system", prompt: "prompt" }),
    ),
    /hit its output limit/,
  );
});

test("returns the text when the stream finishes with stop", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"done"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n",
  ]);

  const result = await withFetch(response, () =>
    provider().complete({ system: "system", prompt: "prompt" }),
  );

  assert.equal(result, "done");
});

async function capturedBody(
  p: OpenAICompatibleProvider,
): Promise<Record<string, unknown>> {
  const originalFetch = globalThis.fetch;
  let body: Record<string, unknown> = {};

  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return streamResponse(["data: [DONE]\n\n"]);
  };

  try {
    await p.complete({
      system: "system",
      prompt: "prompt",
      maxTokens: 1234,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  return body;
}

test("sends max_tokens by default", async () => {
  const body = await capturedBody(provider());

  assert.equal(body.max_tokens, 1234);
  assert.equal("max_completion_tokens" in body, false);
});

test("sends max_completion_tokens when configured for OpenAI reasoning models", async () => {
  const body = await capturedBody(
    new OpenAICompatibleProvider(
      "openai",
      "gpt-5",
      "https://example.com/v1",
      "test-key",
      true,
      "max_completion_tokens",
    ),
  );

  assert.equal(body.max_completion_tokens, 1234);
  assert.equal("max_tokens" in body, false);
});

test("includes the HTTP status in non-success response errors", async () => {
  const response = new Response("service unavailable", {
    status: 503,
  });

  await assert.rejects(
    withFetch(response, () =>
      provider().complete({ system: "system", prompt: "prompt" }),
    ),
    /Test API error 503/,
  );
});

import { formatUsageLine, type TokenUsage } from "./provider.js";

test("sends stream_options.include_usage and parses final usage chunk", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":41200,"completion_tokens":18900,"prompt_tokens_details":{"cached_tokens":30100}}}\n\n',
    "data: [DONE]\n\n",
  ]);

  let sentBody: Record<string, unknown> | undefined;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sentBody = JSON.parse(String(init?.body ?? "{}"));
    return response;
  };

  let reported: TokenUsage | undefined;
  try {
    const result = await provider().complete({
      system: "system",
      prompt: "prompt",
      onUsage: (u) => {
        reported = u;
      },
    });
    assert.equal(result, "ok");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(sentBody?.stream_options, { include_usage: true });
  assert.deepEqual(reported, { inputTokens: 41200, outputTokens: 18900, cacheReadTokens: 30100 });
});

test("omits onUsage when stream has no usage (e.g. Ollama/Groq)", async () => {
  const response = streamResponse([
    'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n",
  ]);
  let called = false;
  await withFetch(response, () =>
    provider().complete({
      system: "system",
      prompt: "prompt",
      onUsage: () => {
        called = true;
      },
    }),
  );
  assert.equal(called, false);
});

test("formatUsageLine formats known model cost and omits cost for unknown models", () => {
  const known = formatUsageLine("claude-opus-5-5", { inputTokens: 41200, outputTokens: 18900, cacheReadTokens: 30100 });
  assert.match(known ?? "", /^tokens: 41\.2k in \/ 18\.9k out \(cache read 30\.1k\) · ~\$\d+\.\d{2}$/);

  const unknown = formatUsageLine("custom-local-model", { inputTokens: 1200, outputTokens: 400 });
  assert.equal(unknown, "tokens: 1.2k in / 400 out");

  assert.equal(formatUsageLine("gpt-5", { inputTokens: 0, outputTokens: 0 }), null);
});

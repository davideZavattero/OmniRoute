/** Contract, privacy and fail-closed tests for the local global-nadir router. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  getStrategy,
  listStrategies,
  type RoutingContext,
} from "../../open-sse/services/autoCombo/routerStrategy.ts";
import {
  GLOBAL_NADIR_MAX_PROMPT_CHARS,
  GlobalNadirStrategyImpl,
  normalizeControlPlaneBaseUrl,
  resolveGlobalNadirRoutingConfig,
  scenarioForGlobalNadir,
} from "../../open-sse/services/autoCombo/globalNadirStrategy.ts";
import type { NadirTransport } from "../../open-sse/services/autoCombo/nadirStrategy.ts";
import type { ProviderCandidate } from "../../open-sse/services/autoCombo/scoring.ts";

function cand(
  value: Partial<ProviderCandidate> & { provider: string; model: string }
): ProviderCandidate {
  return {
    quotaRemaining: 100,
    quotaTotal: 100,
    circuitBreakerState: "CLOSED",
    costPer1MTokens: 1,
    p95LatencyMs: 100,
    latencyStdDev: 10,
    errorRate: 0,
    ...value,
  } as ProviderCandidate;
}

const pool = [
  cand({ provider: "provider-a", model: "shared-model", costPer1MTokens: 1 }),
  cand({ provider: "provider-b", model: "shared-model", costPer1MTokens: 20 }),
  cand({ provider: "provider-b", model: "local-model", costPer1MTokens: 0 }),
];

const messages = [
  { role: "system", content: "PRIVATE SYSTEM TEXT" },
  { role: "user", content: "first user turn" },
  { role: "assistant", content: "assistant history" },
  { role: "user", content: "last user turn" },
];
const ctx: RoutingContext = {
  taskType: "coding",
  messages,
  requestHasTools: true,
  requestHasVision: true,
  estimatedInputTokens: 4321,
  sessionId: "opaque-session-id",
  globalNadir: { localOnly: false, maxCandidates: 42, timeoutMs: 750 },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function decision(overrides: Record<string, unknown> = {}) {
  return {
    shadow_mode: true,
    executed: false,
    selected_model: "shared-model",
    fallback_candidates: ["local-model"],
    menu: ["shared-model", "local-model"],
    candidates: [
      { provider: "provider-b", model_id: "shared-model", is_local: false },
      { provider: "provider-b", model_id: "local-model", is_local: true },
    ],
    nadir: { confidence: 0.87 },
    reason: "not used for routing or logs",
    excluded: { unavailable: 2 },
    excluded_examples: { unavailable: ["provider-c/private-model"] },
    ...overrides,
  };
}

type TransportInit = Parameters<NadirTransport>[1];

function recordingTransport(
  respond: (url: string, init: TransportInit) => Promise<Response> | Response
) {
  const calls: Array<{ url: string; init: TransportInit }> = [];
  const transport: NadirTransport = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init);
  };
  return { calls, transport };
}

function strategy(transport: NadirTransport, env: NodeJS.ProcessEnv = {}, now?: () => number) {
  return new GlobalNadirStrategyImpl({
    fallback: getStrategy("rules"),
    transport,
    now,
    env: {
      GLOBAL_NADIR_ENABLED: "true",
      GLOBAL_NADIR_SHADOW: "true",
      CONTROL_PLANE_URL: "http://control-plane:8890/",
      CONTROL_PLANE_API_KEY: "test-control-plane-secret",
      ...env,
    },
  });
}

test("disabled by default: no HTTP and the original rules decision", async () => {
  const { calls, transport } = recordingTransport(() => json(decision()));
  const router = new GlobalNadirStrategyImpl({
    fallback: getStrategy("rules"),
    transport,
    env: {},
  });
  const result = await router.selectAsync(pool, ctx);
  assert.equal(calls.length, 0);
  assert.equal(result.strategy, "rules");
  assert.match(result.reason, /disabled by GLOBAL_NADIR_ENABLED/);
});

test("shadow: bounded control-plane contract, no use_nadir and no hosted Nadir", async () => {
  const { calls, transport } = recordingTransport(() => json(decision()));
  const result = await strategy(transport).selectAsync(pool, ctx);
  assert.equal(result.strategy, "rules");
  assert.match(result.reason, /shadow mode; decision not executed/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://control-plane:8890/api/v1/decision");
  assert.equal(calls[0].url.includes("/v1/bucket"), false);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["X-Control-Plane-Key"], "test-control-plane-secret");
  assert.equal(calls[0].init.timeoutMs, 750);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.scenario, "coding");
  assert.equal(body.prompt, "last user turn");
  assert.equal(body.context_tokens, 4321);
  assert.equal(body.requires_tools, true);
  assert.equal(body.requires_vision, true);
  assert.equal(body.local_only, false);
  assert.equal(body.max_candidates, 42);
  assert.equal(body.rotation_seed.length, 32);
  assert.notEqual(body.rotation_seed, ctx.sessionId);
  assert.equal("use_nadir" in body, false);
  assert.equal("menu" in body, false);
  assert.equal(JSON.stringify(body).includes("PRIVATE SYSTEM TEXT"), false);
  assert.equal(JSON.stringify(body).includes("first user turn"), false);
});

test("live: duplicate model ids are resolved by provider and confidence is bounded", async () => {
  const { transport } = recordingTransport(() => json(decision({ nadir: { confidence: 1.7 } })));
  const result = await strategy(transport, { GLOBAL_NADIR_SHADOW: "false" }).selectAsync(pool, ctx);
  assert.equal(result.strategy, "global-nadir");
  assert.equal(result.provider, "provider-b");
  assert.equal(result.model, "shared-model");
  assert.equal(result.candidatesConsidered, 2);
  assert.equal(result.finalScore, 1);
});

test("local_only: body is explicit and cloud candidates never enter the authorized pool", async () => {
  const { calls, transport } = recordingTransport(() =>
    json(
      decision({
        candidates: [
          { provider: "provider-a", model_id: "shared-model", is_local: false },
          { provider: "provider-b", model_id: "local-model", is_local: true },
        ],
        selected_model: "local-model",
        fallback_candidates: ["shared-model"],
      })
    )
  );
  const localCtx = { ...ctx, globalNadir: { localOnly: true } };
  const router = strategy(transport, { GLOBAL_NADIR_SHADOW: "false" });
  const plan = await router.planAsync(pool, localCtx);
  assert.equal(plan.ok, true);
  assert.deepEqual(
    plan.authorizedRoutes.map((route) => `${route.provider}/${route.model}`),
    ["provider-b/local-model"]
  );
  const result = await router.selectAsync(pool, { ...localCtx, globalNadirPlan: plan });
  assert.equal(result.model, "local-model");
  assert.equal(JSON.parse(calls[0].init.body).local_only, true);
  assert.equal(calls[0].url.includes("getnadir"), false);
  assert.equal(calls[0].url.includes("/v1/bucket"), false);
});

test("a 1,000-route catalog is never serialized into the request or a combo", async () => {
  const routes = Array.from({ length: 1000 }, (_, index) =>
    cand({ provider: `provider-${index % 17}`, model: `model-${index}` })
  );
  const { calls, transport } = recordingTransport(() =>
    json(
      decision({
        selected_model: "model-999",
        fallback_candidates: [],
        menu: ["model-999"],
        candidates: [{ provider: "provider-13", model_id: "model-999", is_local: true }],
      })
    )
  );
  const plan = await strategy(transport).planAsync(routes, ctx);
  assert.equal(plan.ok, true);
  assert.equal(plan.authorizedRoutes.length, 1);
  assert.equal(plan.authorizedRoutes[0].provider, "provider-13");
  assert.equal(calls[0].init.body.length < 1000, true);
  assert.equal("menu" in JSON.parse(calls[0].init.body), false);
});

test("selected model outside the menu, arbitrary providers and executed=true are rejected", async (t) => {
  t.mock.method(console, "warn", () => {});
  const invalid = [
    decision({ selected_model: "not-in-menu" }),
    decision({ executed: true }),
    decision({ shadow_mode: false }),
    decision({ fallback_candidates: ["not-in-menu"] }),
    decision({ candidates: [{ provider: "provider-z", model_id: "shared-model" }] }),
    null,
    { shadow_mode: true, executed: false },
  ];
  for (const response of invalid) {
    const { transport } = recordingTransport(() => json(response));
    const plan = await strategy(transport).planAsync(pool, ctx);
    assert.equal(plan.ok, false);
  }
});

test("selected route disappeared: only another returned candidate is used", async () => {
  const { transport } = recordingTransport(() =>
    json(
      decision({
        candidates: [
          { provider: "provider-offline", model_id: "shared-model", is_local: false },
          { provider: "provider-b", model_id: "local-model", is_local: true },
        ],
      })
    )
  );
  const router = strategy(transport, { GLOBAL_NADIR_SHADOW: "false" });
  const plan = await router.planAsync(pool, ctx);
  assert.equal(plan.ok, true);
  assert.equal(plan.selectedRoutes.length, 0);
  const result = await router.selectAsync(pool, { ...ctx, globalNadirPlan: plan });
  assert.equal(result.strategy, "rules");
  assert.equal(result.model, "local-model");
  assert.match(result.reason, /selected model unavailable/);
});

test("401, 409, 500, timeout and malformed JSON fail without leaking content", async (t) => {
  const warnings: string[] = [];
  const reasons: string[] = [];
  t.mock.method(console, "warn", (message: unknown) => warnings.push(String(message)));
  const cases: Array<NadirTransport> = [
    async () => json({ detail: "unauthorized" }, 401),
    async () => json({ detail: "no eligible route" }, 409),
    async () => json({ detail: "down" }, 500),
    async () => {
      throw new Error("simulated timeout");
    },
    async () => {
      throw new Error("last user turn test-control-plane-secret");
    },
    async () => new Response("not-json", { status: 200 }),
  ];
  for (const transport of cases) {
    const plan = await strategy(transport).planAsync(pool, ctx);
    assert.equal(plan.ok, false);
    assert.equal(plan.decision, undefined);
    reasons.push(plan.reason);
  }
  const logs = [...warnings, ...reasons].join("\n");
  assert.equal(logs.includes("last user turn"), false);
  assert.equal(logs.includes("test-control-plane-secret"), false);
  assert.equal(logs.includes("PRIVATE SYSTEM TEXT"), false);
});

test("live transport failure is fail-closed; shadow transport failure uses rules", async (t) => {
  t.mock.method(console, "warn", () => {});
  const transport: NadirTransport = async () => json({ detail: "down" }, 503);
  await assert.rejects(
    strategy(transport, { GLOBAL_NADIR_SHADOW: "false" }).selectAsync(pool, ctx),
    /call failed: HTTP 503/
  );
  const shadow = await strategy(transport).selectAsync(pool, ctx);
  assert.equal(shadow.strategy, "rules");
});

test("failure cooldown avoids repeated network calls", async (t) => {
  t.mock.method(console, "warn", () => {});
  let now = 1000;
  const { calls, transport } = recordingTransport(() => json({}, 503));
  const router = strategy(transport, {}, () => now);
  await router.planAsync(pool, ctx);
  const cooled = await router.planAsync(pool, ctx);
  assert.equal(calls.length, 1);
  assert.match(cooled.reason, /cooling down/);
  now += 30_001;
  await router.planAsync(pool, ctx);
  assert.equal(calls.length, 2);
});

test("prompt is capped and logs never contain it or the API key", async (t) => {
  const secretPrompt = `PRIVATE-PROMPT-${"x".repeat(GLOBAL_NADIR_MAX_PROMPT_CHARS + 100)}`;
  const infos: string[] = [];
  t.mock.method(console, "info", (message: unknown) => infos.push(String(message)));
  const { calls, transport } = recordingTransport(() => json(decision()));
  await strategy(transport).selectAsync(pool, {
    ...ctx,
    messages: [{ role: "user", content: secretPrompt }],
  });
  assert.equal(JSON.parse(calls[0].init.body).prompt.length, GLOBAL_NADIR_MAX_PROMPT_CHARS);
  const logs = infos.join("\n");
  assert.equal(logs.includes("PRIVATE-PROMPT"), false);
  assert.equal(logs.includes("test-control-plane-secret"), false);
});

test("sync selection and missing API key never perform I/O", async () => {
  const { calls, transport } = recordingTransport(() => json(decision()));
  const router = strategy(transport, { CONTROL_PLANE_API_KEY: undefined });
  const sync = router.select(pool, ctx);
  assert.equal(sync.strategy, "rules");
  const missing = await router.planAsync(pool, ctx);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /CONTROL_PLANE_API_KEY/);
  assert.equal(calls.length, 0);
});

test("configuration helpers are restrictive and the strategy is registered", () => {
  assert.deepEqual(resolveGlobalNadirRoutingConfig({ localOnly: true, maxCandidates: 500 }), {
    localOnly: true,
    maxCandidates: 100,
    timeoutMs: undefined,
  });
  assert.equal(
    normalizeControlPlaneBaseUrl("http://control-plane:8890/"),
    "http://control-plane:8890"
  );
  assert.equal(normalizeControlPlaneBaseUrl("ftp://control-plane"), undefined);
  assert.equal(normalizeControlPlaneBaseUrl("http://user:secret@control-plane"), undefined);
  assert.equal(scenarioForGlobalNadir("analysis"), "sensor-analysis");
  assert.equal(scenarioForGlobalNadir("default"), "general");
  assert.ok(listStrategies().some((entry) => entry.name === "global-nadir"));
  assert.equal(typeof getStrategy("global-nadir").selectAsync, "function");
});

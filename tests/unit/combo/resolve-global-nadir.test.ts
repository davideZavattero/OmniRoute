/** Integration of global-nadir with auto target resolution; all I/O is stubbed. */
import test from "node:test";
import assert from "node:assert/strict";
import { resolveAutoStrategyOrder } from "../../../open-sse/services/combo/resolveAutoStrategy.ts";
import {
  getStrategy,
  registerStrategy,
} from "../../../open-sse/services/autoCombo/routerStrategy.ts";
import { GlobalNadirStrategyImpl } from "../../../open-sse/services/autoCombo/globalNadirStrategy.ts";
import type { NadirTransport } from "../../../open-sse/services/autoCombo/nadirStrategy.ts";
import type { ProviderCandidate } from "../../../open-sse/services/autoCombo/scoring.ts";
import type { ResolvedComboTarget } from "../../../open-sse/services/combo/types.ts";
import type { ResilienceSettings } from "../../../src/lib/resilience/settings.ts";

function target(provider: string, model: string): ResolvedComboTarget {
  const modelStr = `${provider}/${model}`;
  return {
    kind: "model",
    stepId: modelStr,
    executionKey: modelStr,
    provider,
    providerId: provider,
    modelStr,
    weight: 1,
    connectionId: null,
    label: null,
  };
}

const targets = [
  target("provider-a", "shared-model"),
  target("provider-a", "cloud-only"),
  target("provider-b", "shared-model"),
  target("provider-b", "local-model"),
];

function candidate(value: ResolvedComboTarget): ProviderCandidate {
  const [provider, model] = value.modelStr.split(/\/(.*)/);
  return {
    provider,
    model,
    quotaRemaining: 100,
    quotaTotal: 100,
    circuitBreakerState: "CLOSED",
    costPer1MTokens: model === "local-model" ? 0 : 1,
    p95LatencyMs: 100,
    latencyStdDev: 10,
    errorRate: 0,
    connectionId: value.connectionId,
  } as ProviderCandidate;
}

function response() {
  return new Response(
    JSON.stringify({
      shadow_mode: true,
      executed: false,
      selected_model: "shared-model",
      fallback_candidates: ["local-model"],
      menu: ["shared-model", "local-model"],
      candidates: [
        { provider: "provider-b", model_id: "shared-model", is_local: false },
        { provider: "provider-b", model_id: "local-model", is_local: true },
      ],
      nadir: null,
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

async function resolveWith(
  transport: NadirTransport,
  shadow: boolean,
  built: ResolvedComboTarget[][]
) {
  const original = getStrategy("global-nadir");
  const router = new GlobalNadirStrategyImpl({
    fallback: getStrategy("rules"),
    transport,
    env: {
      GLOBAL_NADIR_ENABLED: "true",
      GLOBAL_NADIR_SHADOW: shadow ? "true" : "false",
      CONTROL_PLANE_URL: "http://control-plane:8890",
      CONTROL_PLANE_API_KEY: "test-only-key",
    },
  });
  registerStrategy("global-nadir", router);
  try {
    return await resolveAutoStrategyOrder({
      orderedTargets: targets,
      body: { messages: [{ role: "user", content: "synthetic routing request" }] },
      combo: {
        id: "global-nadir-test",
        name: "global-nadir-test",
        strategy: "auto",
        models: [],
        autoConfig: {
          routerStrategy: "global-nadir",
          candidatePool: ["provider-a", "provider-b"],
        },
      },
      settings: null,
      config: {},
      relayOptions: { sessionId: "opaque-test-session" },
      resilienceSettings: { quotaPreflight: { enabled: false } } as ResilienceSettings,
      log: { info() {}, warn() {}, error() {}, debug() {} },
      buildAutoCandidates: async (input) => {
        built.push([...input]);
        return input.map(candidate);
      },
      apiKeyAllowedConnections: null,
    });
  } finally {
    registerStrategy("global-nadir", original);
  }
}

test("live auto resolution confines primary and every fallback to the shortlist", async (t) => {
  t.mock.method(console, "warn", () => {});
  const built: ResolvedComboTarget[][] = [];
  const result = await resolveWith(async () => response(), false, built);
  assert.equal("earlyResponse" in result, false);
  if ("earlyResponse" in result) return;
  assert.deepEqual(
    built.map((input) => input.map((entry) => entry.modelStr)),
    [["provider-b/shared-model", "provider-b/local-model"]]
  );
  assert.equal(result.orderedTargets.length > 0, true);
  assert.equal(
    result.orderedTargets.every((entry) => entry.provider === "provider-b"),
    true
  );
  assert.equal(result.orderedTargets[0].modelStr, "provider-b/shared-model");
  assert.equal(result.autoUsedExplicitRouter, true);
});

test("shadow auto resolution preserves the original candidate pool", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "info", () => {});
  const built: ResolvedComboTarget[][] = [];
  const result = await resolveWith(async () => response(), true, built);
  assert.equal("earlyResponse" in result, false);
  if ("earlyResponse" in result) return;
  assert.equal(built[0].length, targets.length);
  assert.equal(result.orderedTargets.length, targets.length);
  assert.equal(
    result.orderedTargets.some((entry) => entry.provider === "provider-a"),
    true
  );
});

test("live decision failure stops before candidate construction or global fallback", async (t) => {
  t.mock.method(console, "warn", () => {});
  const built: ResolvedComboTarget[][] = [];
  const result = await resolveWith(async () => new Response("{}", { status: 503 }), false, built);
  assert.equal("earlyResponse" in result, true);
  if (!("earlyResponse" in result)) return;
  assert.equal(result.earlyResponse.status, 503);
  assert.equal(built.length, 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  filterAutoMetaRouterCandidates,
  isAutoMetaRouterCandidate,
} from "../../../open-sse/services/autoCombo/autoPoolEligibility.ts";
import { createVirtualAutoComboFromPrepared } from "../../../open-sse/services/autoCombo/virtualFactory.ts";

test("auto pools reject upstream meta-routers without rejecting their providers", () => {
  assert.equal(isAutoMetaRouterCandidate("openrouter", "auto"), true);
  assert.equal(isAutoMetaRouterCandidate("openrouter", "openrouter/auto"), true);
  assert.equal(isAutoMetaRouterCandidate("kilo-gateway", "openrouter/free"), true);
  assert.equal(isAutoMetaRouterCandidate("kilo-gateway", "kilo-auto/free"), true);

  assert.equal(isAutoMetaRouterCandidate("openrouter", "anthropic/claude-sonnet-4"), false);
  assert.equal(isAutoMetaRouterCandidate("openrouter", "openai/gpt-5.2"), false);
  assert.equal(isAutoMetaRouterCandidate("google", "gemini-3-pro-preview"), false);
  assert.equal(isAutoMetaRouterCandidate("example", "auto"), false);
});

test("meta-router filtering preserves every direct provider/model candidate", () => {
  const candidates = [
    { provider: "openrouter", model: "openrouter/auto" },
    { provider: "openrouter", model: "anthropic/claude-sonnet-4" },
    { provider: "google", model: "gemini-3-pro-preview" },
    { provider: "anthropic", model: "claude-sonnet-4-5" },
    { provider: "local", model: "qwen3-coder" },
    { provider: "kilo-gateway", model: "openrouter/free" },
  ];
  const filtered = filterAutoMetaRouterCandidates(candidates, (candidate) => candidate);

  assert.deepEqual(
    filtered.map((candidate) => `${candidate.provider}/${candidate.model}`),
    [
      "openrouter/anthropic/claude-sonnet-4",
      "google/gemini-3-pro-preview",
      "anthropic/claude-sonnet-4-5",
      "local/qwen3-coder",
    ]
  );
  assert.deepEqual(new Set(filtered.map((candidate) => candidate.provider)), new Set([
    "openrouter",
    "google",
    "anthropic",
    "local",
  ]));
});

test("default virtual auto uses deterministic scoring over the full provider pool", async () => {
  const prepared = {
    regularCandidates: [
      {
        provider: "openrouter",
        connectionId: null,
        model: "openai/gpt-5.2",
        modelStr: "openrouter/openai/gpt-5.2",
        costPer1MTokens: 1,
      },
      {
        provider: "google",
        connectionId: null,
        model: "gemini-3-pro-preview",
        modelStr: "google/gemini-3-pro-preview",
        costPer1MTokens: 1,
      },
      {
        provider: "local",
        connectionId: null,
        model: "qwen3-coder",
        modelStr: "local/qwen3-coder",
        costPer1MTokens: 0,
      },
    ],
    familyCandidates: [],
  };

  const combo = await createVirtualAutoComboFromPrepared(prepared, undefined);
  assert.equal(combo.routerStrategy, "score");
  assert.equal(combo.explorationRate, 0);
  assert.deepEqual(combo.candidatePool, ["openrouter", "google", "local"]);
  assert.equal(combo.models.length, 3);
  assert.equal(combo.autoConfig.routerStrategy, "score");
  assert.equal(combo.autoConfig.explorationRate, 0);
});

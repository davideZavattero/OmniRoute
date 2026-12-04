import test from "node:test";
import assert from "node:assert/strict";
import {
  createComboSchema,
  updateComboSchema,
} from "../../../src/shared/validation/schemas/combo.ts";

const globalNadirConfig = {
  routerStrategy: "global-nadir",
  globalNadir: { localOnly: false, maxCandidates: 60, timeoutMs: 2000 },
};

test("create accepts an empty model list only for the global-nadir auto router", () => {
  const result = createComboSchema.safeParse({
    name: "auto-intelligente",
    models: [],
    strategy: "auto",
    config: globalNadirConfig,
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.data.models, []);
    assert.equal(result.data.config?.routerStrategy, "global-nadir");
    assert.deepEqual(result.data.config?.globalNadir, globalNadirConfig.globalNadir);
  }
});

test("create still rejects an empty model list for the rules auto router", () => {
  const result = createComboSchema.safeParse({
    name: "auto-rules",
    models: [],
    strategy: "auto",
    config: { routerStrategy: "rules" },
  });
  assert.equal(result.success, false);
});

test("create still rejects an empty model list for a priority combo", () => {
  const result = createComboSchema.safeParse({ name: "empty-priority", models: [] });
  assert.equal(result.success, false);
});

test("update accepts an empty global-nadir pool when strategy and router are explicit", () => {
  const result = updateComboSchema.safeParse({
    models: [],
    strategy: "auto",
    config: globalNadirConfig,
  });
  assert.equal(result.success, true);
});

test("update still rejects removing every model from a non-global combo", () => {
  const result = updateComboSchema.safeParse({
    models: [],
    strategy: "auto",
    config: { routerStrategy: "rules" },
  });
  assert.equal(result.success, false);
});

test("ordinary combo model validation remains unchanged", () => {
  const result = createComboSchema.safeParse({
    name: "ordinary-auto",
    models: [{ kind: "model", providerId: "provider-a", model: "model-a" }],
    strategy: "auto",
    config: { routerStrategy: "rules" },
  });
  assert.equal(result.success, true);
});

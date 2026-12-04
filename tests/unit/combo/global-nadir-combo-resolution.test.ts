import test from "node:test";
import assert from "node:assert/strict";
import {
  hasResolvableComboTargets,
  isDynamicGlobalNadirCombo,
} from "../../../src/lib/combos/globalNadir.ts";

test("accepts an empty auto combo with config.routerStrategy global-nadir", () => {
  const combo = {
    models: [],
    strategy: "auto",
    config: { routerStrategy: "global-nadir" },
  };
  assert.equal(isDynamicGlobalNadirCombo(combo), true);
  assert.equal(hasResolvableComboTargets(combo), true);
});

test("accepts the persisted autoConfig representation", () => {
  const combo = {
    models: [],
    strategy: "auto",
    autoConfig: { routerStrategy: "global-nadir" },
  };
  assert.equal(hasResolvableComboTargets(combo), true);
});

test("keeps ordinary combos with static models resolvable", () => {
  const combo = {
    models: ["openai/gpt-test"],
    strategy: "priority",
    config: { routerStrategy: "rules" },
  };
  assert.equal(isDynamicGlobalNadirCombo(combo), false);
  assert.equal(hasResolvableComboTargets(combo), true);
});

test("does not treat a global-nadir combo with static models as dynamic", () => {
  const combo = {
    models: ["openai/gpt-test"],
    strategy: "auto",
    config: { routerStrategy: "global-nadir" },
  };
  assert.equal(isDynamicGlobalNadirCombo(combo), false);
  assert.equal(hasResolvableComboTargets(combo), true);
});

test("rejects an empty auto combo using rules", () => {
  const combo = {
    models: [],
    strategy: "auto",
    config: { routerStrategy: "rules" },
  };
  assert.equal(hasResolvableComboTargets(combo), false);
});

test("rejects an empty non-auto combo even with a global-nadir config", () => {
  const combo = {
    models: [],
    strategy: "priority",
    config: { routerStrategy: "global-nadir" },
  };
  assert.equal(hasResolvableComboTargets(combo), false);
});

test("rejects null and missing-model combo shapes", () => {
  assert.equal(hasResolvableComboTargets(null), false);
  assert.equal(
    hasResolvableComboTargets({
      strategy: "auto",
      config: { routerStrategy: "global-nadir" },
    }),
    false
  );
});

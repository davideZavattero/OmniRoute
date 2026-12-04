import test from "node:test";
import assert from "node:assert/strict";
import { arceeAiProvider } from "../../../open-sse/config/providers/registry/arcee-ai/index.ts";

test("Arcee AI exposes its documented authenticated model catalog", () => {
  assert.equal(arceeAiProvider.baseUrl, "https://api.arcee.ai/api/v1/chat/completions");
  assert.equal(arceeAiProvider.modelsUrl, "https://api.arcee.ai/api/v1/models");
  assert.equal(arceeAiProvider.passthroughModels, true);
});

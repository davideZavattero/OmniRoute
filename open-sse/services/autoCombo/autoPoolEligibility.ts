/**
 * Models that delegate routing to another upstream router instead of identifying
 * a concrete model. Keeping them in OmniRoute's auto pool would hide the actual
 * model/provider and make OmniRoute's quota, tier and task-fit scoring ineffective.
 *
 * This is a model-level filter: it must never exclude the whole provider or its
 * direct models. Direct requests to these upstream products remain supported;
 * they are only unsuitable as candidates inside an OmniRoute auto pool.
 */
const UPSTREAM_META_ROUTER_MODEL_IDS = new Set([
  "openrouter/auto",
  "openrouter/free",
  "kilo-auto/free",
]);

export function isAutoMetaRouterCandidate(provider: string, model: string): boolean {
  const providerId = provider.trim().toLowerCase();
  const modelId = model.trim().toLowerCase();
  return (
    UPSTREAM_META_ROUTER_MODEL_IDS.has(modelId) ||
    (providerId === "openrouter" && modelId === "auto")
  );
}

export function filterAutoMetaRouterCandidates<T>(
  candidates: readonly T[],
  route: (candidate: T) => { provider: string; model: string }
): T[] {
  return candidates.filter((candidate) => {
    const { provider, model } = route(candidate);
    return !isAutoMetaRouterCandidate(provider, model);
  });
}

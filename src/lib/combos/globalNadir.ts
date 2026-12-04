export type GlobalNadirComboResolution = {
  models?: unknown;
  strategy?: unknown;
  config?: { routerStrategy?: unknown } | null;
  autoConfig?: { routerStrategy?: unknown } | null;
};

/** Only an explicit global-nadir auto combo may route without static model entries. */
export function isDynamicGlobalNadirCombo(
  combo: GlobalNadirComboResolution | null | undefined
): boolean {
  if (!combo || combo.strategy !== "auto") return false;
  if (!Array.isArray(combo.models) || combo.models.length !== 0) return false;
  return (
    combo.config?.routerStrategy === "global-nadir" ||
    combo.autoConfig?.routerStrategy === "global-nadir"
  );
}

/** Shared catalog/chat gate; every other empty combo remains unresolved. */
export function hasResolvableComboTargets(
  combo: GlobalNadirComboResolution | null | undefined
): boolean {
  return (
    (Array.isArray(combo?.models) && combo.models.length > 0) || isDynamicGlobalNadirCombo(combo)
  );
}

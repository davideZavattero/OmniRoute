/**
 * globalNadirStrategy.ts — decision-only routing through the local control plane.
 *
 * The control plane evaluates its dynamic global catalog and returns a bounded
 * shortlist. OmniRoute still owns credentials, connection selection, execution,
 * cooldowns and quota. No model list is persisted in a combo and no inference is
 * performed here. The hosted Nadir `/v1/bucket` endpoint is never called.
 *
 * Disabled (the default) and shadow modes always preserve the fallback router.
 * Live mode is restricted to the returned shortlist; callers must reject a
 * failed plan rather than falling back to the unrestricted global catalog.
 */
import { createHash } from "node:crypto";
import type { ProviderCandidate } from "./scoring.ts";
import type { RouterStrategy, RoutingContext, RoutingDecision } from "./routerStrategy.ts";
import {
  extractLastUserText,
  type NadirTransport,
  type NadirTransportInit,
} from "./nadirStrategy.ts";

export const GLOBAL_NADIR_DEFAULT_BASE_URL = "http://control-plane:8890";
export const GLOBAL_NADIR_DEFAULT_TIMEOUT_MS = 2000;
export const GLOBAL_NADIR_MAX_TIMEOUT_MS = 30_000;
export const GLOBAL_NADIR_FAILURE_COOLDOWN_MS = 30_000;
export const GLOBAL_NADIR_MAX_PROMPT_CHARS = 16_000;
export const GLOBAL_NADIR_DEFAULT_MAX_CANDIDATES = 60;
export const GLOBAL_NADIR_MAX_CANDIDATES = 100;

export interface GlobalNadirRoutingConfig {
  localOnly?: boolean;
  maxCandidates?: number;
  timeoutMs?: number;
}

export interface GlobalNadirRoute {
  provider: string;
  model: string;
  connectionId?: string | null;
  circuitBreakerState?: "CLOSED" | "HALF_OPEN" | "OPEN";
}

interface ControlPlaneCandidate {
  provider: string;
  model_id: string;
  is_local?: unknown;
}

export interface GlobalNadirDecision {
  selected_model: string;
  fallback_candidates: string[];
  menu: string[];
  candidates: ControlPlaneCandidate[];
  shadow_mode: boolean;
  executed: boolean;
  nadir?: { confidence?: unknown } | null;
}

export interface GlobalNadirPlan {
  enabled: boolean;
  shadow: boolean;
  ok: boolean;
  reason: string;
  decision?: GlobalNadirDecision;
  authorizedRoutes: GlobalNadirRoute[];
  selectedRoutes: GlobalNadirRoute[];
}

export interface GlobalNadirStrategyOptions {
  fallback: RouterStrategy;
  transport?: NadirTransport;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (/^(1|true|yes|on)$/i.test(value.trim())) return true;
  if (/^(0|false|no|off)$/i.test(value.trim())) return false;
  return fallback;
}

function clampTimeout(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return GLOBAL_NADIR_DEFAULT_TIMEOUT_MS;
  }
  return Math.min(GLOBAL_NADIR_MAX_TIMEOUT_MS, value);
}

const SAFE_DECISION_ERRORS = new Set([
  "malformed response",
  "response is not a shadow, decision-only result",
  "response carries an invalid menu or selected_model",
  "selected model is outside the returned menu",
  "fallback_candidates are outside the returned menu",
  "response carries no candidates",
]);

/** Never propagate raw transport/parser text: it can echo a prompt or a credential. */
function safeDecisionError(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  if (/^HTTP [1-5]\d{2}$/.test(message) || SAFE_DECISION_ERRORS.has(message)) return message;
  if (/timeout|timed out|abort/i.test(message)) return "request timeout";
  return "transport or malformed response";
}

function routeKey(route: GlobalNadirRoute): string {
  return JSON.stringify([route.provider, route.model]);
}

function uniqueRoutes(routes: GlobalNadirRoute[]): GlobalNadirRoute[] {
  return [...new Map(routes.map((route) => [routeKey(route), route])).values()];
}

export function globalNadirRouteKey(provider: string, model: string): string {
  return routeKey({ provider, model });
}

export function resolveGlobalNadirRoutingConfig(
  raw: unknown
): GlobalNadirRoutingConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const maxCandidates = Number(record.maxCandidates);
  const timeoutMs = Number(record.timeoutMs);
  return {
    localOnly: record.localOnly === true,
    maxCandidates:
      Number.isFinite(maxCandidates) && maxCandidates > 0
        ? Math.min(GLOBAL_NADIR_MAX_CANDIDATES, Math.floor(maxCandidates))
        : undefined,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : undefined,
  };
}

export function normalizeControlPlaneBaseUrl(raw: string | undefined): string | undefined {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return undefined;
    }
    return value;
  } catch {
    return undefined;
  }
}

export function scenarioForGlobalNadir(
  taskType: string
): "general" | "coding" | "home-assistant" | "voice" | "sensor-analysis" | "admin" {
  switch (taskType) {
    case "coding":
      return "coding";
    case "analysis":
      return "sensor-analysis";
    case "home-assistant":
    case "voice":
    case "admin":
      return taskType;
    default:
      return "general";
  }
}

function parseDecision(raw: unknown): GlobalNadirDecision {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("malformed response");
  }
  const data = raw as Record<string, unknown>;
  if (data.executed !== false || data.shadow_mode !== true) {
    throw new Error("response is not a shadow, decision-only result");
  }
  const selected = readString(data.selected_model);
  const menu = Array.isArray(data.menu)
    ? [
        ...new Set(
          data.menu.filter((item): item is string => typeof item === "string" && item.length > 0)
        ),
      ]
    : [];
  if (!selected || menu.length === 0 || menu.length > GLOBAL_NADIR_MAX_CANDIDATES) {
    throw new Error("response carries an invalid menu or selected_model");
  }
  if (!menu.includes(selected)) throw new Error("selected model is outside the returned menu");
  if (
    !Array.isArray(data.fallback_candidates) ||
    data.fallback_candidates.some(
      (item) => typeof item !== "string" || !menu.includes(item) || item === selected
    )
  ) {
    throw new Error("fallback_candidates are outside the returned menu");
  }
  if (!Array.isArray(data.candidates)) throw new Error("response carries no candidates");
  const candidates: ControlPlaneCandidate[] = [];
  for (const item of data.candidates) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const provider = readString(candidate.provider);
    const model = readString(candidate.model_id);
    if (provider && model && menu.includes(model)) {
      candidates.push({ provider, model_id: model, is_local: candidate.is_local });
    }
  }
  return {
    selected_model: selected,
    fallback_candidates: data.fallback_candidates as string[],
    menu,
    candidates,
    shadow_mode: true,
    executed: false,
    nadir:
      data.nadir && typeof data.nadir === "object" && !Array.isArray(data.nadir)
        ? (data.nadir as { confidence?: unknown })
        : null,
  };
}

function matchingRoutes(
  routes: GlobalNadirRoute[],
  candidates: ControlPlaneCandidate[],
  localOnly: boolean
): GlobalNadirRoute[] {
  const allowed = new Set(
    candidates
      .filter((candidate) => !localOnly || candidate.is_local === true)
      .map((candidate) => routeKey({ provider: candidate.provider, model: candidate.model_id }))
  );
  return routes.filter((route) => allowed.has(routeKey(route)));
}

const defaultTransport: NadirTransport = async (url, init) => {
  const [{ safeOutboundFetch }, { getProviderOutboundGuard }] = await Promise.all([
    import("@/shared/network/safeOutboundFetch"),
    import("@/shared/network/outboundUrlGuardPolicy"),
  ]);
  return safeOutboundFetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    timeoutMs: init.timeoutMs,
    retry: false,
    guard: getProviderOutboundGuard(),
  });
};

export class GlobalNadirStrategyImpl implements RouterStrategy {
  readonly name = "global-nadir";
  readonly description =
    "Observes a decision from the local control plane; live selection is confined to its dynamic shortlist";

  private readonly fallback: RouterStrategy;
  private readonly transport: NadirTransport;
  private readonly now: () => number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly cooldownUntil = new Map<string, number>();

  constructor(options: GlobalNadirStrategyOptions) {
    this.fallback = options.fallback;
    this.transport = options.transport ?? defaultTransport;
    this.now = options.now ?? Date.now;
    this.env = options.env ?? process.env;
  }

  select(pool: ProviderCandidate[], context: RoutingContext): RoutingDecision {
    return this.fallbackDecision(pool, context, "sync caller, decision needs I/O");
  }

  async planAsync(routes: GlobalNadirRoute[], context: RoutingContext): Promise<GlobalNadirPlan> {
    const enabled = readFlag(this.env.GLOBAL_NADIR_ENABLED, false);
    const shadow = readFlag(this.env.GLOBAL_NADIR_SHADOW, true);
    const emptyPlan = (reason: string): GlobalNadirPlan => ({
      enabled,
      shadow,
      ok: false,
      reason,
      authorizedRoutes: [],
      selectedRoutes: [],
    });
    if (!enabled) return emptyPlan("disabled by GLOBAL_NADIR_ENABLED");

    const healthy = routes.filter((route) => route.circuitBreakerState !== "OPEN");
    const candidates = healthy.length > 0 ? healthy : routes;
    if (candidates.length === 0) return emptyPlan("no candidates available");
    const prompt = extractLastUserText(context.messages);
    if (!prompt) return emptyPlan("request carries no user text");

    const configuredUrl = readString(this.env.CONTROL_PLANE_URL) ?? GLOBAL_NADIR_DEFAULT_BASE_URL;
    const baseUrl = normalizeControlPlaneBaseUrl(configuredUrl);
    if (!baseUrl) return emptyPlan("invalid control plane URL");
    const apiKey = readString(this.env.CONTROL_PLANE_API_KEY);
    if (!apiKey) return emptyPlan("CONTROL_PLANE_API_KEY is not configured");
    if ((this.cooldownUntil.get(baseUrl) ?? 0) > this.now()) {
      return emptyPlan("cooling down after a failed call");
    }

    try {
      const raw = await this.requestDecision(baseUrl, apiKey, prompt, context);
      const decision = parseDecision(raw);
      const localOnly = context.globalNadir?.localOnly === true;
      const selectedCandidates = decision.candidates.filter(
        (candidate) => candidate.model_id === decision.selected_model
      );
      const authorizedRoutes = matchingRoutes(candidates, decision.candidates, localOnly);
      const selectedRoutes = matchingRoutes(candidates, selectedCandidates, localOnly);
      if (authorizedRoutes.length === 0) {
        return {
          ...emptyPlan("no returned candidate is available in the live OmniRoute registry"),
          decision,
        };
      }
      return {
        enabled,
        shadow,
        ok: true,
        reason:
          selectedRoutes.length > 0
            ? "decision validated"
            : "selected model unavailable; using the next authorized candidate",
        decision,
        authorizedRoutes: uniqueRoutes(authorizedRoutes),
        selectedRoutes: uniqueRoutes(selectedRoutes),
      };
    } catch (err) {
      this.cooldownUntil.set(baseUrl, this.now() + GLOBAL_NADIR_FAILURE_COOLDOWN_MS);
      const message = safeDecisionError(err);
      console.warn(
        `[GlobalNadirStrategy] control plane decision failed (${message}); no prompt or credentials logged`
      );
      return emptyPlan(`call failed: ${message}`);
    }
  }

  async selectAsync(pool: ProviderCandidate[], context: RoutingContext): Promise<RoutingDecision> {
    const plan = context.globalNadirPlan ?? (await this.planAsync(pool, context));
    if (!plan.ok || !plan.decision) {
      if (plan.enabled && !plan.shadow) {
        throw new Error(`[GlobalNadirStrategy] ${plan.reason}`);
      }
      return this.fallbackDecision(pool, context, plan.reason);
    }
    if (plan.shadow) {
      console.info(
        `[GlobalNadirStrategy] shadow decision: model=${plan.decision.selected_model} menu=${plan.decision.menu.length} authorized=${plan.authorizedRoutes.length}; using '${this.fallback.name}'`
      );
      return this.fallbackDecision(pool, context, "shadow mode; decision not executed");
    }

    const authorizedKeys = new Set(plan.authorizedRoutes.map(routeKey));
    const authorizedPool = pool.filter((candidate) => authorizedKeys.has(routeKey(candidate)));
    if (authorizedPool.length === 0)
      throw new Error("[GlobalNadirStrategy] no authorized candidates");
    const selectedKeys = new Set(plan.selectedRoutes.map(routeKey));
    const matching = authorizedPool.filter((candidate) => selectedKeys.has(routeKey(candidate)));
    if (matching.length === 0) {
      return this.fallbackDecision(
        authorizedPool,
        context,
        "selected model unavailable; using an authorized fallback"
      );
    }

    const decision = this.fallback.select(matching, context);
    const rawConfidence = plan.decision.nadir?.confidence;
    const confidence =
      typeof rawConfidence === "number" && Number.isFinite(rawConfidence)
        ? Math.min(1, Math.max(0, rawConfidence))
        : undefined;
    return {
      ...decision,
      strategy: this.name,
      reason: `GlobalNadirStrategy: model=${plan.decision.selected_model} authorized=${authorizedPool.length} (${decision.reason})`,
      candidatesConsidered: authorizedPool.length,
      finalScore: confidence ?? decision.finalScore,
    };
  }

  private async requestDecision(
    baseUrl: string,
    apiKey: string,
    prompt: string,
    context: RoutingContext
  ): Promise<unknown> {
    const estimated = Number(context.estimatedInputTokens);
    const rotationSeed = readString(context.sessionId);
    const body: Record<string, unknown> = {
      scenario: scenarioForGlobalNadir(context.taskType),
      prompt: prompt.slice(0, GLOBAL_NADIR_MAX_PROMPT_CHARS),
      context_tokens: Number.isFinite(estimated) && estimated > 0 ? Math.floor(estimated) : 0,
      requires_tools: context.requestHasTools === true,
      requires_vision: context.requestHasVision === true,
      local_only: context.globalNadir?.localOnly === true,
      max_candidates: context.globalNadir?.maxCandidates ?? GLOBAL_NADIR_DEFAULT_MAX_CANDIDATES,
      // Deliberately no use_nadir: the control plane's NADIR_ENABLED=false wins.
    };
    if (rotationSeed) {
      body.rotation_seed = createHash("sha256").update(rotationSeed).digest("hex").slice(0, 32);
    }
    const init: NadirTransportInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Control-Plane-Key": apiKey },
      body: JSON.stringify(body),
      timeoutMs: clampTimeout(context.globalNadir?.timeoutMs),
    };
    const response = await this.transport(`${baseUrl}/api/v1/decision`, init);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  private fallbackDecision(
    pool: ProviderCandidate[],
    context: RoutingContext,
    why: string
  ): RoutingDecision {
    const decision = this.fallback.select(pool, context);
    return { ...decision, reason: `GlobalNadirStrategy: fallback (${why}); ${decision.reason}` };
  }
}

const base = (process.env.CONTROL_PLANE_URL || "http://ai-control-plane:8890").replace(/\/+$/, "");
const key = process.env.CONTROL_PLANE_API_KEY;
if (!key) throw new Error("CONTROL_PLANE_API_KEY missing");

async function post(path, body) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Control-Plane-Key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const detail = typeof errorBody?.detail === "string" ? `: ${errorBody.detail.slice(0, 300)}` : "";
    throw new Error(`${path} HTTP ${response.status}${detail}`);
  }
  return response.json();
}

if (process.env.SKIP_CATALOG_SYNC !== "true") {
  console.log("CATALOG_SYNC_STARTED");
  const sync = await post("/api/v1/catalog/sync", {});
  console.log(`CATALOG_SYNC routes=${sync.routes} omniroute_writes=${sync.omniroute_writes}`);
}

const decision = await post("/api/v1/decision", {
  scenario: "general",
  prompt: "Richiesta sintetica di validazione del routing; non eseguire inferenza.",
  context_tokens: 32,
  requires_tools: false,
  requires_vision: false,
  local_only: false,
  max_candidates: 12,
});
if (decision.shadow_mode !== true || decision.executed !== false) {
  throw new Error("Decision is not shadow/decision-only");
}
if (!Array.isArray(decision.menu) || decision.menu.length === 0) {
  throw new Error("Decision returned an empty menu");
}
if (!decision.menu.includes(decision.selected_model)) {
  throw new Error("Selected model is outside the menu");
}
console.log(JSON.stringify({
  shadow_mode: decision.shadow_mode,
  executed: decision.executed,
  menu_count: decision.menu.length,
  candidate_count: Array.isArray(decision.candidates) ? decision.candidates.length : 0,
  selected_model: decision.selected_model,
  reason: decision.reason,
  nadir_used: decision.nadir !== null,
}));

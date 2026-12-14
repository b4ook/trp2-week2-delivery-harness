// Minimal model client. Speaks the OpenAI chat-completions API or the Anthropic messages API.
// Sources, in order: the model_gateway in a Sim Hours order, the sandbox env vars,
// then OPENROUTER_API_KEY. With none, callers fall back to code-only paths.
import { appendJSONL } from "./util.ts";

export type ModelConfig = { api: "openai" | "anthropic"; base_url: string; api_key: string; model: string; source: string };

export function modelFromGateway(g: any, preferModel?: string): ModelConfig | null {
  if (!g || typeof g !== "object") return null;
  const key = g.api_key ?? g.key ?? g.token;
  const oai = g.openai_base_url ?? g.openai?.base_url ?? g.addresses?.openai ?? g.base_url;
  const ant = g.anthropic_base_url ?? g.anthropic?.base_url ?? g.addresses?.anthropic;
  const models: string[] = Array.isArray(g.models) ? g.models.map(String) : [];
  if (key && oai) return { api: "openai", base_url: String(oai), api_key: String(key), model: preferModel ?? process.env.HARNESS_MODEL ?? models[0] ?? "gpt-4o-mini", source: "sim-hours gateway" };
  if (key && ant) return { api: "anthropic", base_url: String(ant), api_key: String(key), model: preferModel ?? process.env.HARNESS_MODEL ?? models[0] ?? "claude-haiku-4-5", source: "sim-hours gateway" };
  return null;
}

export function modelFromEnv(): ModelConfig | null {
  const e = process.env;
  if (e.SIMHOURS_MODEL_API_KEY && e.SIMHOURS_MODEL_OPENAI_BASE_URL)
    return { api: "openai", base_url: e.SIMHOURS_MODEL_OPENAI_BASE_URL, api_key: e.SIMHOURS_MODEL_API_KEY, model: e.HARNESS_MODEL ?? "gpt-4o-mini", source: "sandbox env" };
  if (e.SIMHOURS_MODEL_API_KEY && e.SIMHOURS_MODEL_ANTHROPIC_BASE_URL)
    return { api: "anthropic", base_url: e.SIMHOURS_MODEL_ANTHROPIC_BASE_URL, api_key: e.SIMHOURS_MODEL_API_KEY, model: e.HARNESS_MODEL ?? "claude-haiku-4-5", source: "sandbox env" };
  if (e.OPENROUTER_API_KEY)
    return { api: "openai", base_url: "https://openrouter.ai/api/v1", api_key: e.OPENROUTER_API_KEY, model: e.HARNESS_MODEL ?? "google/gemma-4-26b-a4b-it:free", source: "openrouter" };
  return null;
}

let logPath: string | null = null;
export function setModelLog(p: string) { logPath = p; }

export async function chat(m: ModelConfig, system: string, user: string, timeoutMs = 30000, maxTokens = 800): Promise<{ text: string; usage: any }> {
  const t0 = Date.now();
  const ctl = AbortSignal.timeout(timeoutMs);
  let text = "", usage: any = null;
  if (m.api === "openai") {
    const r = await fetch(m.base_url.replace(/\/$/, "") + "/chat/completions", {
      method: "POST", signal: ctl,
      headers: { "content-type": "application/json", authorization: `Bearer ${m.api_key}` },
      body: JSON.stringify({ model: m.model, temperature: 0, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    });
    if (!r.ok) throw new Error(`model ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j: any = await r.json();
    text = j.choices?.[0]?.message?.content ?? ""; usage = j.usage ?? null;
  } else {
    const r = await fetch(m.base_url.replace(/\/$/, "") + "/v1/messages", {
      method: "POST", signal: ctl,
      headers: { "content-type": "application/json", "x-api-key": m.api_key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: m.model, max_tokens: maxTokens, temperature: 0, system, messages: [{ role: "user", content: user }] }),
    });
    if (!r.ok) throw new Error(`model ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j: any = await r.json();
    text = (j.content ?? []).map((c: any) => c.text ?? "").join(""); usage = j.usage ?? null;
  }
  if (logPath) appendJSONL(logPath, { at: new Date().toISOString(), source: m.source, model: m.model, ms: Date.now() - t0, usage });
  return { text, usage };
}

export async function chatJSON(m: ModelConfig, system: string, user: string, timeoutMs = 30000): Promise<any> {
  const { text } = await chat(m, system + "\nAnswer with one JSON object and nothing else.", user, timeoutMs);
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("no JSON in model answer");
  return JSON.parse(text.slice(s, e + 1));
}

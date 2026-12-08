// JLENS proxy: lets the static JLENS console on the site talk to the vLLM-Hook (MIA_WORKER=jlens) deployments
// without the browser ever seeing their URLs or API keys, and bounds what any one visitor can spend.
//
// Secrets (`wrangler secret put <NAME>`):
//   ENDPOINTS         JSON array, one entry per model server:
//                     [{"name": "qwen", "url": "https://…/v1", "key": "…", "models": ["Qwen/Qwen3.5-9B"]}, …]
//   TURNSTILE_SECRET  the Turnstile widget's secret key (Cloudflare dashboard → Turnstile)
//   TICKET_SECRET     any long random string: signs the per-turn tickets
//
// Only a counted chat turn ever reaches a model server (and so wakes a cold one). Each needs a fresh Turnstile token
// and one of the visitor's TURNS_PER_DAY turns for that model (per IP; IPv6 per /64). Its response carries a ticket
// that the turn's follow-up calls (lens readout, detokenize) must show, so they cannot be used on their own.
//
// Routes (everything else is 404):
//   GET  /status                 -> {models: [{id, name, warm, left, limit, reset}], warm_s, limit}   (no upstream call)
//   POST /v1/chat/completions    -> header X-Turnstile; must ask for the lens; capped; counted
//                                   response headers: X-Turn-Ticket, X-Turns-Left, X-Turns-Reset
//   GET  /v1/mia/delivered       -> header X-Turn-Ticket; ?model= routes it; the lens readout (safetensors)
//   POST /detokenize             -> header X-Turn-Ticket
import { DurableObject } from "cloudflare:workers";

const MAX_TOKENS = 512;
const MAX_TOP_K = 10;
const MAX_DETOK_IDS = 64;
const TURNS_PER_DAY = 10;
const DAY_MS = 24 * 3600 * 1000;
const WARM_MS = 300 * 1000;          // Modal scaledown_window: a server that answered this recently is still up
const TICKET_MS = 10 * 60 * 1000;    // a turn's follow-up calls must happen within this

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Turnstile, X-Turn-Ticket",
  "Access-Control-Expose-Headers": "X-Turn-Ticket, X-Turns-Left, X-Turns-Reset",
  "Access-Control-Max-Age": "86400",
};

// ---- state: one Durable Object per (visitor, model) for the quota, and one "health" object for last contact ----
export class Gate extends DurableObject {
  async take(limit, windowMs) {
    const now = Date.now();
    let s = (await this.ctx.storage.get("s")) || { n: 0, reset: 0 };
    if (now >= s.reset) s = { n: 0, reset: now + windowMs };
    if (s.n >= limit) return { ok: false, left: 0, reset: s.reset };
    s.n++;
    await this.ctx.storage.put("s", s);
    return { ok: true, left: limit - s.n, reset: s.reset };
  }
  async refund() {                                  // the turn produced nothing: give it back
    const s = await this.ctx.storage.get("s");
    if (s && s.n > 0) { s.n--; await this.ctx.storage.put("s", s); }
    return s ? { left: TURNS_PER_DAY - s.n, reset: s.reset } : null;
  }
  async peek(limit) {
    const s = await this.ctx.storage.get("s");
    if (!s || Date.now() >= s.reset) return { left: limit, reset: null };
    return { left: Math.max(0, limit - s.n), reset: s.reset };
  }
  async seen(name) { await this.ctx.storage.put(`seen:${name}`, Date.now()); }
  async lastSeen(names) {
    const m = await this.ctx.storage.get(names.map((n) => `seen:${n}`));
    return Object.fromEntries(names.map((n) => [n, m.get(`seen:${n}`) || 0]));
  }
}

const gate = (env, name) => env.GATE.get(env.GATE.idFromName(name));
const health = (env) => gate(env, "health");

function visitor(request) {                       // the quota key: the IP, or its /64 for IPv6
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map((x) => x.padStart(4, "0")).join(":") + "::/64";
}
const quota = (env, request, model) => gate(env, `q|${visitor(request)}|${model}`);

// ---- helpers --------------------------------------------------------------------------------------------------
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });
}
function fail(status, message, extra = {}) {
  return json({ error: { message, code: status, ...extra } }, status);
}

function endpoints(env) {
  let list;
  try { list = JSON.parse(env.ENDPOINTS || "[]"); } catch { throw new Error("ENDPOINTS secret is not valid JSON"); }
  return list.map((e, i) => ({
    name: e.name || `endpoint-${i + 1}`,
    url: String(e.url).replace(/\/+$/, ""),                   // the OpenAI base, ending in /v1
    root: String(e.url).replace(/\/+$/, "").replace(/\/v1$/, ""),
    key: e.key && e.key !== "EMPTY" ? e.key : null,
    models: Array.isArray(e.models) ? e.models : [],
  }));
}
const endpointFor = (env, model) => endpoints(env).find((ep) => ep.models.includes(model)) || null;
const auth = (ep) => (ep.key ? { Authorization: `Bearer ${ep.key}` } : {});

function passBack(upstream, extra = {}) {
  const h = new Headers({ ...CORS, ...extra });
  const ct = upstream.headers.get("Content-Type");
  if (ct) h.set("Content-Type", ct);
  return new Response(upstream.body, { status: upstream.status, headers: h });
}

// ---- Turnstile and turn tickets -------------------------------------------------------------------------------
async function human(request, env) {
  const token = request.headers.get("X-Turnstile");
  if (!token) return "missing Turnstile token";
  if (!env.TURNSTILE_SECRET) return "Turnstile is not configured on the proxy";
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const v = await r.json().catch(() => ({}));
  return v.success ? null : `Turnstile check failed (${(v["error-codes"] || []).join(", ") || r.status})`;
}

const enc = new TextEncoder();
async function hmac(env, msg) {
  if (!env.TICKET_SECRET) throw new Error("TICKET_SECRET is not set on the proxy");
  const key = await crypto.subtle.importKey("raw", enc.encode(env.TICKET_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
  return btoa(String.fromCharCode(...sig)).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]));
}
async function issueTicket(env, request, model) {
  const exp = Date.now() + TICKET_MS;
  return `${exp}.${await hmac(env, `${visitor(request)}|${model}|${exp}`)}`;
}
async function ticketOk(env, request, model) {
  const t = request.headers.get("X-Turn-Ticket") || "";
  const [exp, sig] = t.split(".");
  if (!exp || !sig || Date.now() > Number(exp)) return false;
  return sig === (await hmac(env, `${visitor(request)}|${model}|${exp}`));
}

// ---- routes ---------------------------------------------------------------------------------------------------
async function chat(request, env, ctx) {
  let body;
  try { body = await request.json(); } catch { return fail(400, "body must be JSON"); }
  if (body.stream) return fail(400, "streaming is not supported by this proxy");
  const mt = body.max_tokens ?? body.max_completion_tokens ?? 16;
  if (!Number.isInteger(mt) || mt < 1 || mt > MAX_TOKENS) return fail(400, `max_tokens must be in 1..${MAX_TOKENS}`);
  body.max_tokens = mt;
  delete body.max_completion_tokens;
  if ((body.n ?? 1) !== 1) return fail(400, "n must be 1");
  const xa = body.vllm_xargs;                       // only JLENS requests: the lens must be asked for, top_k capped
  if (!xa || typeof xa.output_jlens !== "string") return fail(400, "this proxy only forwards JLENS requests (vllm_xargs.output_jlens)");
  let spec;
  try { spec = JSON.parse(xa.output_jlens); } catch { return fail(400, "vllm_xargs.output_jlens must be a JSON string"); }
  const k = spec.top_k ?? 10;
  if (!Number.isInteger(k) || k < 1 || k > MAX_TOP_K) return fail(400, `top_k must be in 1..${MAX_TOP_K}`);
  const ep = endpointFor(env, body.model);
  if (!ep) return fail(404, `no deployment serves model ${JSON.stringify(body.model)}`);

  const why = await human(request, env);
  if (why) return fail(403, why);
  const q = quota(env, request, body.model);
  const got = await q.take(TURNS_PER_DAY, DAY_MS);
  if (!got.ok) return fail(429, `you have used your ${TURNS_PER_DAY} turns on this model for today`, { reset: got.reset });

  let up;
  try {
    up = await fetch(`${ep.url}/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth(ep) }, body: JSON.stringify(body) });
  } catch (e) {
    await q.refund();
    return fail(502, `model server unreachable: ${e.message}`);
  }
  let left = got.left;
  if (up.ok) ctx.waitUntil(health(env).seen(ep.name));
  else { const r = await q.refund(); if (r) left = r.left; }
  return passBack(up, { "X-Turn-Ticket": up.ok ? await issueTicket(env, request, body.model) : "",
                        "X-Turns-Left": String(left), "X-Turns-Reset": String(got.reset) });
}

async function delivered(request, url, env) {
  const model = url.searchParams.get("model");
  const ep = endpointFor(env, model);
  if (!ep) return fail(404, `no deployment serves model ${JSON.stringify(model)}`);
  if (!(await ticketOk(env, request, model))) return fail(403, "missing or expired turn ticket");
  const q = new URLSearchParams(url.searchParams);
  q.delete("model");
  return passBack(await fetch(`${ep.url}/mia/delivered?${q}`, { headers: auth(ep) }));
}

async function detokenize(request, env) {
  let body;
  try { body = await request.json(); } catch { return fail(400, "body must be JSON"); }
  if (!Array.isArray(body.tokens) || body.tokens.length > MAX_DETOK_IDS) return fail(400, `tokens must be a list of at most ${MAX_DETOK_IDS} ids`);
  const ep = endpointFor(env, body.model);
  if (!ep) return fail(404, `no deployment serves model ${JSON.stringify(body.model)}`);
  if (!(await ticketOk(env, request, body.model))) return fail(403, "missing or expired turn ticket");
  return passBack(await fetch(`${ep.root}/detokenize`, {
    method: "POST", headers: { "Content-Type": "application/json", ...auth(ep) },
    body: JSON.stringify({ model: body.model, tokens: body.tokens }) }));
}

async function status(request, env) {             // never contacts a model server: that would wake it
  const eps = endpoints(env);
  const seen = await health(env).lastSeen(eps.map((e) => e.name));
  const now = Date.now(), models = [];
  for (const ep of eps) for (const id of ep.models) {
    const p = await quota(env, request, id).peek(TURNS_PER_DAY);
    models.push({ id, name: ep.name, warm: now - seen[ep.name] < WARM_MS, left: p.left, limit: TURNS_PER_DAY, reset: p.reset });
  }
  return json({ models, warm_s: WARM_MS / 1000, limit: TURNS_PER_DAY, caps: { max_tokens: MAX_TOKENS, top_k: MAX_TOP_K } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      const p = url.pathname.replace(/\/+$/, "");
      if (request.method === "GET" && p === "/status") return await status(request, env);
      if (request.method === "POST" && p === "/v1/chat/completions") return await chat(request, env, ctx);
      if (request.method === "GET" && p === "/v1/mia/delivered") return await delivered(request, url, env);
      if (request.method === "POST" && p === "/detokenize") return await detokenize(request, env);
      return fail(404, "not found");
    } catch (e) {
      return fail(502, `proxy: ${e && e.message ? e.message : e}`);
    }
  },
};

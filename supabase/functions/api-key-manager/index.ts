import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const ALLOWED_ORIGIN = "https://fidelarcia09.github.io";

function corsFor(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = !origin || origin === ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": origin ? (allowed ? origin : "null") : ALLOWED_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
}

function reply(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsFor(req) });
}

async function rest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers ?? {});
  headers.set("apikey", SERVICE);
  headers.set("Authorization", "Bearer " + SERVICE);
  headers.set("Accept", "application/json");
  const response = await fetch(SB + "/rest/v1/" + path, {
    ...init,
    headers,
    signal: AbortSignal.timeout(10000),
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  return { ok: response.ok, status: response.status, data };
}

async function callStore(action: string, userId: string, extra: Record<string, unknown> = {}) {
  const result = await rest("rpc/manage_api_key", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      p_action: action,
      p_user_id: userId,
      p_name: extra.name ?? null,
      p_key_prefix: extra.key_prefix ?? null,
      p_key_hash: extra.key_hash ?? null,
      p_key_id: extra.key_id ?? null,
    }),
  });
  if (!result.ok) {
    const message = String(result.data?.message ?? result.data?.details ?? result.data?.code ?? "");
    if (message.includes("active_key_limit_reached")) {
      const error = new Error("active_key_limit_reached");
      (error as any).status = 409;
      throw error;
    }
    if (message.includes("key_not_found_or_revoked")) {
      const error = new Error("key_not_found_or_revoked");
      (error as any).status = 404;
      throw error;
    }
    console.error("API_KEY_STORE_FAILED", result.status, message.slice(0, 120));
    throw new Error("api_key_storage_unavailable");
  }
  return result.data;
}

function makeSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return "gg_live_" + encoded;
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsFor(req) });
  if (req.headers.get("Origin") && req.headers.get("Origin") !== ALLOWED_ORIGIN) {
    return reply(req, { ok: false, error: "origin_not_allowed" }, 403);
  }
  if (req.method !== "POST") return reply(req, { ok: false, error: "method_not_allowed" }, 405);
  if (!SB || !SERVICE || !ANON) return reply(req, { ok: false, error: "server_not_configured" }, 500);

  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    if (!token) return reply(req, { ok: false, error: "authentication_required" }, 401);

    const userResponse = await fetch(SB + "/auth/v1/user", {
      headers: { apikey: ANON, Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(8000),
    });
    if (!userResponse.ok) return reply(req, { ok: false, error: "invalid_session" }, 401);
    const user: any = await userResponse.json();
    if (!user?.id) return reply(req, { ok: false, error: "invalid_session" }, 401);

    const role = await rest(
      "user_roles?select=role_id&user_id=eq." + encodeURIComponent(user.id) + "&role_id=eq.api&limit=1",
    );
    if (!role.ok) return reply(req, { ok: false, error: "permission_check_unavailable" }, 503);
    if (!Array.isArray(role.data) || role.data.length !== 1) {
      return reply(req, { ok: false, error: "api_role_required" }, 403);
    }

    const body: any = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "";
    if (!["list", "create", "revoke"].includes(action)) {
      return reply(req, { ok: false, error: "invalid_action" }, 422);
    }

    if (action === "list") {
      const keys = await callStore("list", user.id);
      return reply(req, { ok: true, keys: Array.isArray(keys) ? keys : [] });
    }

    if (action === "create") {
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 60) return reply(req, { ok: false, error: "invalid_key_name" }, 422);
      const apiKey = makeSecret();
      const keyHash = await sha256Hex(apiKey);
      const keyPrefix = apiKey.slice(0, 16);
      const saved = await callStore("create", user.id, {
        name,
        key_prefix: keyPrefix,
        key_hash: keyHash,
      });
      // The complete secret is returned only in this creation response and is never persisted.
      return reply(req, { ok: true, key: { ...saved, secret: apiKey } }, 201);
    }

    const keyId = typeof body?.key_id === "string" ? body.key_id : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(keyId)) {
      return reply(req, { ok: false, error: "invalid_key_id" }, 422);
    }
    const revoked = await callStore("revoke", user.id, { key_id: keyId });
    return reply(req, { ok: true, key: revoked });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    const status = Number((error as any)?.status) || 500;
    if (status >= 400 && status < 500) return reply(req, { ok: false, error: message }, status);
    console.error("API_KEY_MANAGER_FAILED", message);
    return reply(req, { ok: false, error: "api_key_manager_unavailable" }, 500);
  }
});

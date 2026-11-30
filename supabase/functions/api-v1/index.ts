import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function headers(extra: Record<string, string> = {}) {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-api-key, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
    ...extra,
  };
}

function response(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: headers(extra) });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function authenticate(apiKey: string) {
  const keyHash = await sha256Hex(apiKey);
  const result = await fetch(SUPABASE_URL + "/rest/v1/rpc/authenticate_api_key", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": SERVICE_ROLE_KEY,
      "Authorization": "Bearer " + SERVICE_ROLE_KEY,
      "Accept": "application/json",
    },
    body: JSON.stringify({ p_key_hash: keyHash }),
    signal: AbortSignal.timeout(8000),
  });

  if (!result.ok) {
    console.error("PUBLIC_API_AUTH_RPC_FAILED", result.status);
    throw new Error("auth_service_unavailable");
  }
  return await result.json();
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers() });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return response({ ok: false, error: "server_not_configured" }, 503);
  }
  if (req.method !== "GET") {
    return response({ ok: false, error: "method_not_allowed" }, 405, { "Allow": "GET, OPTIONS" });
  }

  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  if (!path.endsWith("/v1/ping")) {
    return response({ ok: false, error: "endpoint_not_found" }, 404);
  }

  const authorization = req.headers.get("Authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  const apiKey = bearer || req.headers.get("x-api-key")?.trim() || "";

  if (!/^gg_live_[A-Za-z0-9_-]{43}$/.test(apiKey)) {
    return response({ ok: false, error: "invalid_api_key" }, 401, {
      "WWW-Authenticate": "Bearer",
    });
  }

  try {
    const auth = await authenticate(apiKey);
    if (!auth?.ok) {
      if (auth?.error === "rate_limit_exceeded") {
        return response({ ok: false, error: "rate_limit_exceeded", retry_after: auth.retry_after }, 429, {
          "X-RateLimit-Limit": "60",
          "X-RateLimit-Remaining": "0",
          "Retry-After": String(auth.retry_after ?? 1),
        });
      }
      return response({ ok: false, error: "invalid_api_key" }, 401, {
        "WWW-Authenticate": "Bearer",
      });
    }

    return response({
      ok: true,
      data: {
        status: "online",
        service: "Gamers Gold Top-Up API",
        authenticated: true,
        reseller_id: auth.user_id,
      },
    }, 200, {
      "X-RateLimit-Limit": String(auth.limit),
      "X-RateLimit-Remaining": String(auth.remaining),
      "X-RateLimit-Reset": String(auth.reset_after),
    });
  } catch (error) {
    console.error("PUBLIC_API_REQUEST_FAILED", error instanceof Error ? error.message : "unknown_error");
    return response({ ok: false, error: "temporarily_unavailable" }, 503);
  }
});

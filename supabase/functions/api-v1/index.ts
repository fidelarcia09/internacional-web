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

async function rest(path: string, init: RequestInit = {}) {
  const requestHeaders = new Headers(init.headers ?? {});
  requestHeaders.set("apikey", SERVICE_ROLE_KEY);
  requestHeaders.set("Authorization", "Bearer " + SERVICE_ROLE_KEY);
  requestHeaders.set("Accept", "application/json");
  const result = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: requestHeaders,
    signal: AbortSignal.timeout(10000),
  });
  const raw = await result.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  return { ok: result.ok, status: result.status, data, headers: result.headers };
}

async function resellerDiscount(userId: string) {
  const roleQuery = new URLSearchParams({
    select: "assigned_at,manual_reseller_level",
    user_id: "eq." + userId,
    role_id: "eq.revendedor",
    order: "assigned_at.desc",
    limit: "1",
  });
  const roleResult = await rest("user_roles?" + roleQuery.toString());
  if (!roleResult.ok || !Array.isArray(roleResult.data)) throw new Error("reseller_role_lookup_failed");
  const role = roleResult.data[0];
  if (!role?.assigned_at) return 0;

  const manualLevel = Number(role.manual_reseller_level);
  let level = Number.isInteger(manualLevel) && manualLevel >= 1 && manualLevel <= 4 ? manualLevel : 0;
  if (!level) {
    const countQuery = new URLSearchParams({
      select: "id",
      user_id: "eq." + userId,
      status: "eq.completed",
      created_at: "gte." + role.assigned_at,
    });
    const countResult = await rest("usdt_orders?" + countQuery.toString(), {
      method: "HEAD",
      headers: { Prefer: "count=exact" },
    });
    if (!countResult.ok) throw new Error("reseller_order_count_failed");
    const contentRange = countResult.headers.get("Content-Range") ?? "";
    const match = contentRange.match(/\/(\d+)$/);
    const completed = match ? Number(match[1]) : 0;
    level = completed >= 90 ? 4 : completed >= 50 ? 3 : completed >= 25 ? 2 : 1;
  }
  return level === 4 ? 5 : level === 3 ? 3 : level === 2 ? 2 : 1;
}

// Reproduce the exact price formula used by purchase_rechargegames_order/giftcard.
// BigInt keeps the rounding consistent with PostgreSQL NUMERIC values.
function priceInCents(costValue: string | number, discountPercent: number) {
  const value = String(costValue);
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error("invalid_catalog_cost");
  const [whole, fraction = ""] = value.split(".");
  const scale = 10n ** BigInt(fraction.length);
  const scaledCost = BigInt(whole) * scale + BigInt(fraction || "0");
  const baseCents = (scaledCost * 110n + scale - 1n) / scale;
  const discounted = baseCents * BigInt(100 - discountPercent);
  const finalCents = (discounted + 50n) / 100n;
  return finalCents.toString();
}

function centsToDecimal(cents: string) {
  const amount = BigInt(cents);
  return (amount / 100n).toString() + "." + (amount % 100n).toString().padStart(2, "0");
}

async function getProducts(url: URL, userId: string) {
  const page = Number(url.searchParams.get("page") ?? "1");
  const limit = Number(url.searchParams.get("limit") ?? "50");
  if (!Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return response({ ok: false, error: "invalid_pagination", message: "page must be 1-10000 and limit 1-100" }, 422);
  }

  const game = (url.searchParams.get("game") ?? "").trim();
  const region = (url.searchParams.get("region") ?? "").trim();
  const kind = (url.searchParams.get("kind") ?? "").trim().toUpperCase();
  if (game.length > 100 || region.length > 100 || (kind && !["TOPUP", "GIFTCARD"].includes(kind))) {
    return response({ ok: false, error: "invalid_filter" }, 422);
  }

  const query = new URLSearchParams({
    select: "provider_product_id,game,product_type,name,region,cost,requires_player_id,requires_zone_id,supports_player_validation,synced_at",
    provider: "eq.rechargegames",
    available: "eq.true",
    cost_currency: "eq.USDT",
    cost: "gt.0",
    order: "game.asc,name.asc,region.asc",
    limit: String(limit),
    offset: String((page - 1) * limit),
  });
  if (game) query.set("game", "eq." + game);
  if (region) query.set("region", "eq." + region);
  if (kind) query.set("product_type", "eq." + kind);

  const [productsResult, discount] = await Promise.all([
    rest("provider_products?" + query.toString()),
    resellerDiscount(userId),
  ]);
  if (!productsResult.ok || !Array.isArray(productsResult.data)) {
    console.error("PUBLIC_API_PRODUCTS_FAILED", productsResult.status);
    throw new Error("catalog_unavailable");
  }

  const products = productsResult.data.map((product: any) => ({
    product_key: product.provider_product_id,
    game: product.game,
    kind: String(product.product_type).toLowerCase(),
    name: product.name,
    region: product.region,
    price_usdt: centsToDecimal(priceInCents(product.cost, discount)),
    currency: "USDT",
    requires_player_id: Boolean(product.requires_player_id),
    requires_server_id: Boolean(product.requires_zone_id),
    supports_player_validation: Boolean(product.supports_player_validation),
    synced_at: product.synced_at,
  }));

  return response({
    ok: true,
    data: {
      currency: "USDT",
      reseller_discount_percent: discount,
      page,
      per_page: limit,
      count: products.length,
      next_page: products.length === limit ? page + 1 : null,
      products,
    },
  });
}

async function getBalance(userId: string) {
  const query = new URLSearchParams({
    select: "balance",
    user_id: "eq." + userId,
    limit: "1",
  });
  const result = await rest("usdt_wallets?" + query.toString());
  if (!result.ok || !Array.isArray(result.data)) {
    console.error("PUBLIC_API_BALANCE_FAILED", result.status);
    throw new Error("balance_unavailable");
  }
  if (!result.data[0]) return response({ ok: false, error: "wallet_not_found" }, 404);
  const balance = Number(result.data[0].balance);
  if (!Number.isFinite(balance)) throw new Error("invalid_wallet_balance");
  return response({ ok: true, data: { balance_usdt: balance, currency: "USDT" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers() });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return response({ ok: false, error: "server_not_configured" }, 503);
  if (req.method !== "GET") return response({ ok: false, error: "method_not_allowed" }, 405, { "Allow": "GET, OPTIONS" });

  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const endpoint = path.endsWith("/v1/ping") ? "ping"
    : path.endsWith("/v1/products") ? "products"
    : path.endsWith("/v1/balance") ? "balance" : "";

  if (!endpoint) return response({ ok: false, error: "endpoint_not_found" }, 404);

  const authorization = req.headers.get("Authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  const apiKey = bearer || req.headers.get("x-api-key")?.trim() || "";
  if (!/^gg_live_[A-Za-z0-9_-]{43}$/.test(apiKey)) {
    return response({ ok: false, error: "invalid_api_key" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  try {
    const auth = await authenticate(apiKey);
    if (!auth?.ok) {
      if (auth?.error === "rate_limit_exceeded") {
        return response({ ok: false, error: "rate_limit_exceeded", retry_after: auth.retry_after }, 429, {
          "X-RateLimit-Limit": "60", "X-RateLimit-Remaining": "0",
          "Retry-After": String(auth.retry_after ?? 1),
        });
      }
      return response({ ok: false, error: "invalid_api_key" }, 401, { "WWW-Authenticate": "Bearer" });
    }

    let result: Response;
    if (endpoint === "ping") {
      result = response({
        ok: true,
        data: {
          status: "online",
          service: "Gamers Gold Top-Up API",
          authenticated: true,
          reseller_id: auth.user_id,
        },
      });
    } else if (endpoint === "products") {
      result = await getProducts(url, auth.user_id);
    } else {
      result = await getBalance(auth.user_id);
    }

    const extra = {
      "X-RateLimit-Limit": String(auth.limit),
      "X-RateLimit-Remaining": String(auth.remaining),
      "X-RateLimit-Reset": String(auth.reset_after),
    };
    const body = await result.text();
    return new Response(body, { status: result.status, headers: headers(extra) });
  } catch (error) {
    console.error("PUBLIC_API_REQUEST_FAILED", error instanceof Error ? error.message : "unknown_error");
    return response({ ok: false, error: "temporarily_unavailable" }, 503);
  }
});

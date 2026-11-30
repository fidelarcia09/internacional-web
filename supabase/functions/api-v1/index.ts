import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function headers(extra: Record<string, string> = {}) {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-api-key, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

async function rpc(name: string, args: Record<string, unknown>) {
  const result = await rest("rpc/" + name, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!result.ok) {
    const message = String(result.data?.message ?? result.data?.details ?? result.data?.hint ?? result.data?.code ?? "rpc_failed");
    const error = new Error(message);
    (error as any).status = result.status;
    throw error;
  }
  return result.data;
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

// Exact price rounding used by the existing RechargeGames purchase RPCs.
function priceInCents(costValue: string | number, discountPercent: number) {
  const value = String(costValue);
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error("invalid_catalog_cost");
  const [whole, fraction = ""] = value.split(".");
  const scale = 10n ** BigInt(fraction.length);
  const scaledCost = BigInt(whole) * scale + BigInt(fraction || "0");
  const baseCents = (scaledCost * 110n + scale - 1n) / scale;
  const discounted = baseCents * BigInt(100 - discountPercent);
  return ((discounted + 50n) / 100n).toString();
}

function centsToDecimal(cents: string) {
  const amount = BigInt(cents);
  return (amount / 100n).toString() + "." + (amount % 100n).toString().padStart(2, "0");
}

function safeOrderStatus(usdtStatus: string, providerStatus?: string) {
  if (usdtStatus === "completed" || providerStatus === "delivered") return "completed";
  if (usdtStatus === "failed" || providerStatus === "failed" || providerStatus === "error") return "failed";
  return "pending";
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

async function validatePlayer(req: Request, userId: string) {
  let body: any;
  try { body = await req.json(); } catch { return response({ ok: false, error: "invalid_json" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return response({ ok: false, error: "invalid_request" }, 422);
  const game = typeof body.game === "string" ? body.game.trim().toLowerCase() : "";
  const playerId = typeof body.player_id === "string" ? body.player_id.trim() : "";
  const regionInput = typeof body.region === "string" ? body.region.trim() : "";
  const aliases: Record<string, string> = { latam: "LATAM", "latin america": "LATAM", brasil: "Brazil", brazil: "Brazil", indonesia: "Indonesia" };
  const region = aliases[regionInput.toLowerCase()] ?? regionInput;
  if (game !== "free-fire") return response({ ok: false, error: "validation_not_supported" }, 422);
  if (!playerId || playerId.length > 100 || !/^[A-Za-z0-9_-]+$/.test(playerId) || !region || region.length > 60) return response({ ok: false, error: "invalid_player_or_region" }, 422);
  const rate = await rpc("consume_api_player_validation_limit", { p_user_id: userId });
  if (!rate?.allowed) return response({ ok: false, error: "validation_rate_limit_exceeded", retry_after: Number(rate?.retry_after ?? 60) }, 429);
  const target = new URL("https://api.rechargegame.games/v1/region-check");
  target.searchParams.set("game", game); target.searchParams.set("uid", playerId); target.searchParams.set("region", region);
  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), { method: "GET", headers: { Accept: "application/json", "User-Agent": "GamersGoldTopUp/1.0" }, signal: AbortSignal.timeout(15000) });
  } catch (error) {
    console.error("PUBLIC_API_PLAYER_VALIDATION_UNAVAILABLE", error instanceof Error ? error.message : "unknown");
    return response({ ok: false, error: "validation_temporarily_unavailable" }, 502);
  }
  const raw = await upstream.text();
  let result: any = null;
  try { result = raw ? JSON.parse(raw) : null; } catch { result = null; }
  if (!upstream.ok || !result || typeof result !== "object") {
    console.error("PUBLIC_API_PLAYER_VALIDATION_FAILED", upstream.status);
    return response({ ok: false, error: "validation_temporarily_unavailable" }, 502);
  }
  const statusValue = String(result.status ?? result.validation_status ?? result.result?.status ?? "").toLowerCase();
  const validValue = result.valid ?? result.is_valid ?? result.result?.valid;
  const nicknameValue = result.nickname ?? result.player_name ?? result.name ?? result.result?.nickname ?? result.result?.player_name;
  const valid = validValue === true || ["valid", "success", "verified"].includes(statusValue);
  const invalid = validValue === false || ["invalid", "not_found", "failed"].includes(statusValue);
  return response({ ok: true, data: {
    game, player_id: playerId, region,
    status: valid ? "valid" : invalid ? "invalid" : "unavailable",
    valid: valid ? true : invalid ? false : null,
    ...(typeof nicknameValue === "string" && nicknameValue.trim() ? { nickname: nicknameValue.trim().slice(0, 100) } : {}),
  } });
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

async function getOrderByUsdtId(orderId: string) {
  const query = new URLSearchParams({
    select: "id,status,provider_order_id,delivery_note,failure_reason,email_delivery_status",
    usdt_order_id: "eq." + orderId,
    limit: "1",
  });
  const result = await rest("rechargegames_orders?" + query.toString());
  if (!result.ok || !Array.isArray(result.data)) throw new Error("order_lookup_failed");
  return result.data[0] ?? null;
}

async function getOrder(url: URL, userId: string, rawId: string) {
  const id = decodeURIComponent(rawId);
  if (!id || id.length > 80 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    return response({ ok: false, error: "invalid_order_id" }, 422);
  }
  const query = new URLSearchParams({
    select: "id,order_code,amount_usdt,status,client_reference,product_sku,player_id,game,server_id,delivery_email,created_at,completed_at,failed_at",
    user_id: "eq." + userId,
    client_reference: "like.api-v1:*",
    limit: "1",
  });
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    query.set("id", "eq." + id);
  } else {
    query.set("order_code", "eq." + id);
  }
  const result = await rest("usdt_orders?" + query.toString());
  if (!result.ok || !Array.isArray(result.data)) throw new Error("order_lookup_failed");
  const order = result.data[0];
  if (!order) return response({ ok: false, error: "order_not_found" }, 404);

  const providerOrder = await getOrderByUsdtId(order.id);
  const status = safeOrderStatus(String(order.status), providerOrder?.status);
  return response({
    ok: true,
    data: {
      order: {
        id: order.id,
        code: order.order_code,
        buyer_ref: String(order.client_reference).slice("api-v1:".length),
        status,
        product_key: order.product_sku,
        game: order.game,
        player_id: order.player_id,
        server_id: order.server_id,
        delivery_email: order.delivery_email,
        delivery_note: providerOrder?.delivery_note ?? null,
        email_delivery_status: providerOrder?.email_delivery_status ?? null,
        created_at: order.created_at,
        completed_at: order.completed_at,
        failed_at: order.failed_at,
      },
      amount_usdt: String(order.amount_usdt),
      currency: "USDT",
    },
  });
}

async function getOrders(url: URL, userId: string) {
  const page = Number(url.searchParams.get("page") ?? "1");
  const limit = Number(url.searchParams.get("limit") ?? "20");
  if (!Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return response({ ok: false, error: "invalid_pagination", message: "page must be 1-10000 and limit 1-100" }, 422);
  }
  const query = new URLSearchParams({
    select: "id,order_code,amount_usdt,status,client_reference,product_sku,game,created_at,completed_at,failed_at",
    user_id: "eq." + userId,
    client_reference: "like.api-v1:*",
    order: "created_at.desc",
    limit: String(limit),
    offset: String((page - 1) * limit),
  });
  const result = await rest("usdt_orders?" + query.toString(), {
    headers: { Prefer: "count=exact" },
  });
  if (!result.ok || !Array.isArray(result.data)) throw new Error("orders_lookup_failed");
  const range = result.headers.get("Content-Range") ?? "";
  const match = range.match(/\/(\d+)$/);
  return response({
    ok: true,
    data: {
      page,
      per_page: limit,
      count: result.data.length,
      total: match ? Number(match[1]) : null,
      next_page: result.data.length === limit ? page + 1 : null,
      orders: result.data.map((order: any) => ({
        id: order.id,
        code: order.order_code,
        buyer_ref: String(order.client_reference).slice("api-v1:".length),
        status: String(order.status),
        product_key: order.product_sku,
        game: order.game,
        amount_usdt: String(order.amount_usdt),
        currency: "USDT",
        created_at: order.created_at,
        completed_at: order.completed_at,
        failed_at: order.failed_at,
      })),
    },
  });
}

async function createOrder(req: Request, userId: string) {
  let body: any;
  try { body = await req.json(); } catch { return response({ ok: false, error: "invalid_json" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return response({ ok: false, error: "invalid_request" }, 422);
  }

  const productKey = typeof body.product_key === "string" ? body.product_key.trim() : "";
  const game = typeof body.game === "string" ? body.game.trim() : "";
  const buyerRef = typeof body.buyer_ref === "string" ? body.buyer_ref.trim() : "";
  const playerId = typeof body.player_id === "string" ? body.player_id.trim() : "";
  const serverId = typeof body.server_id === "string" ? body.server_id.trim() : "";
  const deliveryEmail = typeof body.delivery_email === "string" ? body.delivery_email.trim().toLowerCase() : "";

  if (!productKey || productKey.length > 500 || !game || game.length > 100 ||
      !buyerRef || buyerRef.length > 64 || !/^[A-Za-z0-9._:-]+$/.test(buyerRef) ||
      playerId.length > 100 || serverId.length > 100) {
    return response({ ok: false, error: "invalid_request" }, 422);
  }
  const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity !== 1) {
    return response({ ok: false, error: "quantity_not_supported", message: "Use quantity 1; multi-item orders will be added separately." }, 422);
  }

  const clientReference = "api-v1:" + buyerRef;
  const existingQuery = new URLSearchParams({
    select: "id,order_code,amount_usdt,status,product_sku,player_id,game,server_id,delivery_email",
    user_id: "eq." + userId,
    client_reference: "eq." + clientReference,
    limit: "1",
  });
  const existingResult = await rest("usdt_orders?" + existingQuery.toString());
  if (!existingResult.ok || !Array.isArray(existingResult.data)) throw new Error("idempotency_lookup_failed");
  const existingOrder = existingResult.data[0] ?? null;
  if (existingOrder) {
    const giftCardRequest = productKey.startsWith("giftcard/");
    const sameRequest = existingOrder.product_sku === productKey &&
      existingOrder.game === game &&
      (giftCardRequest
        ? String(existingOrder.delivery_email ?? "").toLowerCase() === deliveryEmail
        : String(existingOrder.player_id ?? "") === playerId && String(existingOrder.server_id ?? "") === serverId);
    if (!sameRequest) return response({ ok: false, error: "buyer_ref_conflict" }, 409);

    const existingLocal = await getOrderByUsdtId(existingOrder.id);
    if (existingOrder.status === "completed" || existingLocal?.status === "delivered") {
      try { await rpc("complete_usdt_purchase_order", { p_order_id: existingOrder.id }); }
      catch (error) {
        console.error("PUBLIC_API_IDEMPOTENT_COMPLETE_PENDING", existingOrder.id, error);
        return response({ ok: true, pending_confirmation: true, data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "pending" }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } }, 202);
      }
      return response({ ok: true, data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "completed", delivery_note: existingLocal?.delivery_note ?? null }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } });
    }
    if (existingOrder.status === "failed" || existingLocal?.status === "failed") {
      try { await rpc("fail_usdt_purchase_order", { p_order_id: existingOrder.id }); }
      catch (error) {
        console.error("PUBLIC_API_IDEMPOTENT_REFUND_PENDING", existingOrder.id, error);
        return response({ ok: true, pending_confirmation: true, data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "pending" }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } }, 202);
      }
      return response({ ok: false, refunded: true, error: "previous_order_failed", data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "failed" }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } }, 409);
    }
    if (existingLocal?.provider_order_id) {
      return response({ ok: true, pending_confirmation: true, data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "pending" }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } }, 202);
    }
  }

  const productQuery = new URLSearchParams({
    select: "provider_product_id,game,product_type,name,region,cost,cost_currency,available,requires_player_id,requires_zone_id",
    provider: "eq.rechargegames",
    provider_product_id: "eq." + productKey,
    game: "eq." + game,
    available: "eq.true",
    cost_currency: "eq.USDT",
    cost: "gt.0",
    limit: "1",
  });
  const productResult = await rest("provider_products?" + productQuery.toString());
  if (!productResult.ok || !Array.isArray(productResult.data)) throw new Error("catalog_lookup_failed");
  const product = productResult.data[0];
  if (!product) {
    if (existingOrder) {
      return response({ ok: true, pending_confirmation: true, data: { order: { id: existingOrder.id, code: existingOrder.order_code, buyer_ref: buyerRef, status: "pending" }, amount_usdt: String(existingOrder.amount_usdt), currency: "USDT" } }, 202);
    }
    return response({ ok: false, error: "product_unavailable" }, 409);
  }

  const isGiftCard = String(product.product_type).toUpperCase() === "GIFTCARD";
  if (!isGiftCard && String(product.product_type).toUpperCase() !== "TOPUP") {
    return response({ ok: false, error: "unsupported_product_type" }, 422);
  }
  if (isGiftCard) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(deliveryEmail) || deliveryEmail.length > 254) {
      return response({ ok: false, error: "invalid_delivery_email" }, 422);
    }
  } else {
    if (product.requires_player_id && !playerId) return response({ ok: false, error: "player_id_required" }, 422);
    if (product.requires_zone_id && !serverId) return response({ ok: false, error: "server_id_required" }, 422);
  }

  const discount = await resellerDiscount(userId);
  const amount = centsToDecimal(priceInCents(product.cost, discount));
  if (body.dry_run === true) {
    const requiredFields = isGiftCard
      ? ["delivery_email"]
      : [
          ...(product.requires_player_id ? ["player_id"] : []),
          ...(product.requires_zone_id ? ["server_id"] : []),
        ];
    return response({
      ok: true,
      data: {
        dry_run: true,
        order_will_be_created: false,
        buyer_ref: buyerRef,
        product: { product_key: productKey, game, kind: isGiftCard ? "giftcard" : "topup", name: product.name, region: product.region },
        amount_usdt: amount,
        currency: "USDT",
        reseller_discount_percent: discount,
        required_fields: requiredFields,
        message: "Quote only. No balance was charged and no supplier order was submitted.",
      },
    });
  }
  if (isGiftCard && (!Deno.env.get("RESEND_API_KEY") || !Deno.env.get("GIFT_CARD_FROM_EMAIL"))) {
    return response({ ok: false, error: "giftcard_email_not_configured" }, 503);
  }
  let purchaseData: any;
  try {
    purchaseData = await rpc("api_purchase_rechargegames_order", {
      p_user_id: userId,
      p_product_key: productKey,
      p_game: game,
      p_player_id: playerId || null,
      p_server_id: serverId || null,
      p_delivery_email: isGiftCard ? deliveryEmail : null,
      p_client_reference: clientReference,
      p_expected_amount: amount,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "purchase_failed";
    if (message.includes("insufficient_usdt_balance")) return response({ ok: false, error: "insufficient_usdt_balance" }, 402);
    if (message.includes("product_unavailable")) return response({ ok: false, error: "product_unavailable" }, 409);
    if (message.includes("player_id_required")) return response({ ok: false, error: "player_id_required" }, 422);
    if (message.includes("server_id_required")) return response({ ok: false, error: "server_id_required" }, 422);
    if (message.includes("client_reference_conflict")) return response({ ok: false, error: "buyer_ref_conflict" }, 409);
    if (message.includes("price_changed")) return response({ ok: false, error: "price_changed" }, 409);
    if (message.includes("wallet_not_found")) return response({ ok: false, error: "wallet_not_found" }, 404);
    if (message.includes("api_role_required")) return response({ ok: false, error: "api_role_required" }, 403);
    console.error("PUBLIC_API_PURCHASE_RPC_FAILED", message);
    return response({ ok: false, error: "purchase_temporarily_unavailable" }, 503);
  }

  const purchase = Array.isArray(purchaseData) ? purchaseData[0] : purchaseData;
  const orderId = String(purchase?.order_id ?? "");
  const orderCode = String(purchase?.order_code ?? "");
  const chargedAmount = String(purchase?.amount_usdt ?? amount);
  let balance = String(purchase?.balance ?? "0");
  const orderStatus = String(purchase?.order_status ?? "pending");
  const discountPercent = Number(purchase?.discount_percent ?? discount);
  if (!orderId || !orderCode) return response({ ok: false, error: "purchase_response_invalid" }, 502);

  if (orderStatus === "failed") {
    return response({
      ok: false,
      refunded: true,
      error: "previous_order_failed",
      data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "failed" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" },
    }, 409);
  }
  if (orderStatus === "completed") {
    const local = await getOrderByUsdtId(orderId);
    return response({
      ok: true,
      data: {
        order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "completed", delivery_note: local?.delivery_note ?? null },
        amount_usdt: chargedAmount,
        balance_usdt: balance,
        discount_percent: discountPercent,
        currency: "USDT",
      },
    });
  }

  const buyerRefForProvider = "GG-" + orderId;
  let local = await getOrderByUsdtId(orderId);
  if (!local) {
    const productName = String(product.name ?? productKey.split("/").slice(3).join("/"));
    const preinsert = await rest("rechargegames_orders?on_conflict=buyer_ref", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({
        buyer_ref: buyerRefForProvider,
        provider_product_id: productKey,
        product_key: productKey,
        product_name: productName,
        game,
        product_type: isGiftCard ? "GIFTCARD" : "TOPUP",
        region: product.region,
        quantity: 1,
        player_id: isGiftCard ? null : (playerId || null),
        server_id: isGiftCard ? null : (serverId || null),
        delivery_email: isGiftCard ? deliveryEmail : null,
        email_delivery_status: isGiftCard ? "pending" : "not_applicable",
        user_id: userId,
        usdt_order_id: orderId,
        test: false,
        status: "submitting",
      }),
    });
    if (!preinsert.ok) {
      try {
        const refunded = await rpc("fail_usdt_purchase_order", { p_order_id: orderId });
        balance = String((Array.isArray(refunded) ? refunded[0]?.new_balance : refunded?.new_balance) ?? balance);
        return response({ ok: false, refunded: true, error: "order_tracking_unavailable", data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "failed" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 503);
      } catch (error) {
        console.error("PUBLIC_API_TRACKING_AND_REFUND_PENDING", orderId, error);
        return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
      }
    }
    local = await getOrderByUsdtId(orderId);
  }

  if (!local) {
    console.error("PUBLIC_API_LOCAL_ORDER_MISSING", orderId);
    return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
  }

  if (local.status === "failed") {
    try {
      const refunded = await rpc("fail_usdt_purchase_order", { p_order_id: orderId });
      balance = String((Array.isArray(refunded) ? refunded[0]?.new_balance : refunded?.new_balance) ?? balance);
    } catch (error) {
      console.error("PUBLIC_API_AUTO_REFUND_PENDING", orderId, error);
      return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
    }
    return response({ ok: false, refunded: true, error: "provider_order_failed", data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "failed" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 409);
  }

  if (local.status === "delivered") {
    try { await rpc("complete_usdt_purchase_order", { p_order_id: orderId }); }
    catch (error) {
      console.error("PUBLIC_API_COMPLETE_ORDER_PENDING", orderId, error);
      return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
    }
    return response({ ok: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "completed", delivery_note: local.delivery_note ?? null }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } });
  }

  // If RechargeGames already accepted the request, do not submit it a second time.
  if (local.provider_order_id) {
    return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } }, 202);
  }

  const providerCall = await fetch(SUPABASE_URL + "/functions/v1/rechargegames-crear-pedido", {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: "Bearer " + SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      product_key: productKey,
      buyer_ref: buyerRefForProvider,
      quantity: 1,
      player_id: playerId || undefined,
      server_id: serverId || undefined,
    }),
    signal: AbortSignal.timeout(28000),
  }).catch((error) => {
    console.error("PUBLIC_API_PROVIDER_CREATE_TIMEOUT", error);
    return null;
  });

  if (!providerCall) {
    return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } }, 202);
  }
  const providerData: any = await providerCall.json().catch(() => ({}));
  if (!providerCall.ok || !providerData?.ok) {
    const providerStatus = providerCall.status;
    const definiteRejection = providerStatus >= 400 && providerStatus < 500 && ![408, 409, 425, 429].includes(providerStatus);
    if (definiteRejection) {
      await rest("rechargegames_orders?buyer_ref=eq." + encodeURIComponent(buyerRefForProvider), {
        method: "PATCH",
        body: JSON.stringify({
          status: "failed",
          failure_reason: "provider_rejected_order",
          last_provider_payload: providerData?.provider_response ?? providerData?.error ?? providerData,
          updated_at: new Date().toISOString(),
          failed_at: new Date().toISOString(),
        }),
      });
      try {
        const refunded = await rpc("fail_usdt_purchase_order", { p_order_id: orderId });
        balance = String((Array.isArray(refunded) ? refunded[0]?.new_balance : refunded?.new_balance) ?? balance);
      } catch (error) {
        console.error("PUBLIC_API_PROVIDER_REFUND_PENDING", orderId, error);
        return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
      }
      return response({ ok: false, refunded: true, error: "provider_rejected_order", data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "failed" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 409);
    }
    return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } }, 202);
  }

  local = await getOrderByUsdtId(orderId);
  if (!local) {
    return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } }, 202);
  }
  if (local.status === "failed") {
    try {
      const refunded = await rpc("fail_usdt_purchase_order", { p_order_id: orderId });
      balance = String((Array.isArray(refunded) ? refunded[0]?.new_balance : refunded?.new_balance) ?? balance);
    } catch (error) {
      console.error("PUBLIC_API_PROVIDER_REFUND_PENDING", orderId, error);
      return response({ ok: true, pending_confirmation: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 202);
    }
    return response({ ok: false, refunded: true, error: "provider_order_failed", data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "failed" }, amount_usdt: chargedAmount, balance_usdt: balance, currency: "USDT" } }, 409);
  }
  if (local.status === "delivered") {
    await rpc("complete_usdt_purchase_order", { p_order_id: orderId });
    return response({ ok: true, data: { order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "completed", delivery_note: local.delivery_note ?? null }, amount_usdt: chargedAmount, balance_usdt: balance, discount_percent: discountPercent, currency: "USDT" } });
  }

  return response({
    ok: true,
    data: {
      order: { id: orderId, code: orderCode, buyer_ref: buyerRef, status: "pending" },
      amount_usdt: chargedAmount,
      balance_usdt: balance,
      discount_percent: discountPercent,
      currency: "USDT",
    },
  }, 202);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers() });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return response({ ok: false, error: "server_not_configured" }, 503);

  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const isOrderDetail = path.match(/\/v1\/orders\/([^/]+)$/);
  const endpoint = path.endsWith("/v1/ping") ? "ping"
    : path.endsWith("/v1/players/validate") ? "player_validate"
    : path.endsWith("/v1/products") ? "products"
    : path.endsWith("/v1/balance") ? "balance"
    : path.endsWith("/v1/orders") ? "orders"
    : isOrderDetail ? "order_detail" : "";

  if (!endpoint) return response({ ok: false, error: "endpoint_not_found" }, 404);
  if (endpoint === "orders" && req.method !== "GET" && req.method !== "POST") {
    return response({ ok: false, error: "method_not_allowed" }, 405, { "Allow": "GET, POST, OPTIONS" });
  }
  if (endpoint === "player_validate" && req.method !== "POST") {
    return response({ ok: false, error: "method_not_allowed" }, 405, { "Allow": "POST, OPTIONS" });
  }
  if (endpoint !== "orders" && endpoint !== "player_validate" && req.method !== "GET") {
    return response({ ok: false, error: "method_not_allowed" }, 405, { "Allow": "GET, OPTIONS" });
  }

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
    } else if (endpoint === "balance") {
      result = await getBalance(auth.user_id);
    } else if (endpoint === "player_validate") {
      result = await validatePlayer(req, auth.user_id);
    } else if (endpoint === "order_detail") {
      result = await getOrder(url, auth.user_id, isOrderDetail![1]);
    } else if (req.method === "POST") {
      result = await createOrder(req, auth.user_id);
    } else {
      result = await getOrders(url, auth.user_id);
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

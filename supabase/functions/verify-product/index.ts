import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(
  (Deno.env.get("APP_ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string,
  additionalHeaders: Record<string, string> = {}
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  });
  if (allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  for (const [name, value] of Object.entries(additionalHeaders)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status, headers });
}

async function hashRequesterAddress(address: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(address));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin") ?? "";
  if (!allowedOrigins.has(origin)) {
    return jsonResponse({ error: "This application origin is not allowed." }, 403, origin);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin"
      }
    });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, origin);
  }
  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (contentLength > 1024) {
    return jsonResponse({ error: "The verification request is too large." }, 413, origin);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400, origin);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "Invalid request." }, 400, origin);
  }
  const codeValue = (body as Record<string, unknown>).code;
  if (typeof codeValue !== "string") {
    return jsonResponse({ error: "Enter a product verification code." }, 400, origin);
  }
  const rawCode = codeValue.trim();
  let code = rawCode.replace(/^VERIFY:/i, "").trim().toUpperCase();
  if (code === rawCode) {
    try {
      const url = new URL(rawCode);
      code = (url.searchParams.get("code") || url.searchParams.get("verification_code") || "").trim().toUpperCase();
    } catch {
      code = rawCode.toUpperCase();
    }
  }
  if (!/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(code)) {
    return jsonResponse({ error: "Enter a valid verification code using letters, numbers, and hyphens." }, 400, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const rateLimitSecret = Deno.env.get("RATE_LIMIT_SECRET");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !rateLimitSecret) {
    console.error("Product verification is missing server-side Supabase or rate-limit configuration.");
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }

  const forwardedAddress = request.headers.get("cf-connecting-ip")
    ?? request.headers.get("x-real-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const edgeCountry = request.headers.get("cf-ipcountry")?.trim().toUpperCase() ?? "";
  const countryCode = /^[A-Z]{2}$/.test(edgeCountry) && !["XX", "T1"].includes(edgeCountry)
    ? edgeCountry
    : null;
  if (!forwardedAddress) {
    console.error("Product verification did not receive a trusted proxy address for rate limiting.");
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  let customerId: string | null = null;
  const authorization = request.headers.get("Authorization");
  if (authorization) {
    const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearerToken) {
      return jsonResponse({ error: "Your session is invalid. Sign in again." }, 401, origin);
    }
    if (bearerToken !== anonKey) {
      const callerClient = createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      });
      const { data: { user }, error: identityError } = await callerClient.auth.getUser(bearerToken);
      if (identityError || !user) {
        return jsonResponse({ error: "Your session is invalid. Sign in again." }, 401, origin);
      }
      customerId = user.id;
    }
  }

  let requesterHash: string;
  try {
    requesterHash = await hashRequesterAddress(forwardedAddress, rateLimitSecret);
  } catch (error) {
    console.error("Could not create the verification rate-limit key.", error);
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }
  const { data: rateAllowed, error: rateError } = await adminClient.rpc(
    "consume_verification_rate_limit",
    { p_requester_hash: requesterHash }
  );
  if (rateError) {
    console.error("The verification rate limiter failed.", rateError);
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }
  if (rateAllowed !== true) {
    return jsonResponse(
      { error: "Too many verification attempts. Wait a minute and try again." },
      429,
      origin,
      { "Retry-After": "60" }
    );
  }

  const { data, error } = await adminClient.rpc("verify_product_code", {
    p_code: code,
    p_customer_id: customerId,
    p_country_code: countryCode
  });
  if (error) {
    console.error("The product verification database request failed.", error);
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }

  if (!data || !["AUTHENTIC", "SUSPICIOUS", "UNRECOGNISED"].includes(data.status)) {
    console.error("The product verification database returned an invalid response.");
    return jsonResponse({ error: "Product verification is temporarily unavailable." }, 503, origin);
  }
  return jsonResponse(data, 200, origin);
});

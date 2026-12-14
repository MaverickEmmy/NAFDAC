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
  origin: string
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Vary": "Origin"
  });
  if (allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return new Response(JSON.stringify(body), { status, headers });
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
        "Access-Control-Allow-Headers": "authorization, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin"
      }
    });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, origin);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sign in again before deleting your account." }, 401, origin);
  }

  let body: { confirmation?: string };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400, origin);
  }
  if (body.confirmation !== "DELETE MY ACCOUNT") {
    return jsonResponse({ error: "Account deletion was not confirmed." }, 400, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Account deletion function is missing Supabase server configuration.");
    return jsonResponse({ error: "Account deletion is temporarily unavailable." }, 503, origin);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } }
  });
  const { data: { user }, error: identityError } = await callerClient.auth.getUser();
  if (identityError || !user) {
    return jsonResponse({ error: "Your session is invalid. Sign in again." }, 401, origin);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  for (let batch = 0; batch < 20; batch++) {
    const { data: files, error: listError } = await adminClient.storage
      .from("customer-reports")
      .list(user.id, { limit: 1000, offset: 0 });
    if (listError) {
      console.error("Could not list the customer's private report photos.", listError);
      return jsonResponse({ error: "Account deletion could not clean up report photographs." }, 500, origin);
    }
    if (!files.length) break;
    const paths = files
      .filter((file) => file.id && file.name && !file.metadata?.mimetype?.includes("folder"))
      .map((file) => `${user.id}/${file.name}`);
    if (paths.length) {
      const { error: photoError } = await adminClient.storage.from("customer-reports").remove(paths);
      if (photoError) {
        console.error("Could not remove the customer's private report photos.", photoError);
        return jsonResponse({ error: "Account deletion could not clean up report photographs." }, 500, origin);
      }
    }
    if (files.length < 1000) break;
    if (batch === 19) {
      console.error("Account deletion exceeded the private-photo cleanup batch limit.");
      return jsonResponse({ error: "Account deletion could not finish cleaning up report photographs." }, 500, origin);
    }
  }

  const { error: deletionError } = await adminClient.auth.admin.deleteUser(user.id);
  if (deletionError) {
    console.error("Could not delete the authenticated customer's account.", deletionError);
    return jsonResponse({ error: "Account deletion failed. Please try again later." }, 500, origin);
  }

  return jsonResponse({ deleted: true }, 200, origin);
});

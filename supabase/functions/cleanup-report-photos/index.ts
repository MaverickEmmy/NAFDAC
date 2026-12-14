import { createClient } from "npm:@supabase/supabase-js@2";

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!serviceRoleKey || authorization !== `Bearer ${serviceRoleKey}`) {
    return jsonResponse({ error: "Service access required." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!supabaseUrl) {
    console.error("Report-photo cleanup is missing Supabase server configuration.");
    return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
  }
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  let removed = 0;
  for (let batch = 0; batch < 5; batch++) {
    const { data: queuedPhotos, error: queueError } = await adminClient.rpc(
      "get_report_photo_cleanup_batch",
      { p_limit: 100 }
    );
    if (queueError) {
      console.error("Could not read the private-photo cleanup queue.", queueError);
      return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
    }
    if (!Array.isArray(queuedPhotos)) {
      console.error("The private-photo cleanup queue returned an invalid response.");
      return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
    }
    if (!queuedPhotos.length) break;

    const paths = [...new Set(queuedPhotos.map((item) => item.object_path).filter((path) => typeof path === "string"))];
    if (paths.length) {
      const { error: storageError } = await adminClient.storage.from("customer-reports").remove(paths);
      if (storageError) {
        console.error("Could not remove expired private report photos.", storageError);
        return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
      }
    }

    const ids = queuedPhotos.map((item) => item.id).filter((id) => Number.isSafeInteger(id));
    if (!ids.length) {
      console.error("The private-photo cleanup queue contained no valid record identifiers.");
      return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
    }
    const { error: completionError } = await adminClient.rpc("complete_report_photo_cleanup", {
      p_ids: ids
    });
    if (completionError) {
      console.error("Could not acknowledge removed private report photos.", completionError);
      return jsonResponse({ error: "Photo cleanup is temporarily unavailable." }, 503);
    }
    removed += ids.length;
    if (queuedPhotos.length < 100) break;
  }

  return jsonResponse({ removed }, 200);
});

import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || "";

export const authFeatures = {
  emailDelivery: import.meta.env.VITE_EMAIL_DELIVERY_ENABLED === "true",
  googleOAuth: import.meta.env.VITE_GOOGLE_OAUTH_ENABLED === "true",
  phoneOtp: import.meta.env.VITE_PHONE_OTP_ENABLED === "true"
};

function isServiceRoleKey(key) {
  if (key.startsWith("sb_secret_")) return true;
  const payload = key.split(".")[1];
  if (!payload) return false;
  try {
    const decoded = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(decoded).role === "service_role";
  } catch {
    return false;
  }
}

let configurationError = "";
let client = null;

if (Boolean(supabaseUrl) !== Boolean(supabaseAnonKey)) {
  configurationError = "Set both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.";
} else if (supabaseUrl && isServiceRoleKey(supabaseAnonKey)) {
  configurationError = "A service-role secret was supplied to the browser. Use the Supabase publishable/anon key instead.";
} else if (supabaseUrl) {
  try {
    const parsedUrl = new URL(supabaseUrl);
    if (parsedUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(parsedUrl.hostname)) {
      throw new Error("Supabase URL must use HTTPS outside localhost.");
    }
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: "pkce",
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      }
    });
  } catch (error) {
    configurationError = error.message || "Supabase configuration is invalid.";
    console.error("Could not initialize Supabase Auth.", error);
  }
}

export const supabase = client;
export const supabaseConfigured = Boolean(client);
export const supabaseConfigurationError = configurationError;

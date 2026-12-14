export const verificationStatuses = ["AUTHENTIC", "SUSPICIOUS", "UNRECOGNISED"];

export function normalizeVerificationCode(value) {
  const rawValue = String(value || "").trim();
  const prefixedCode = rawValue.replace(/^VERIFY:/i, "").trim();
  if (prefixedCode !== rawValue) return prefixedCode.toUpperCase();
  if (/^https?:\/\//i.test(rawValue)) {
    try {
      const url = new URL(rawValue);
      return (url.searchParams.get("code") || url.searchParams.get("verification_code") || "").trim().toUpperCase();
    } catch {
      return "";
    }
  }
  return rawValue.toUpperCase();
}

export function isValidVerificationCode(code) {
  return /^[A-Z0-9][A-Z0-9-]{5,79}$/.test(code);
}

export function getScanStatistics(entries) {
  return entries.reduce((statistics, entry) => {
    statistics.total += 1;
    if (entry.status === "AUTHENTIC") statistics.authentic += 1;
    if (entry.status === "SUSPICIOUS") statistics.suspicious += 1;
    if (entry.status === "UNRECOGNISED") statistics.unrecognised += 1;
    return statistics;
  }, { total: 0, authentic: 0, suspicious: 0, unrecognised: 0 });
}

export function isVerificationResponse(value) {
  const validDate = typeof value?.verified_at === "string" && Number.isFinite(Date.parse(value.verified_at));
  return Boolean(
    value &&
    verificationStatuses.includes(value.status) &&
    validDate &&
    (value.status === "UNRECOGNISED"
      ? value.product === null
      : (
      value.product &&
      typeof value.product.name === "string" &&
      typeof value.product.manufacturer === "string" &&
      typeof value.product.category === "string" &&
      (value.product.image_url == null || typeof value.product.image_url === "string") &&
      (value.batch_or_serial == null || typeof value.batch_or_serial === "string")
    ))
  );
}

export async function requestProductVerification(client, code) {
  if (!client) throw new Error("Supabase product verification is not configured.");
  if (!isValidVerificationCode(code)) throw new Error("Enter a valid verification code using letters, numbers, and hyphens.");

  const { data, error } = await client.functions.invoke("verify-product", {
    body: { code }
  });
  if (error) throw error;
  if (!isVerificationResponse(data)) {
    throw new Error("The verification service returned an invalid response.");
  }
  return data;
}

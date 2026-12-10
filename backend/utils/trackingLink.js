const crypto = require("crypto");

const MAX_URL_LENGTH = 2048;

const getSecret = () => {
  const secret = process.env.TRACKING_SECRET || process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("TRACKING_SECRET (or UNSUBSCRIBE_SECRET / JWT_SECRET) environment variable is not configured.");
  }
  return secret;
};

// Only absolute http(s) links without embedded credentials may be used as a click target.
const isSafeHttpUrl = (value) => {
  if (typeof value !== "string" || !value || value.length > MAX_URL_LENGTH) return false;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return true;
};

const signTrackingLink = (messageId, url) =>
  crypto.createHmac("sha256", getSecret()).update(`${messageId}\n${url}`).digest("hex");

const verifyTrackingLink = (messageId, url, signature) => {
  if (typeof signature !== "string" || !signature) return false;
  let expected;
  try {
    expected = Buffer.from(signTrackingLink(messageId, url));
  } catch {
    return false;
  }
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

module.exports = { isSafeHttpUrl, signTrackingLink, verifyTrackingLink };

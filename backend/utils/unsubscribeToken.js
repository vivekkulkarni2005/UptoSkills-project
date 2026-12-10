const crypto = require("crypto");

const getSecret = () => {
  const secret = process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("UNSUBSCRIBE_SECRET environment variable is not configured.");
  }
  return secret;
};

const signUnsubscribeToken = ({ orgId, email, leadId = null }) => {
  const payload = Buffer.from(
    JSON.stringify({
      orgId: Number(orgId),
      email: String(email).trim().toLowerCase(),
      leadId: leadId ? Number(leadId) : null,
    }),
    "utf8"
  ).toString("base64url");

  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("base64url");

  return `${payload}.${sig}`;
};

const verifyUnsubscribeToken = (token) => {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    return null;
  }

  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed.orgId || !parsed.email) return null;
    return {
      orgId: Number(parsed.orgId),
      email: String(parsed.email).trim().toLowerCase(),
      leadId: parsed.leadId ? Number(parsed.leadId) : null,
    };
  } catch {
    return null;
  }
};

module.exports = { signUnsubscribeToken, verifyUnsubscribeToken };
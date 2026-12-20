// Fails fast when required secrets are missing or still set to a placeholder.
// Called once from server.js before any connection is opened.
const PLACEHOLDERS = new Set([
  "change-me",
  "changeme",
  "secret",
  "change-this-secret-before-production",
  "replace-with-a-long-random-secret",
]);

const MIN_PRODUCTION_SECRET_LENGTH = 32;

const validateEnv = (env = process.env) => {
  const problems = [];
  const secret = String(env.JWT_SECRET || "").trim();
  const isProduction = env.NODE_ENV === "production";
  const isTest = env.NODE_ENV === "test";

  if (!secret) {
    problems.push("JWT_SECRET is not set.");
  } else if (!isTest) {
    if (PLACEHOLDERS.has(secret.toLowerCase())) {
      problems.push("JWT_SECRET is still a placeholder value.");
    } else if (isProduction && secret.length < MIN_PRODUCTION_SECRET_LENGTH) {
      problems.push(`JWT_SECRET must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production.`);
    }
  }

  if (problems.length) {
    const hint = "Generate one with: openssl rand -hex 32";
    const error = new Error(`Invalid environment configuration: ${problems.join(" ")} ${hint}`);
    error.problems = problems;
    throw error;
  }
};

module.exports = { validateEnv, PLACEHOLDERS, MIN_PRODUCTION_SECRET_LENGTH };

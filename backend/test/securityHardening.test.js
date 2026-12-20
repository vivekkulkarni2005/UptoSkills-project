const test = require("node:test");
const assert = require("node:assert/strict");

const { validateEnv } = require("../config/validateEnv");
const { extractToken } = require("../utils/extractToken");
const { createRateLimiter } = require("../middleware/rateLimit");

const GOOD = "a".repeat(40);

test("validateEnv rejects a missing JWT_SECRET", () => {
  assert.throws(() => validateEnv({ NODE_ENV: "production" }), /JWT_SECRET is not set/);
  assert.throws(() => validateEnv({ NODE_ENV: "development", JWT_SECRET: "  " }), /JWT_SECRET is not set/);
});

test("validateEnv rejects placeholder secrets outside tests", () => {
  for (const secret of ["change-me", "change-this-secret-before-production", "replace-with-a-long-random-secret"]) {
    assert.throws(() => validateEnv({ NODE_ENV: "production", JWT_SECRET: secret }), /placeholder/);
    assert.throws(() => validateEnv({ NODE_ENV: "development", JWT_SECRET: secret }), /placeholder/);
  }
});

test("validateEnv requires a long secret in production only", () => {
  assert.throws(() => validateEnv({ NODE_ENV: "production", JWT_SECRET: "short-secret" }), /at least 32/);
  assert.doesNotThrow(() => validateEnv({ NODE_ENV: "development", JWT_SECRET: "short-secret" }));
  assert.doesNotThrow(() => validateEnv({ NODE_ENV: "production", JWT_SECRET: GOOD }));
  assert.doesNotThrow(() => validateEnv({ NODE_ENV: "test", JWT_SECRET: "test-secret-for-ci" }));
});

const req = (originalUrl, { query = {}, authorization } = {}) => ({
  originalUrl,
  query,
  headers: authorization ? { authorization } : {},
});

test("extractToken always accepts a Bearer header", () => {
  assert.equal(extractToken(req("/api/leads", { authorization: "Bearer abc" })), "abc");
});

test("extractToken accepts ?token= only on the allowed endpoints", () => {
  assert.equal(extractToken(req("/api/sse/stream?token=abc", { query: { token: "abc" } })), "abc");
  assert.equal(extractToken(req("/api/gdpr/export?token=abc", { query: { token: "abc" } })), "abc");
  assert.equal(extractToken(req("/api/leads?token=abc", { query: { token: "abc" } })), null);
  assert.equal(extractToken(req("/api/auth/me?token=abc", { query: { token: "abc" } })), null);
});

const run = (limiter, ip) => {
  let status = 200;
  let body;
  let nexted = false;
  const res = {
    set() {},
    status(code) { status = code; return this; },
    json(payload) { body = payload; },
  };
  limiter({ ip }, res, () => { nexted = true; });
  return { status, body, nexted };
};

test("rate limiter blocks after max and sets retryAfterSeconds", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, message: "slow down" });
  assert.equal(run(limiter, "1.1.1.1").nexted, true);
  assert.equal(run(limiter, "1.1.1.1").nexted, true);
  const blocked = run(limiter, "1.1.1.1");
  assert.equal(blocked.nexted, false);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.message, "slow down");
  assert.ok(blocked.body.retryAfterSeconds >= 1);
});

test("rate limiter tracks IPs separately", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
  assert.equal(run(limiter, "1.1.1.1").nexted, true);
  assert.equal(run(limiter, "2.2.2.2").nexted, true);
  assert.equal(run(limiter, "1.1.1.1").nexted, false);
});

test("two limiters do not share counters", () => {
  const a = createRateLimiter({ windowMs: 60_000, max: 1 });
  const b = createRateLimiter({ windowMs: 60_000, max: 1 });
  assert.equal(run(a, "3.3.3.3").nexted, true);
  assert.equal(run(b, "3.3.3.3").nexted, true);
});

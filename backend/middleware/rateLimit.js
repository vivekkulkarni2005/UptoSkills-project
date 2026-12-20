// In-memory fixed-window limiter. Enough for a single-process deployment; use a shared
// store (Redis) before running several backend instances.
// Each limiter owns its own buckets, so a limit on /login does not eat into /register.
const DEFAULT_MESSAGE = "Too many requests. Please try again later.";

const createRateLimiter = ({ windowMs, max, message = DEFAULT_MESSAGE, keyGenerator } = {}) => {
  const buckets = new Map();

  // Drop expired buckets so the map cannot grow without bound.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
  }, Math.max(windowMs, 60_000));
  sweep.unref?.();

  return (req, res, next) => {
    const key = (keyGenerator ? keyGenerator(req) : null) || req.ip || "anonymous";
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (existing.count >= max) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.set?.("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({ success: false, message, retryAfterSeconds });
    }

    existing.count += 1;
    next();
  };
};

module.exports = { createRateLimiter };

export function createRateLimiter({
  windowMs = 60_000,
  max = 10,
  keyFn = (req) => req.user?.id || req.ip || 'unknown',
  message = 'Too many requests, please try again later',
} = {}) {
  const hits = new Map();

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = keyFn(req);
    const cutoff = now - windowMs;

    const prev = hits.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      hits.set(key, recent);
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }

    recent.push(now);
    hits.set(key, recent);
    return next();
  };
}

// A token in the query string ends up in access logs, browser history and proxies.
// Only endpoints that cannot send an Authorization header (EventSource, plain download
// links) may use it.
const QUERY_TOKEN_PATHS = new Set(["/api/sse/stream", "/api/gdpr/export"]);

const pathOf = (req) => String(req.originalUrl || req.url || "").split("?")[0].replace(/\/+$/, "");

const extractToken = (req) => {
  const header = req.headers?.authorization || "";
  if (header.startsWith("Bearer ")) return header.split(" ")[1];
  if (req.query && req.query.token && QUERY_TOKEN_PATHS.has(pathOf(req))) return req.query.token;
  return null;
};

module.exports = { extractToken, QUERY_TOKEN_PATHS };

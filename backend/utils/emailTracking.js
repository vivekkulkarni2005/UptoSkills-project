// Open / click tracking for outgoing campaign emails.
// - addOpenPixel: appends a 1x1 image that hits GET /api/email-tracking/open/:messageId
// - trackLinks:   turns http(s) links (and bare URLs) into signed /api/email-tracking/click/... links
// API_URL must be a URL that the RECIPIENT's mail client can reach (public domain / tunnel),
// otherwise opens and clicks will never be recorded.
const { isSafeHttpUrl, signTrackingLink } = require("./trackingLink");

const getApiUrl = () => require("./publicUrl").getApiUrlOrLocal().replace(/\/$/, "");

const escAttr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const openUrlFor = (messageId, to) =>
  `${getApiUrl()}/api/email-tracking/open/${encodeURIComponent(messageId)}?to=${encodeURIComponent(to || "")}`;

const clickUrlFor = (messageId, url, to) =>
  `${getApiUrl()}/api/email-tracking/click/${encodeURIComponent(messageId)}?url=${encodeURIComponent(url)}&sig=${signTrackingLink(messageId, url)}&to=${encodeURIComponent(to || "")}`;

const SKIP = /\/unsubscribe|\/api\/email-tracking\//i;

const trackLinks = (html, { messageId, to }) => {
  if (!html || !messageId) return html;
  const wrap = (rawUrl) => {
    const url = rawUrl.replace(/&amp;/g, "&");
    if (SKIP.test(url) || !isSafeHttpUrl(url)) return null;
    return clickUrlFor(messageId, url, to);
  };
  // 1) existing anchors
  let out = html.replace(/href="(https?:\/\/[^"]+)"/gi, (m, url) => {
    const t = wrap(url);
    return t ? `href="${escAttr(t)}"` : m;
  });
  // 2) bare URLs in text (not already inside an attribute / anchor text we just wrote)
  out = out.replace(/(^|[\s>(])(https?:\/\/[^\s<"')]+)/gi, (m, pre, url) => {
    const trailing = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = trailing ? url.slice(0, -trailing.length) : url;
    const t = wrap(clean);
    if (!t) return m;
    return `${pre}<a href="${escAttr(t)}">${clean}</a>${trailing}`;
  });
  return out;
};

const addOpenPixel = (html, { messageId, to }) => {
  if (!html || !messageId) return html;
  const img = `<img src="${escAttr(openUrlFor(messageId, to))}" width="1" height="1" alt="" style="display:none;border:0" />`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${img}</body>`) : `${html}${img}`;
};

module.exports = { trackLinks, addOpenPixel, openUrlFor, clickUrlFor };

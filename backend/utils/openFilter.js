"use strict";

/**
 * Decides whether an open/click hit looks like a real person.
 *
 * Why: mail security gateways (Proofpoint, Mimecast, Microsoft Safe Links, ...) fetch every pixel and
 * every link a few seconds after delivery. Without a filter those fetches show up as "opened" and
 * "clicked" and the rates are meaningless.
 *
 * Rules (conservative, so real opens are not lost):
 *   - known bot / scanner / script user agents are not counted
 *   - a hit within OPEN_MIN_DELAY_SECONDS (default 5) of the SENT event is not counted
 * Gmail's image proxy is a real open (the user opened the mail), so it IS counted and labelled "gmail".
 */

const BOT_UA =
  /(bot\b|crawl|spider|scanner|headless|python-requests|python-urllib|curl\/|wget|go-http-client|okhttp|java\/|libwww|apache-httpclient|proofpoint|mimecast|barracuda|symantec|forcepoint|trendmicro|safelinks|zscaler|checkpoint|ironport|fireeye|mailscanner)/i;

function minDelayMs(env = process.env) {
  const n = Number(env.OPEN_MIN_DELAY_SECONDS);
  return (Number.isFinite(n) && n >= 0 ? n : 5) * 1000;
}

function detectClient(userAgent) {
  const ua = String(userAgent || "");
  if (/GoogleImageProxy|ggpht\.com/i.test(ua)) return "gmail";
  if (/YahooMailProxy|Yahoo/i.test(ua)) return "yahoo";
  if (/Outlook|Microsoft/i.test(ua)) return "outlook";
  if (/Thunderbird/i.test(ua)) return "thunderbird";
  if (/Mac OS X|iPhone|iPad/i.test(ua) && /AppleWebKit/i.test(ua) && !/Chrome|CriOS/i.test(ua)) return "apple";
  return "other";
}

/**
 * @returns {{counted: boolean, reason: string|null, client: string}}
 */
function classifyHit({ userAgent, sentAt, now = Date.now(), env = process.env } = {}) {
  const client = detectClient(userAgent);
  if (userAgent && BOT_UA.test(String(userAgent))) {
    return { counted: false, reason: "bot-user-agent", client };
  }
  if (sentAt) {
    const sent = new Date(sentAt).getTime();
    if (Number.isFinite(sent) && now - sent < minDelayMs(env)) {
      return { counted: false, reason: "too-soon-after-send", client };
    }
  }
  return { counted: true, reason: null, client };
}

module.exports = { classifyHit, detectClient, BOT_UA };

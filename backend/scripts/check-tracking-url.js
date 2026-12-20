"use strict";
// Usage (inside Docker):  docker compose exec backend node scripts/check-tracking-url.js
// Prints which public URL tracking links will use and whether a real inbox can reach it.
const { refresh, describe } = require("../utils/publicUrl");

(async () => {
  await refresh();
  const info = describe();
  console.log(JSON.stringify(info, null, 2));
  if (!info.url) {
    console.log("\nNo public URL found. Set API_URL in .env, or start the tunnel: COMPOSE_PROFILES=tunnel");
    process.exit(1);
  }
  if (!info.reachableFromInternet) {
    console.log("\nThis URL is local/private. Gmail and other inboxes cannot load it, so opens and clicks will not register.");
    process.exit(2);
  }

  const pixel = `${info.url}/api/email-tracking/open/check?to=check@example.com`;
  const response = await fetch(pixel, {
    // The open filter ignores bot traffic so a probe cannot inflate analytics.
    headers: { "User-Agent": "SalesForge-CheckBot/1.0" },
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  if (response.status !== 200) {
    throw new Error(`HTTP ${response.status} from ${pixel} (expected 200). Check the tunnel and backend.`);
  }
  console.log("\nOK: public tracking pixel returned HTTP 200.");
})().catch((error) => {
  console.error("\nTracking pixel check failed:", error.message, error.cause?.code || "");
  process.exitCode = 3;
});

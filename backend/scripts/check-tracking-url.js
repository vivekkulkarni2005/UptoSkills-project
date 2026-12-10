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
  console.log("\nOK: tracking links use a public URL.");
  process.exit(0);
})();

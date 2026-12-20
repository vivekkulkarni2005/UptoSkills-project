const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

// Run the CLI in isolation without resolving a tunnel or making external requests.
function run(status) {
  const result = spawnSync(process.execPath, ["-e", `
    const path = require.resolve("./utils/publicUrl");
    require.cache[path] = { exports: {
      refresh: async () => {},
      describe: () => ({ url: "https://example.com", reachableFromInternet: true }),
    }};
    global.fetch = async (url, options) => {
      console.log(url, options.redirect);
      if (!${status}) throw new Error("network unavailable");
      return new Response(null, { status: ${status} });
    };
    require("./scripts/check-tracking-url");
  `], { cwd: require("node:path").resolve(__dirname, ".."), encoding: "utf8", timeout: 5000 });
  assert.ok(result.stdout.includes("https://example.com/api/email-tracking/open/check?to=check@example.com manual"), result.stderr);
  return result;
}

test("public pixel check succeeds on HTTP 200", () => {
  const result = run(200);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /OK:/);
});

for (const status of [502, 404, 302, 204, 0]) {
  const reason = status ? `HTTP ${status}` : "network unavailable";
  test(`public pixel check fails on ${reason}`, () => {
    const result = run(status);
    assert.equal(result.status, 3);
    assert.ok(result.stderr.includes(reason));
    assert.doesNotMatch(result.stdout, /OK:/);
  });
}

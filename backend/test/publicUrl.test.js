const test = require("node:test");
const assert = require("node:assert/strict");

const pu = require("../utils/publicUrl");

function withEnv(vars, fn) {
  const keys = ["API_URL", "TUNNEL_METRICS_URL", "NGROK_API_URL"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  keys.forEach((k) => delete process.env[k]);
  Object.assign(process.env, vars);
  pu._resetForTests();
  const restore = () => {
    keys.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
    pu._resetForTests();
  };
  return Promise.resolve(fn()).finally(restore);
}

const jsonFetch = (body, ok = true) => async () => ({ ok, json: async () => body });

test("API_URL wins and trailing slashes are removed", () =>
  withEnv({ API_URL: "https://crm.example.com//" }, async () => {
    assert.equal(pu.getApiUrlSync(), "https://crm.example.com");
    const r = await pu.resolveOnce(process.env, async () => {
      throw new Error("must not call the network when API_URL is set");
    });
    assert.deepEqual(r, { url: "https://crm.example.com", source: "env" });
  }));

test("cloudflared quick tunnel hostname is discovered", () =>
  withEnv({ TUNNEL_METRICS_URL: "http://tunnel:2000" }, async () => {
    let asked;
    const r = await pu.resolveOnce(process.env, async (u) => {
      asked = u;
      return { ok: true, json: async () => ({ hostname: "happy-cat-1234.trycloudflare.com" }) };
    });
    assert.equal(asked, "http://tunnel:2000/quicktunnel");
    assert.deepEqual(r, { url: "https://happy-cat-1234.trycloudflare.com", source: "cloudflared" });
  }));

test("ngrok https tunnel is discovered", () =>
  withEnv({ NGROK_API_URL: "http://ngrok:4040" }, async () => {
    const r = await pu.resolveOnce(
      process.env,
      jsonFetch({ tunnels: [{ public_url: "http://a.ngrok.app" }, { public_url: "https://a.ngrok.app" }] })
    );
    assert.deepEqual(r, { url: "https://a.ngrok.app", source: "ngrok" });
  }));

test("tunnel not ready or network error returns null instead of throwing", () =>
  withEnv({ TUNNEL_METRICS_URL: "http://tunnel:2000" }, async () => {
    const down = await pu.resolveOnce(process.env, async () => {
      throw new Error("ENOTFOUND tunnel");
    });
    assert.deepEqual(down, { url: null, source: null });
    const bad = await pu.resolveOnce(process.env, jsonFetch({}, false));
    assert.deepEqual(bad, { url: null, source: null });
  }));

test("docker-compose default API_URL=http://localhost:8080 does not hide a running tunnel", () =>
  withEnv({ API_URL: "http://localhost:8080", TUNNEL_METRICS_URL: "http://tunnel:2000" }, async () => {
    const r = await pu.resolveOnce(process.env, jsonFetch({ hostname: "calm-fox-9.trycloudflare.com" }));
    assert.deepEqual(r, { url: "https://calm-fox-9.trycloudflare.com", source: "cloudflared" });
  }));

test("local API_URL is still used when nothing better exists, with a one-time warning", () =>
  withEnv({ API_URL: "http://localhost:8080" }, async () => {
    const r = await pu.resolveOnce(process.env, jsonFetch({}));
    assert.deepEqual(r, { url: "http://localhost:8080", source: "env-local" });
    assert.equal(pu.getApiUrlSync(), "http://localhost:8080");
    const warn = console.warn;
    const lines = [];
    console.warn = (x) => lines.push(x);
    try {
      assert.equal(pu.getApiUrlOrLocal(), "http://localhost:8080");
      pu.getApiUrlOrLocal();
    } finally {
      console.warn = warn;
    }
    assert.equal(lines.length, 1);
    assert.deepEqual(pu.describe(), { url: "http://localhost:8080", source: "env-local", reachableFromInternet: false });
  }));

test("a public API_URL always wins over a tunnel", () =>
  withEnv({ API_URL: "https://crm.example.com", TUNNEL_METRICS_URL: "http://tunnel:2000" }, async () => {
    const r = await pu.resolveOnce(process.env, jsonFetch({ hostname: "x.trycloudflare.com" }));
    assert.equal(r.url, "https://crm.example.com");
    assert.equal(pu.describe().source, "env");
  }));

test("nothing configured: getApiUrlSync is null and getApiUrlOrLocal falls back to localhost:3000", () =>
  withEnv({}, async () => {
    assert.equal(pu.getApiUrlSync(), null);
    const warn = console.warn;
    const lines = [];
    console.warn = (x) => lines.push(x);
    try {
      assert.equal(pu.getApiUrlOrLocal(), "http://localhost:3000");
      assert.equal(pu.getApiUrlOrLocal(), "http://localhost:3000");
    } finally {
      console.warn = warn;
    }
    assert.equal(lines.length, 1, "warns only once");
    assert.match(lines[0], /tracking\.public_url_missing/);
  }));

test("isLocalUrl flags localhost and private addresses only", () => {
  for (const u of ["http://localhost:3000", "http://127.0.0.1", "http://192.168.1.5", "http://10.0.0.2", "http://172.20.1.1", "not a url"]) {
    assert.equal(pu.isLocalUrl(u), true, u);
  }
  for (const u of ["https://abc.trycloudflare.com", "https://crm.example.com", "http://172.32.0.1"]) {
    assert.equal(pu.isLocalUrl(u), false, u);
  }
});

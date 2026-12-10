const test = require("node:test");
const assert = require("node:assert/strict");

const { pollScraperJob } = require("../services/findLeadsPoller");

const quiet = { error() {} };
const lead = (n) => ({ COMPANY: `Co${n}`, "HR EMAIL": `hr${n}@co${n}.com` });

// A fake scraper that answers ?since=N like the real one. `script` is a list of states, one per poll.
const makeDeps = (script, overrides = {}) => {
  const calls = { fetch: [], saved: [], progress: [], result: null, sleeps: [] };
  let i = 0;
  const deps = {
    fetchStatus: async (id, offset) => {
      calls.fetch.push({ id, offset });
      const step = script[Math.min(i++, script.length - 1)];
      if (step instanceof Error) throw step;
      const results = step.all.slice(offset);
      return {
        status: step.status,
        results,
        leads: results,
        offset,
        total: step.all.length,
        note: step.note,
        error: step.error,
        progress: step.progress,
      };
    },
    saveCandidates: async (orgId, batch, opts) => {
      calls.saved.push({ orgId, batch, opts });
      return { saved: batch.length };
    },
    publishProgress: async (p) => calls.progress.push(p),
    publishResult: async (leads, note) => {
      calls.result = { leads, note };
    },
    sleep: async (ms) => calls.sleeps.push(ms),
    ...overrides,
  };
  return { deps, calls };
};

const run = (deps, extra = {}) =>
  pollScraperJob({ fastapiJobId: "job-1", orgId: 7, searchType: "discover", deps, intervalMs: 10, logger: quiet, ...extra });

test("leads are saved as they are found, not after the scraper is done", async () => {
  const { deps, calls } = makeDeps([
    { status: "running", all: [lead(1)] },
    { status: "running", all: [lead(1), lead(2), lead(3)] },
    { status: "done", all: [lead(1), lead(2), lead(3), lead(4)], note: "4 leads" },
  ]);
  const out = await run(deps);

  assert.deepEqual(calls.saved.map((c) => c.batch.length), [1, 2, 1], "one save per poll that brought new leads");
  assert.deepEqual(calls.fetch.map((c) => c.offset), [0, 1, 3], "each poll asks only for leads after the ones it has");
  assert.equal(calls.saved[0].orgId, 7);
  assert.deepEqual(out, { status: "done", count: 4, saved: 4 });
  assert.equal(calls.result.leads.length, 4);
  assert.equal(calls.result.note, "4 leads");
});

test("progress is published while running, with the scraper's phase and counters", async () => {
  const { deps, calls } = makeDeps([
    { status: "running", all: [lead(1)], progress: { phase: "LinkedIn jobs", jobs_read: 12, companies_queued: 5, elapsed: 9 } },
    { status: "done", all: [lead(1), lead(2)], progress: { phase: "Done", jobs_read: 20, companies_queued: 8, elapsed: 30 } },
  ]);
  await run(deps);

  assert.equal(calls.progress[0].found, 1);
  assert.equal(calls.progress[0].phase, "LinkedIn jobs");
  assert.equal(calls.progress[0].jobsRead, 12);
  assert.equal(calls.progress[0].companiesQueued, 5);
  assert.equal(calls.progress.at(-1).found, 2);
});

test("discovered leads get the New badge, normal searches do not", async () => {
  const d = makeDeps([{ status: "done", all: [lead(1)] }]);
  await run(d.deps, { searchType: "discover" });
  assert.equal(d.calls.saved[0].opts.markNew, true);

  const n = makeDeps([{ status: "done", all: [lead(1)] }]);
  await run(n.deps, { searchType: "all" });
  assert.equal(n.calls.saved[0].opts.markNew, false);
});

test("a normal search that only finishes at the end is still saved once, as before", async () => {
  const { deps, calls } = makeDeps([
    { status: "running", all: [] },
    { status: "done", all: [lead(1), lead(2)] },
  ]);
  const out = await run(deps, { searchType: "all" });
  assert.equal(calls.saved.length, 1);
  assert.equal(calls.saved[0].batch.length, 2);
  assert.equal(out.count, 2);
});

test("an older scraper that ignores ?since= (returns everything, no offset) is handled without duplicates", async () => {
  const calls = { saved: [] };
  const steps = [
    { status: "running", results: [lead(1)] },
    { status: "done", results: [lead(1), lead(2)] },
  ];
  let i = 0;
  const out = await pollScraperJob({
    fastapiJobId: "old",
    orgId: 1,
    searchType: "discover",
    intervalMs: 1,
    logger: quiet,
    deps: {
      fetchStatus: async () => steps[i++],
      saveCandidates: async (o, batch) => {
        calls.saved.push(batch.map((l) => l.COMPANY));
        return { saved: batch.length };
      },
      publishProgress: async () => {},
      publishResult: async () => {},
      sleep: async () => {},
    },
  });
  assert.deepEqual(calls.saved, [["Co1"], ["Co2"]]);
  assert.equal(out.count, 2);
});

test("a database error while saving does not stop the search or lose the final result", async () => {
  const { deps, calls } = makeDeps(
    [
      { status: "running", all: [lead(1)] },
      { status: "done", all: [lead(1), lead(2)] },
    ],
    {
      saveCandidates: async () => {
        throw new Error("db down");
      },
    }
  );
  const out = await run(deps);
  assert.equal(out.count, 2);
  assert.equal(calls.result.leads.length, 2);
});

test("a scraper error stops the job, but leads saved before it stay saved", async () => {
  const { deps, calls } = makeDeps([
    { status: "running", all: [lead(1), lead(2)] },
    { status: "error", all: [lead(1), lead(2)], error: "LinkedIn blocked" },
  ]);
  await assert.rejects(() => run(deps), /LinkedIn blocked/);
  assert.equal(calls.saved.length, 1);
  assert.equal(calls.saved[0].batch.length, 2);
  assert.equal(calls.result, null);
});

test("a lost scraper job (404) fails with a clear message", async () => {
  const gone = new Error("not found");
  gone.response = { status: 404 };
  const { deps } = makeDeps([gone]);
  await assert.rejects(() => run(deps), /lost this job/);
});

test("a temporary network error is retried, not fatal", async () => {
  const { deps, calls } = makeDeps([
    new Error("ECONNRESET"),
    { status: "done", all: [lead(1)] },
  ]);
  const out = await run(deps);
  assert.equal(out.count, 1);
  assert.ok(calls.sleeps.length >= 1, "it waited before retrying");
});

test("it gives up after the maximum wait", async () => {
  let t = 0;
  const { deps } = makeDeps([{ status: "running", all: [] }], {
    sleep: async () => {
      t += 1000;
    },
  });
  await assert.rejects(() => run(deps, { maxWaitMs: 5000, deps: { ...deps, now: () => t } }), /took too long/);
});

// Follows one scraper job and saves its leads while it is still running.
//
// Before, the worker waited until the scraper said "done" and saved every lead at once, so the Find Leads
// screen stayed empty for the whole run. Now every poll asks the scraper only for the leads after the ones
// already seen (GET /scrape/:id?since=N), saves them straight away and publishes a progress counter, so the
// screen can show each lead as soon as it is found.
//
// Kept free of Redis / BullMQ / axios (they are passed in) so it can be unit tested.

const DEFAULT_INTERVAL_MS = 2000;

const pollScraperJob = async ({
  fastapiJobId,
  orgId,
  searchType,
  deps: { fetchStatus, saveCandidates, publishProgress, publishResult, sleep, now = Date.now },
  intervalMs = DEFAULT_INTERVAL_MS,
  maxWaitMs = 6 * 60 * 1000,
  logger = console,
}) => {
  const startedAt = now();
  const markNew = searchType === "discover";
  const all = [];
  let offset = 0;
  let savedTotal = 0;
  let lastFound = -1;

  const saveBatch = async (batch) => {
    if (!batch.length) return;
    try {
      // Keep every found lead in the database (discovered ones get a "New" badge).
      const res = await saveCandidates(orgId, batch, { markNew });
      savedTotal += (res && res.saved) || 0;
    } catch (saveErr) {
      logger.error("Could not save Find Leads candidates:", saveErr.message);
    }
  };

  while (true) {
    if (now() - startedAt > maxWaitMs) {
      throw new Error("Scraping took too long. Try a smaller search.");
    }

    let data;
    try {
      data = await fetchStatus(fastapiJobId, offset);
    } catch (err) {
      if (err.response && err.response.status === 404) {
        throw new Error("The scraper lost this job (it may have restarted). Please search again.");
      }
      await sleep(intervalMs * 2);
      continue;
    }

    // The scraper returns only the leads after `offset`. An older scraper ignores ?since= and returns
    // everything (no `offset` field); then we cut the list ourselves.
    const list = Array.isArray(data.results) ? data.results : Array.isArray(data.leads) ? data.leads : [];
    const fresh = typeof data.offset === "number" ? list : list.slice(offset);
    if (fresh.length) {
      all.push(...fresh);
      offset = typeof data.total === "number" ? data.total : offset + fresh.length;
      await saveBatch(fresh);
    }

    if (data.status === "error") {
      throw new Error(data.error || "Scraper failed");
    }

    if (all.length !== lastFound || data.progress) {
      lastFound = all.length;
      await publishProgress({
        found: all.length,
        phase: (data.progress && data.progress.phase) || "",
        jobsRead: (data.progress && data.progress.jobs_read) || 0,
        companiesQueued: (data.progress && data.progress.companies_queued) || 0,
        elapsed: (data.progress && data.progress.elapsed) || Math.round((now() - startedAt) / 1000),
      });
    }

    if (data.status === "done") {
      await publishResult(all, data.note || "");
      return { status: "done", count: all.length, saved: savedTotal };
    }

    await sleep(intervalMs);
  }
};

module.exports = { pollScraperJob, DEFAULT_INTERVAL_MS };

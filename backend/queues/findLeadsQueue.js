const { Queue, Worker } = require("bullmq");
const { bullmqConnection, redisClient } = require("../config/redis");
const axios = require("axios");
const { saveCandidates } = require("../services/findLeadCandidateService");
const { pollScraperJob } = require("../services/findLeadsPoller");

const queueName = "find-leads-queue";
const SCRAPER_API_URL = (
  process.env.JOB_SCRAPER_URL ||
  process.env.SCRAPER_URL ||
  process.env.SCRAPER_API_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");
// Stop waiting after 6 minutes. "Discover new" now runs up to ~3 minutes (scraper DISCOVER_TOTAL_BUDGET)
// and streams its leads, so the wait has to be longer than the old 3 minutes.
const MAX_WAIT_MS = Number(process.env.FIND_LEADS_MAX_WAIT_MS) || 6 * 60 * 1000;
const POLL_INTERVAL_MS = Number(process.env.FIND_LEADS_POLL_MS) || 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const findLeadsQueue = new Queue(queueName, { connection: bullmqConnection });

const worker = new Worker(
  queueName,
  async (job) => {
    const { fastapiJobId, orgId, searchType } = job.data;

    return pollScraperJob({
      fastapiJobId,
      orgId,
      searchType,
      intervalMs: POLL_INTERVAL_MS,
      maxWaitMs: MAX_WAIT_MS,
      deps: {
        // Only the leads after the first `offset` ones (the scraper keeps appending while it runs).
        fetchStatus: async (scraperJobId, offset) => {
          const response = await axios.get(`${SCRAPER_API_URL}/scrape/${scraperJobId}`, {
            params: { since: offset },
            timeout: 30000,
          });
          return response.data;
        },
        saveCandidates,
        // The screen reads this while the job runs, to know when new leads are waiting in the database.
        publishProgress: async (progress) => {
          await redisClient.set(`find-leads-progress:${job.id}`, JSON.stringify(progress), { EX: 3600 });
        },
        publishResult: async (leads, note) => {
          await redisClient.set(`find-leads-result:${job.id}`, JSON.stringify(leads), { EX: 3600 });
          await redisClient.set(`find-leads-note:${job.id}`, note || "", { EX: 3600 });
        },
        sleep,
      },
    });
  },
  { connection: bullmqConnection }
);

worker.on("failed", (job, err) => {
  console.error(`FindLeads Job ${job?.id} failed with error:`, err);
  // A search that failed must not consume the user's slot.
  if (job?.data?.slotKey && redisClient && redisClient.isOpen !== false) {
    redisClient.del(job.data.slotKey).catch(() => {});
  }
});

module.exports = {
  findLeadsQueue,
};

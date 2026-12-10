const test = require("node:test");
const assert = require("node:assert/strict");

process.env.UNSUBSCRIBE_SECRET = "suppression-unit-test-secret";
process.env.FRONTEND_URL = "http://localhost:5173";

const { prisma } = require("../config/postgres");
const { signUnsubscribeToken, verifyUnsubscribeToken } = require("../utils/unsubscribeToken");
const { appendUnsubscribeFooter, handleBounce } = require("../services/suppressionService");
const suppressionController = require("../controllers/suppressionController");
const { executeActions } = require("../controllers/workflowController");

const runController = (fn, req) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        done({ err: null, res: this });
        return this;
      },
    };

    Promise.resolve(fn(req, res, (err) => done({ err, res }))).catch((err) =>
      done({ err, res })
    );
  });

test("signed unsubscribe token validates and rejects tampered tokens", () => {
  const token = signUnsubscribeToken({ orgId: 7, email: "User@Example.com", leadId: 42 });
  const parsed = verifyUnsubscribeToken(token);

  assert.deepEqual(parsed, { orgId: 7, email: "user@example.com", leadId: 42 });
  assert.equal(verifyUnsubscribeToken(`${token}x`), null);
  assert.equal(verifyUnsubscribeToken("not-a-valid-token"), null);

  const [, sig] = token.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({ orgId: 8, email: "user@example.com", leadId: 42 })
  ).toString("base64url");
  assert.equal(verifyUnsubscribeToken(`${tamperedPayload}.${sig}`), null);
});

test("appendUnsubscribeFooter injects a valid signed unsubscribe link", () => {
  const html = appendUnsubscribeFooter("<p>Hello</p>", { orgId: 3, email: "Lead@Test.com", leadId: 10 });
  const match = html.match(/\/unsubscribe\?token=([^"&]+)/);

  assert.ok(match, "Expected unsubscribe link with token in footer");
  const decoded = verifyUnsubscribeToken(decodeURIComponent(match[1]));
  assert.deepEqual(decoded, { orgId: 3, email: "lead@test.com", leadId: 10 });
});

test("GET validateUnsubscribe validates without mutating DB and rejects tampered tokens", async () => {
  const origUpsert = prisma.suppression.upsert;
  let mutated = false;
  prisma.suppression.upsert = async () => {
    mutated = true;
    return {};
  };

  try {
    const validToken = signUnsubscribeToken({ orgId: 1, email: "alice@acme.com" });
    const okResult = await runController(suppressionController.validateUnsubscribe, {
      query: { token: validToken },
      params: {},
    });

    assert.equal(okResult.err, null);
    assert.equal(okResult.res.body.data.valid, true);
    assert.equal(okResult.res.body.data.email, "alice@acme.com");
    assert.equal(mutated, false);

    const badResult = await runController(suppressionController.validateUnsubscribe, {
      query: { token: `${validToken}tampered` },
      params: {},
    });

    assert.ok(badResult.err);
    assert.equal(badResult.err.statusCode, 400);
  } finally {
    prisma.suppression.upsert = origUpsert;
  }
});

test("POST confirmUnsubscribe suppresses email, stops sequences, and marks lead DNC", async () => {
  const origUpsert = prisma.suppression.upsert;
  const origEnrollUpdate = prisma.sequenceEnrollment.updateMany;
  const origLeadUpdate = prisma.lead.updateMany;
  const origEventCreate = prisma.emailEvent.create;

  let suppressedPayload = null;
  let sequencesStopped = false;
  let leadMarkedDnc = false;
  let eventLogged = false;

  prisma.suppression.upsert = async (args) => {
    suppressedPayload = args.create;
    return args.create;
  };
  prisma.sequenceEnrollment.updateMany = async () => {
    sequencesStopped = true;
    return { count: 1 };
  };
  prisma.lead.updateMany = async () => {
    leadMarkedDnc = true;
    return { count: 1 };
  };
  prisma.emailEvent.create = async () => {
    eventLogged = true;
    return {};
  };

  try {
    const token = signUnsubscribeToken({ orgId: 4, email: "OptOut@Acme.com" });
    const result = await runController(suppressionController.confirmUnsubscribe, {
      body: { token },
      query: {},
      ip: "127.0.0.1",
      headers: { "user-agent": "node-test" },
    });

    assert.equal(result.err, null);
    assert.equal(result.res.body.data.unsubscribed, true);
    assert.equal(suppressedPayload.orgId, 4);
    assert.equal(suppressedPayload.email, "optout@acme.com");
    assert.equal(suppressedPayload.reason, "UNSUBSCRIBED");
    assert.equal(sequencesStopped, true);
    assert.equal(leadMarkedDnc, true);
    assert.equal(eventLogged, true);
  } finally {
    prisma.suppression.upsert = origUpsert;
    prisma.sequenceEnrollment.updateMany = origEnrollUpdate;
    prisma.lead.updateMany = origLeadUpdate;
    prisma.emailEvent.create = origEventCreate;
  }
});

test("handleBounce suppresses hard bounces and ignores soft bounces", async () => {
  const origUpsert = prisma.suppression.upsert;
  const origEnrollUpdate = prisma.sequenceEnrollment.updateMany;
  const origLeadUpdate = prisma.lead.updateMany;

  let upsertCalled = false;
  let sequencesStopped = false;
  let leadMarkedDnc = false;

  prisma.suppression.upsert = async (args) => {
    upsertCalled = true;
    return args.create;
  };
  prisma.sequenceEnrollment.updateMany = async () => {
    sequencesStopped = true;
    return { count: 1 };
  };
  prisma.lead.updateMany = async () => {
    leadMarkedDnc = true;
    return { count: 1 };
  };

  try {
    const soft = await handleBounce({ orgId: 5, email: "soft@acme.com", bounceType: "soft" });
    assert.equal(soft.suppressed, false);
    assert.equal(upsertCalled, false);

    const hard = await handleBounce({ orgId: 5, email: "Hard@Acme.com", bounceType: "hard" });
    assert.equal(hard.suppressed, true);
    assert.equal(hard.record.email, "hard@acme.com");
    assert.equal(hard.record.reason, "BOUNCED");
    assert.equal(upsertCalled, true);
    assert.equal(sequencesStopped, true);
    assert.equal(leadMarkedDnc, true);
  } finally {
    prisma.suppression.upsert = origUpsert;
    prisma.sequenceEnrollment.updateMany = origEnrollUpdate;
    prisma.lead.updateMany = origLeadUpdate;
  }
});

test("workflow SEND_EMAIL skips suppressed recipients and logs the reason", async () => {
  const origFindUnique = prisma.suppression.findUnique;
  prisma.suppression.findUnique = async () => ({
    id: 1,
    orgId: 2,
    email: "blocked@acme.com",
    reason: "UNSUBSCRIBED",
  });

  try {
    const log = await executeActions(
      [{ type: "SEND_EMAIL", to: "blocked@acme.com", subject: "Hi", body: "<p>Hello</p>" }],
      { orgId: 2, userId: 1, leadId: 5, workflowName: "Test WF" }
    );

    assert.equal(log.length, 1);
    assert.equal(log[0].status, "skipped");
    assert.equal(log[0].reason, "suppressed:UNSUBSCRIBED");
  } finally {
    prisma.suppression.findUnique = origFindUnique;
  }
});

test("suppression APIs enforce orgId isolation between Org A and Org B", async () => {
  const origFindFirst = prisma.suppression.findFirst;
  let queriedWhere = null;

  prisma.suppression.findFirst = async ({ where }) => {
    queriedWhere = where;
    return where.orgId === 1 && where.id === 99
      ? { id: 99, orgId: 1, email: "secret@orga.com" }
      : null;
  };

  try {
    const crossOrgRemove = await runController(suppressionController.remove, {
      orgId: 2,
      user: { id: 10, role: "ADMIN" },
      params: { id: "99" },
    });

    assert.deepEqual(queriedWhere, { id: 99, orgId: 2 });
    assert.ok(crossOrgRemove.err);
    assert.equal(crossOrgRemove.err.statusCode, 404);
  } finally {
    prisma.suppression.findFirst = origFindFirst;
  }
});
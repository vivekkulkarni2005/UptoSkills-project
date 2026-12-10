const test = require("node:test");
const assert = require("node:assert/strict");
const { getNextBestAction } = require("../services/nextBestActionService");

const NOW = new Date("2026-12-03T12:00:00.000Z");

test("positive reply suggests booking a call", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-12-03T10:00:00.000Z",
      metadata: {
        body: "I am interested. Let's discuss this.",
        replyIntelligence: {
          intent: "INTERESTED",
          sentiment: "POSITIVE",
        },
      },
    },
    latestSent: null,
    now: NOW,
  });

  assert.equal(result.type, "BOOK_CALL");
});

test("not interested reply suggests stopping promotional outreach", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-12-03T10:00:00.000Z",
      metadata: {
        body: "Maybe contact me later.",
        replyIntelligence: {
          intent: "NOT_INTERESTED",
          sentiment: "NEGATIVE",
        },
      },
    },
    latestSent: null,
    now: NOW,
  });

  assert.equal(result.type, "STOP_OUTREACH");
});

test("later reply suggests a reminder seven days after the reply", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-12-03T10:00:00.000Z",
      metadata: {
        body: "Let's connect next week.",
        replyIntelligence: {
          intent: "OTHER",
          sentiment: "NEUTRAL",
        },
      },
    },
    latestSent: null,
    now: NOW,
  });

  assert.equal(result.type, "SET_REMINDER");
  assert.equal(result.reminderAt, "2026-12-10T10:00:00.000Z");
});

test("no reply after three days suggests a follow-up", () => {
  const result = getNextBestAction({
    latestReply: null,
    latestSent: {
      createdAt: "2026-11-30T11:59:59.999Z",
    },
    now: NOW,
  });

  assert.equal(result.type, "FOLLOW_UP");
});

test("recently sent email does not suggest a follow-up", () => {
  const result = getNextBestAction({
    latestReply: null,
    latestSent: {
      createdAt: "2026-12-02T12:00:00.000Z",
    },
    now: NOW,
  });

  assert.equal(result, null);
});

test("newer sent email prevents an older reply from driving the suggestion", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-11-29T10:00:00.000Z",
      metadata: {
        body: "I am interested.",
        replyIntelligence: {
          intent: "INTERESTED",
          sentiment: "POSITIVE",
        },
      },
    },
    latestSent: {
      createdAt: "2026-11-30T10:00:00.000Z",
    },
    now: NOW,
  });

  assert.equal(result.type, "FOLLOW_UP");
});

test("question reply suggests answering the question", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-12-03T10:00:00.000Z",
      metadata: {
        body: "Can you share the pricing?",
        replyIntelligence: {
          intent: "QUESTION",
          sentiment: "NEUTRAL",
        },
      },
    },
    latestSent: null,
    now: NOW,
  });

  assert.equal(result.type, "ANSWER_QUESTION");
});

test("meeting request mentioning next week suggests booking a call", () => {
  const result = getNextBestAction({
    latestReply: {
      createdAt: "2026-12-03T10:00:00.000Z",
      metadata: {
        body: "We are interested in your product and would like to schedule a demo next week. Please share your available timings.",
        replyIntelligence: {
          intent: "MEETING_REQUEST",
          sentiment: "POSITIVE",
        },
      },
    },
    latestSent: null,
    now: NOW,
  });

  assert.equal(result.type, "BOOK_CALL");
  assert.equal(result.title, "Suggest booking a call");
});

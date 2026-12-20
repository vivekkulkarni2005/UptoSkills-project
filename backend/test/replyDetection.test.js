const test = require("node:test");
const assert = require("node:assert/strict");

const {
  recordReply,
  fetchReplyText,
  cleanReplyText,
  isAutoReply,
  looksLikeReply,
  extractAddress,
  normalizeSubject,
  parseMessageIds,
  inferImapHost,
  normalizePassword,
  pollOnce,
  syncNow,
  verifyConnection,
  getStatus,
  resetSyncState,
} = require("../services/replyDetectionService");

// Shared Prisma mock
const makePrisma = ({
  sent = null,
  sentList = null,
  dup = null,
  bounceDup = null,
} = {}) => {
  const created = [];
  const updated = [];

  const api = {
    created,
    updated,

    emailEvent: {
      findFirst: async ({ where }) => {
        if (where.type === "SENT") return sent;
        if (where.type === "BOUNCED") return bounceDup;
        return dup;
      },

      findMany: async ({ where }) => {
        if (where.type === "SENT") {
          return Array.isArray(sentList)
            ? sentList
            : sent
              ? [sent]
              : [];
        }

        return [];
      },

      create: async ({ data }) => {
        created.push(data);
        return data;
      },
    },

    sequenceEnrollment: {
      updateMany: async (a) => {
        updated.push(a);
        return { count: 1 };
      },
    },
  };

  return api;
};

const SENT = {
  orgId: 1,
  messageId: "m-1",
  subject: "Hello",
  metadata: {
    sequenceId: 4,
    campaignId: 6,
    enrollmentId: 9,
    leadId: 2,
  },
};

const BOUNCE_SENT = {
  ...SENT,
  recipient: "lead@gmail.com",
  metadata: {
    ...SENT.metadata,
    smtpMessageId: "<campaign123@mail.com>",
  },
};

const reply = (o = {}) => ({
  from: { address: "Lead@Gmail.com" },
  subject: "Re: Hello",
  messageId: "<r1@x>",
  inReplyTo: "<a@b>",
  date: new Date(),
  ...o,
});

// 1. Existing helper tests
test("helpers", () => {
  assert.equal(extractAddress("Gurmeet <G@Gmail.com>"), "g@gmail.com");
  assert.equal(extractAddress({ address: "A@B.com" }), "a@b.com");

  assert.equal(looksLikeReply({ subject: "Hello" }), false);
  assert.equal(looksLikeReply({ subject: "RE: Hello" }), true);
  assert.equal(looksLikeReply({ inReplyTo: "<x>", subject: "Hello" }), true);
  assert.equal(looksLikeReply({ references: ["<x>"], subject: "Hello" }), true);

  assert.equal(isAutoReply({ from: "mailer-daemon@googlemail.com", subject: "x" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Automatic reply: away" }), true);

  assert.equal(
    isAutoReply({
      from: "a@b.com",
      subject: "Re: x",
      headersText: "Auto-Submitted: auto-replied\r\n",
    }),
    true
  );

  assert.equal(
    isAutoReply({
      from: "a@b.com",
      subject: "Re: x",
      headersText: "Auto-Submitted: no\r\n",
    }),
    false
  );

  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x" }), false);

  assert.equal(normalizeSubject("Re: Fwd:  Quick   Hello "), "quick hello");

  assert.deepEqual(
    parseMessageIds("<a@x> <b@y>", ["<B@Y>"]),
    ["<a@x>", "<b@y>"]
  );

  assert.equal(inferImapHost("smtp.gmail.com"), "imap.gmail.com");
  assert.equal(inferImapHost("smtp.office365.com"), "outlook.office365.com");
  assert.equal(inferImapHost("smtp.zoho.in"), "imap.zoho.in");
  assert.equal(inferImapHost("smtp.customhost.io"), "imap.customhost.io");

  assert.equal(normalizePassword("abcd efgh ijkl mnop", "imap.gmail.com"), "abcdefghijklmnop");
  assert.equal(normalizePassword("my pass with spaces", "imap.custom.com"), "my pass with spaces");
});

// 2. HTML-only reply test
test("extracts clean text from an HTML-only reply", async () => {
  const html = `
    <html>
      <body>
        <div>Hello, I am interested in your offer.</div>
        <div>Please send me more details.</div>
      </body>
    </html>
  `;

  const client = {
    download: async () => ({
      content: (async function* () {
        yield Buffer.from(html, "utf8");
      })(),
    }),
  };

  const bodyStructure = {
    type: "multipart",
    childNodes: [
      {
        type: "text/html",
        part: "1",
        parameters: { charset: "utf-8" },
      },
    ],
  };

  const result = await fetchReplyText(client, 101, bodyStructure);

  assert.match(result, /Hello, I am interested in your offer\./);
  assert.match(result, /Please send me more details\./);
  assert.doesNotMatch(result, /<div>|<html>|<body>/);
});

// 3. Reply with attachment test
test("extracts reply text while ignoring attachments", async () => {
  const downloadedParts = [];

  const client = {
    download: async (_uid, part) => {
      downloadedParts.push(part);

      return {
        content: (async function* () {
          yield Buffer.from("Hello, I am interested in your proposal.");
        })(),
      };
    },
  };

  const bodyStructure = {
    type: "multipart/mixed",
    childNodes: [
      {
        part: "2",
        type: "application/pdf",
        disposition: "attachment",
      },
      {
        part: "3",
        type: "text/plain",
        parameters: {
          charset: "utf-8",
        },
      },
    ],
  };

  const result = await fetchReplyText(client, 102, bodyStructure);

  assert.equal(result, "Hello, I am interested in your proposal.");
  assert.deepEqual(downloadedParts, ["3"]);
});

// 4. Long quoted-thread test
test("removes long quoted email history from a reply", () => {
  const originalMessage = "This is the old email conversation. ".repeat(100);

  const rawReply = `
Hi, thank you for your response.

I am interested in your proposal. Please share more details.

On Tuesday, December 15, 2026, John <john@gmail.com> wrote:
> ${originalMessage}
> Please consider our previous discussion.
`;

  const result = cleanReplyText(rawReply);

  assert.match(result, /I am interested in your proposal/);
  assert.match(result, /Please share more details/);
  assert.doesNotMatch(result, /old email conversation/);
  assert.doesNotMatch(result, /previous discussion/);
});

// 5. Different sender address test
test("does not associate a reply from a different email address with the wrong lead", async () => {
  const queries = [];
  const created = [];

  const prisma = {
    emailEvent: {
      findMany: async ({ where }) => {
        queries.push(where);
        return [];
      },
      findFirst: async () => null,
      create: async ({ data }) => {
        created.push(data);
        return data;
      },
    },
  };

  const result = await recordReply({
    prisma,
    message: reply({
      from: { address: "person.work@gmail.com" },
      subject: "Re: Hello",
      inReplyTo: "<a@b>",
      messageId: "<different-sender-reply@x>",
    }),
  });

  assert.equal(result.recorded, false);
  assert.equal(result.reason, "no-matching-sent-email");

  assert.equal(queries[0].recipient.equals, "person.work@gmail.com");
  assert.equal(created.length, 0);
});

// 6. Non-English language reply test
test("preserves non-English reply text", () => {
  const rawReply = "Hola, estoy interesado en su propuesta. Gracias.";

  const result = cleanReplyText(rawReply);

  assert.equal(result, rawReply);
  assert.match(result, /interesado/);
});

// 7. Genuine reply test
test("a real reply creates a REPLIED event with the campaign's messageId and stops the enrollment", async () => {
  const prisma = makePrisma({ sent: SENT });

  const r = await recordReply({ prisma, message: reply() });

  assert.equal(r.recorded, true);
  assert.equal(prisma.created.length, 1);
  assert.equal(prisma.created[0].type, "REPLIED");
  assert.equal(prisma.created[0].messageId, "m-1");
  assert.equal(prisma.created[0].orgId, 1);
  assert.equal(prisma.created[0].recipient, "lead@gmail.com");
  assert.equal(prisma.created[0].metadata.imapMessageId, "<r1@x>");
  assert.equal(prisma.updated[0].where.id, 9);
  assert.equal(prisma.updated[0].data.status, "REPLIED");
});

// 8. Exact campaign thread matching
test("matches the exact campaign thread via In-Reply-To / References and ignores outbound echoes", async () => {
  const sentList = [
    {
      orgId: 1,
      messageId: "m-new",
      subject: "Campaign B",
      metadata: {
        campaignId: 20,
        emailSubject: "Second offer",
        smtpMessageId: "<smtp-b@mail>",
      },
    },
    {
      orgId: 1,
      messageId: "m-old",
      subject: "Campaign A",
      metadata: {
        campaignId: 10,
        enrollmentId: 55,
        emailSubject: "First offer",
        smtpMessageId: "<smtp-a@mail>",
        outbound: [{ messageId: "<our-reply@mail>" }],
      },
    },
  ];

  const p1 = makePrisma({ sentList });

  const r1 = await recordReply({
    prisma: p1,
    message: reply({
      subject: "Re: First offer",
      inReplyTo: null,
      headersText: "References: <smtp-a@mail>\r\n",
      messageId: "<lead-reply@mail>",
    }),
  });

  assert.equal(r1.recorded, true);
  assert.equal(p1.created[0].messageId, "m-old");
  assert.equal(p1.created[0].metadata.campaignId, 10);

  const p2 = makePrisma({ sentList });

  const r2 = await recordReply({
    prisma: p2,
    message: reply({
      messageId: "<our-reply@mail>",
      inReplyTo: "<lead-reply@mail>",
    }),
  });

  assert.equal(r2.recorded, false);
  assert.equal(r2.reason, "outbound-echo");
  assert.equal(p2.created.length, 0);
});

// 9. Hard bounce detection
test("records a hard bounce and suppresses the recipient", async () => {
  const p = makePrisma({ sent: BOUNCE_SENT });
  const suppressed = [];

  const result = await recordReply({
    prisma: p,
    bounceHandler: async (data) => suppressed.push(data),
    message: {
      from: "mailer-daemon@gmail.com",
      subject: "Delivery Status Notification (Failure)",
      messageId: "<bounce123@gmail.com>",
      headersText: "",
      text: [
        "Final-Recipient: rfc822; lead@gmail.com",
        "Status: 5.1.1",
        "Original-Message-ID: <campaign123@mail.com>",
      ].join("\n"),
    },
  });

  assert.equal(result.recorded, true);
  assert.equal(result.reason, "bounced");
  assert.equal(p.created.length, 1);
  assert.equal(p.created[0].type, "BOUNCED");
  assert.equal(p.created[0].recipient, "lead@gmail.com");
  assert.equal(p.created[0].metadata.campaignId, 6);
  assert.equal(p.created[0].metadata.leadId, 2);
  assert.equal(suppressed.length, 1);
  assert.equal(suppressed[0].bounceType, "hard");
});

// 10. Soft bounce detection
test("records a soft bounce without suppressing the recipient", async () => {
  const p = makePrisma({ sent: BOUNCE_SENT });
  const suppressed = [];

  const result = await recordReply({
    prisma: p,
    bounceHandler: async (data) => suppressed.push(data),
    message: {
      from: "mailer-daemon@gmail.com",
      subject: "Delivery Status Notification (Delay)",
      messageId: "<soft-bounce@gmail.com>",
      headersText: "",
      text: [
        "Final-Recipient: rfc822; lead@gmail.com",
        "Status: 4.2.0",
        "Original-Message-ID: <campaign123@mail.com>",
      ].join("\n"),
    },
  });

  assert.equal(result.recorded, true);
  assert.equal(result.reason, "bounced");
  assert.equal(p.created.length, 1);
  assert.equal(p.created[0].type, "BOUNCED");
  assert.equal(p.created[0].metadata.bounceType, "soft");
  assert.equal(suppressed.length, 0);
});
// Gmail-style hard bounce without Original-Message-ID
test("records a Gmail 550 5.1.1 bounce without an original Message-ID", async () => {
  const p = makePrisma({ sent: BOUNCE_SENT });
  const suppressed = [];

  const result = await recordReply({
    prisma: p,
    bounceHandler: async (data) => suppressed.push(data),
    message: {
      from: "mailer-daemon@googlemail.com",
      subject: "Address not found",
      messageId: "<gmail-bounce-test@gmail.com>",
      headersText: "",
      text: [
        "Your message wasn't delivered to lead@gmail.com",
        "The email account that you tried to reach does not exist.",
        "550 5.1.1 The email account does not exist.",
      ].join("\n"),
    },
  });

  assert.equal(result.recorded, true);
  assert.equal(result.reason, "bounced");
  assert.equal(p.created.length, 1);
  assert.equal(p.created[0].type, "BOUNCED");
  assert.equal(p.created[0].recipient, "lead@gmail.com");
  assert.equal(p.created[0].metadata.bounceType, "hard");
  assert.equal(p.created[0].metadata.status, "5.1.1");
  assert.equal(suppressed.length, 1);
});

// 11. Duplicate bounce detection
test("does not record or suppress a duplicate bounce", async () => {
  const p = makePrisma({
    sent: BOUNCE_SENT,
    bounceDup: { id: 99 },
  });

  const suppressed = [];

  const result = await recordReply({
    prisma: p,
    bounceHandler: async (data) => suppressed.push(data),
    message: {
      from: "mailer-daemon@gmail.com",
      subject: "Delivery Status Notification (Failure)",
      messageId: "<bounce123@gmail.com>",
      headersText: "",
      text: [
        "Final-Recipient: rfc822; lead@gmail.com",
        "Status: 5.1.1",
        "Original-Message-ID: <campaign123@mail.com>",
      ].join("\n"),
    },
  });

  assert.equal(result.recorded, false);
  assert.equal(result.reason, "duplicate");
  assert.equal(p.created.length, 0);
  assert.equal(suppressed.length, 0);
});

// 12. Skipped messages
test("skips: original mail (no Re:), auto replies, unknown sender, duplicates", async () => {
  const p1 = makePrisma({ sent: SENT });

  assert.equal(
    (
      await recordReply({
        prisma: p1,
        message: reply({ subject: "Hello", inReplyTo: null }),
      })
    ).reason,
    "not-a-reply"
  );

  assert.equal(
    (
      await recordReply({
        prisma: p1,
        message: reply({ subject: "Automatic reply: Hello" }),
      })
    ).reason,
    "auto-reply"
  );

  assert.equal(
    (
      await recordReply({
        prisma: makePrisma({ sent: null }),
        message: reply(),
      })
    ).reason,
    "no-matching-sent-email"
  );

  assert.equal(
    (
      await recordReply({
        prisma: makePrisma({ sent: SENT, dup: { id: 1 } }),
        message: reply(),
      })
    ).reason,
    "duplicate"
  );

  assert.equal(p1.created.length, 0);
});

// 13. IMAP UID test
test("pollOnce reads INBOX over IMAP using UIDs and records replies", async () => {
  const prisma = makePrisma({ sent: SENT });
  const calls = [];
  const searchOpts = [];
  const fetchOpts = [];

  class FakeImap {
    async connect() {
      calls.push("connect");
    }

    async getMailboxLock(box) {
      calls.push(box);
      return { release: () => calls.push("release") };
    }

    async search(query, opts) {
      searchOpts.push({ query, opts });
      return [101, 202];
    }

    async fetchOne(uid, query, opts) {
      fetchOpts.push({ uid, query, opts });

      return uid === 101
        ? {
            envelope: {
              from: [{ address: "lead@gmail.com" }],
              subject: "Hello",
              messageId: "<o@x>",
              date: new Date(),
            },
          }
        : {
            envelope: {
              from: [{ address: "lead@gmail.com" }],
              subject: "Re: Hello",
              messageId: "<r2@x>",
              inReplyTo: "<o@x>",
              date: new Date(),
            },
          };
    }

    async logout() {
      calls.push("logout");
    }
  }

  const stats = await pollOnce({
    prisma,
    ImapFlow: FakeImap,
    config: {
      host: "h",
      port: 993,
      user: "u",
      pass: "p",
      sinceDays: 7,
    },
  });

  assert.deepEqual(stats, { scanned: 2, recorded: 1 });
  assert.deepEqual(calls, ["connect", "INBOX", "release", "logout"]);
  assert.deepEqual(searchOpts[0].opts, { uid: true });

  assert.deepEqual(
    fetchOpts.map((f) => [f.uid, f.opts]),
    [
      [101, { uid: true }],
      [202, { uid: true }],
    ]
  );

  assert.ok(fetchOpts[0].query.headers.includes("references"));
});

// 14. Broken message handling
test("pollOnce skips a single broken message without aborting remaining replies", async () => {
  const prisma = makePrisma({ sent: SENT });

  class FlakyImap {
    async connect() {}

    async getMailboxLock() {
      return { release() {} };
    }

    async search() {
      return [10, 11];
    }

    async fetchOne(uid) {
      if (uid === 10) throw new Error("corrupt MIME");

      return {
        envelope: {
          from: [{ address: "lead@gmail.com" }],
          subject: "Re: Hello",
          messageId: "<ok@x>",
          inReplyTo: "<o@x>",
          date: new Date(),
        },
      };
    }

    async logout() {}
  }

  const stats = await pollOnce({
    prisma,
    ImapFlow: FlakyImap,
    config: {
      host: "h",
      port: 993,
      user: "u",
      pass: "p",
      sinceDays: 7,
    },
  });

  assert.deepEqual(stats, { scanned: 1, recorded: 1 });
});

// 15. Sync behavior
test("syncNow enforces credentials, shared lock, cooldown, and surfaces IMAP errors", async () => {
  resetSyncState();

  const missing = await syncNow({
    prisma: makePrisma(),
    config: { host: "h", port: 993, user: "", pass: "", disabled: false },
  });

  assert.equal(missing.ok, false);
  assert.equal(missing.code, 409);

  const off = await syncNow({
    prisma: makePrisma(),
    config: { host: "h", port: 993, user: "u", pass: "p", disabled: true },
  });

  assert.equal(off.ok, false);
  assert.equal(off.code, 409);

  let releaseConnect;

  class SlowImap {
    async connect() {
      await new Promise((r) => {
        releaseConnect = r;
      });
    }

    async getMailboxLock() {
      return { release() {} };
    }

    async search() {
      return [];
    }

    async logout() {}
  }

  const cfg = {
    host: "imap.gmail.com",
    port: 993,
    user: "u@gmail.com",
    pass: "secret",
    sinceDays: 7,
    disabled: false,
  };

  const pFirst = syncNow({
    prisma: makePrisma(),
    ImapFlow: SlowImap,
    config: cfg,
    cooldownMs: 10000,
  });

  const concurrent = await syncNow({
    prisma: makePrisma(),
    ImapFlow: SlowImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(concurrent.ok, true);
  assert.equal(concurrent.alreadyRunning, true);

  releaseConnect();

  const first = await pFirst;

  assert.equal(first.ok, true);
  assert.equal(first.alreadyRunning, false);

  const soon = await syncNow({
    prisma: makePrisma(),
    ImapFlow: SlowImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(soon.ok, true);
  assert.equal(soon.tooSoon, true);

  const st = getStatus(cfg);

  assert.equal(st.enabled, true);
  assert.equal("user" in st, false);
  assert.equal(getStatus(cfg, { includeUser: true }).user, "u@gmail.com");
  assert.ok(st.lastSuccessAt);
  assert.equal(st.lastError, null);

  resetSyncState();

  class FailingImap {
    async connect() {
      throw new Error("AUTHENTICATIONFAILED");
    }

    async logout() {}
  }

  const fail = await syncNow({
    prisma: makePrisma(),
    ImapFlow: FailingImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(fail.ok, false);
  assert.equal(fail.code, 502);
  assert.match(fail.error, /AUTHENTICATIONFAILED/);
  assert.equal(getStatus(cfg).lastError, "AUTHENTICATIONFAILED");
  assert.equal(getStatus(cfg).lastSuccessAt, null);
  assert.ok(getStatus(cfg).lastSyncAt);

  const retryAfterFail = await syncNow({
    prisma: makePrisma(),
    ImapFlow: FailingImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(retryAfterFail.ok, true);
  assert.equal(retryAfterFail.tooSoon, true);
});

// 16. IMAP connection verification
test("verifyConnection tests live IMAP login, INBOX access, and honors cooldown", async () => {
  resetSyncState();

  let goodConnects = 0;

  class GoodImap {
    constructor() {
      this.mailbox = { exists: 42 };
    }

    async connect() {
      goodConnects += 1;
    }

    async getMailboxLock() {
      return { release() {} };
    }

    async logout() {}
  }

  const cfg = {
    host: "imap.gmail.com",
    port: 993,
    mailbox: "INBOX",
    user: "sales@gmail.com",
    pass: "app-pass",
    disabled: false,
  };

  const ok = await verifyConnection({
    ImapFlow: GoodImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(ok.connected, true);
  assert.equal(ok.messages, 42);
  assert.equal(ok.mailbox, "INBOX");
  assert.equal(ok.user, "sales@gmail.com");
  assert.equal(goodConnects, 1);

  const okCached = await verifyConnection({
    ImapFlow: GoodImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(okCached.connected, true);
  assert.equal(okCached.cached, true);
  assert.equal(okCached.tooSoon, true);
  assert.equal(goodConnects, 1);

  resetSyncState();

  let badConnects = 0;

  class BadImap {
    async connect() {
      badConnects += 1;
      throw new Error("Invalid credentials");
    }

    async logout() {}
  }

  const bad = await verifyConnection({
    ImapFlow: BadImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(bad.connected, false);
  assert.match(bad.error, /Invalid credentials/);
  assert.equal(badConnects, 1);

  const badCached = await verifyConnection({
    ImapFlow: BadImap,
    config: cfg,
    cooldownMs: 10000,
  });

  assert.equal(badCached.connected, false);
  assert.equal(badCached.cached, true);
  assert.equal(badCached.tooSoon, true);
  assert.equal(badConnects, 1);
});
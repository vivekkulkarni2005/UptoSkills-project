// Unit tests for Auto Find Leads preferences, validation, 30-minute slots, rotation, and RBAC.
// Run: npm test (inside backend/)
process.env.FIND_LEADS_TZ = "Asia/Kolkata";

const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");

// Stub Redis and BullMQ before loading controller so unit tests run offline with zero open handles.
const mockRedis = {
  isOpen: true,
  get: async () => null,
  set: async () => "OK",
  del: async () => 1,
};
const mockQueue = {
  add: async () => ({ id: "bull-1" }),
  getJob: async () => null,
};
require.cache[require.resolve("../config/redis")] = {
  id: require.resolve("../config/redis"),
  filename: require.resolve("../config/redis"),
  loaded: true,
  exports: { redisClient: mockRedis, bullmqConnection: {} },
};
require.cache[require.resolve("../queues/findLeadsQueue")] = {
  id: require.resolve("../queues/findLeadsQueue"),
  filename: require.resolve("../queues/findLeadsQueue"),
  loaded: true,
  exports: { findLeadsQueue: mockQueue },
};

const { getSlot, formatSlotTime } = require("../utils/findLeadsSlots");
const {
  MAX_ROLES,
  MAX_ROLE_LENGTH,
  MAX_LOCATION_LENGTH,
  NO_PREFS_HINT,
  validateFindPreferences,
  readSavedPreferences,
  pickRoleForSlot,
  buildNextSearch,
  formatNextSearchLabel,
} = require("../utils/findLeadsPreferences");
const { permit } = require("../middleware/rbac");
const { prisma } = require("../config/postgres");
const findCtrl = require("../controllers/findLeadsController");

// UTC timestamp for a given India time (IST = UTC+5:30, no DST).
const ist = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h, min) - 330 * 60 * 1000;

const mockRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

const callHandler = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = mockRes();
    let settled = false;
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      origJson(payload);
      if (!settled) {
        settled = true;
        resolve(res);
      }
      return res;
    };
    const next = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(res);
    };
    Promise.resolve(handler(req, res, next)).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

// --- 1. 30-minute slot & rollover tests ---
test("slots: 30-minute boundaries and all 48 IST slots", () => {
  const before = getSlot(ist(2026, 12, 8, 8, 59));
  assert.equal(before.slotStartMs, ist(2026, 12, 8, 8, 30));
  assert.equal(before.nextSlotMs, ist(2026, 12, 8, 9, 0));

  const at9 = getSlot(ist(2026, 12, 8, 9, 0));
  assert.equal(at9.slotStartMs, ist(2026, 12, 8, 9, 0));
  assert.equal(at9.nextSlotMs, ist(2026, 12, 8, 9, 30));
  assert.equal(at9.slotIndex, before.slotIndex + 1);

  const seen = new Set();
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 30]) {
      const s = getSlot(ist(2026, 12, 8, h, m + 1));
      assert.equal(s.slotStartMs, ist(2026, 12, 8, h, m));
      seen.add(s.slotIndex);
    }
  }
  assert.equal(seen.size, 48);
});

test("slots: FIND_LEADS_SLOT_MINUTES override and invalid values fall back to 30", () => {
  const prev = process.env.FIND_LEADS_SLOT_MINUTES;
  try {
    process.env.FIND_LEADS_SLOT_MINUTES = "180";
    const s = getSlot(ist(2026, 12, 8, 8, 59));
    assert.equal(s.slotStartMs, ist(2026, 12, 8, 6, 0));
    assert.equal(s.nextSlotMs, ist(2026, 12, 8, 9, 0));
    for (const bad of ["abc", "7", "0", "-30", "2000"]) {
      process.env.FIND_LEADS_SLOT_MINUTES = bad;
      assert.equal(getSlot(ist(2026, 12, 8, 8, 59)).slotMinutes, 30);
    }
  } finally {
    if (prev === undefined) delete process.env.FIND_LEADS_SLOT_MINUTES;
    else process.env.FIND_LEADS_SLOT_MINUTES = prev;
  }
});

test("slots: midnight, month, and year rollover advance slotIndex by exactly 1", () => {
  const lastOfDay = getSlot(ist(2026, 12, 8, 23, 59));
  const firstOfNextDay = getSlot(ist(2026, 12, 9, 0, 0));
  assert.equal(lastOfDay.nextSlotMs, ist(2026, 12, 9, 0, 0));
  assert.equal(firstOfNextDay.slotIndex, lastOfDay.slotIndex + 1);

  const lastOfYear = getSlot(ist(2026, 12, 31, 23, 59));
  const firstOfNewYear = getSlot(ist(2027, 1, 1, 0, 0));
  assert.equal(lastOfYear.nextSlotMs, ist(2027, 1, 1, 0, 0));
  assert.equal(firstOfNewYear.slotIndex, lastOfYear.slotIndex + 1);
});

// --- 2. Validation tests ---
test("validation: trims whitespace, collapses inner spaces, and removes case-insensitive duplicates", () => {
  const out = validateFindPreferences({
    roles: [
      "  Python   Developer  ",
      "python developer",
      "Full-stack Developer",
      "FULL-STACK   DEVELOPER",
      "   ",
      "Frontend Developer",
    ],
    location: "  Hyderabad,   India  ",
  });
  assert.deepEqual(out.roles, ["Python Developer", "Full-stack Developer", "Frontend Developer"]);
  assert.equal(out.location, "Hyderabad, India");
});

test("validation: allows empty roles/location to clear preferences", () => {
  const out = validateFindPreferences({ roles: [], location: "" });
  assert.deepEqual(out, { roles: [], location: "" });
});

test("validation: allows common tech special characters and rejects HTML/control chars", () => {
  const out = validateFindPreferences({
    roles: ["C++ Developer", "C# / .NET", "Node.js & React", "UI/UX Designer (Sr.)", "R&D Engineer"],
    location: "Bengaluru, KA (India)",
  });
  assert.equal(out.roles.length, 5);
  assert.equal(out.roles[0], "C++ Developer");
  assert.equal(out.roles[1], "C# / .NET");

  assert.throws(
    () => validateFindPreferences({ roles: ["<script>alert(1)</script>"], location: "India" }),
    /HTML brackets/
  );
  assert.throws(
    () => validateFindPreferences({ roles: ["Python\u0000Dev"], location: "India" }),
    /control characters/
  );
  assert.throws(
    () => validateFindPreferences({ roles: ["Python"], location: "<b>Hyderabad</b>" }),
    /HTML brackets/
  );
});

test("validation: enforces max roles (after deduplication) and max lengths", () => {
  const deduped = validateFindPreferences({
    roles: ["Python", "python", "Frontend", "Backend", "DevOps", "QA"],
    location: "Pune",
  });
  assert.equal(deduped.roles.length, MAX_ROLES);

  assert.throws(
    () => validateFindPreferences({ roles: ["R1", "R2", "R3", "R4", "R5", "R6"], location: "Pune" }),
    /at most 5 roles/
  );
  assert.throws(
    () => validateFindPreferences({ roles: ["a".repeat(MAX_ROLE_LENGTH + 1)], location: "" }),
    /characters or fewer/
  );
  assert.throws(
    () => validateFindPreferences({ roles: ["Python"], location: "x".repeat(MAX_LOCATION_LENGTH + 1) }),
    /characters or fewer/
  );
  assert.throws(() => validateFindPreferences({ roles: "Python", location: "" }), /array/);
  assert.throws(() => validateFindPreferences({ roles: [123], location: "" }), /text string/);
});

// --- 3. Role rotation & nextSearch tests ---
test("rotation: empty setting returns null; single role stays constant across slots", () => {
  assert.equal(pickRoleForSlot({ roles: [], anchorSlot: 10 }, 10), null);
  assert.equal(
    buildNextSearch({ roles: [], location: "Hyderabad", anchorSlot: 10 }, getSlot(ist(2026, 12, 8, 12, 0))),
    null
  );

  const single = { roles: ["Python Developer"], location: "Hyderabad", anchorSlot: 100 };
  for (let i = 0; i < 6; i += 1) {
    assert.equal(pickRoleForSlot(single, 100 + i), "Python Developer");
  }
});

test("rotation: multiple roles rotate 1 per slot and repeat across day/year rollover", () => {
  const s0 = getSlot(ist(2026, 12, 31, 23, 0));  // 11:00pm
  const s1 = getSlot(ist(2026, 12, 31, 23, 30)); // 11:30pm
  const s2 = getSlot(ist(2027, 1, 1, 0, 0));     // 12:00am next year
  const s3 = getSlot(ist(2027, 1, 1, 0, 30));    // 12:30am next year
  const s4 = getSlot(ist(2027, 1, 1, 1, 0));     // 1:00am next year

  const prefs = {
    roles: ["Python Developer", "Full-stack Developer", "Frontend Developer"],
    location: "Hyderabad",
    anchorSlot: s0.slotIndex,
  };

  assert.equal(pickRoleForSlot(prefs, s0.slotIndex), "Python Developer");
  assert.equal(pickRoleForSlot(prefs, s1.slotIndex), "Full-stack Developer");
  assert.equal(pickRoleForSlot(prefs, s2.slotIndex), "Frontend Developer");
  assert.equal(pickRoleForSlot(prefs, s3.slotIndex), "Python Developer");
  assert.equal(pickRoleForSlot(prefs, s4.slotIndex), "Full-stack Developer");
});

test("rotation: buildNextSearch shows current role when open and next slot role when locked", () => {
  const nowMs = ist(2026, 12, 8, 12, 15); // inside 12:00 PM slot, next slot 12:30 PM
  const slot = getSlot(nowMs);
  const prefs = {
    roles: ["Python Developer", "Full-stack Developer", "Frontend Developer"],
    location: "Hyderabad",
    anchorSlot: slot.slotIndex,
  };

  const openNext = buildNextSearch(prefs, slot, { canRun: true, nowMs });
  assert.equal(openNext.role, "Python Developer");
  assert.equal(openNext.location, "Hyderabad");

  const lockedNext = buildNextSearch(prefs, slot, { canRun: false, nowMs });
  assert.equal(lockedNext.role, "Full-stack Developer");
  assert.equal(lockedNext.location, "Hyderabad");
  assert.equal(lockedNext.at, new Date(slot.nextSlotMs).toISOString());
  assert.equal(
    formatNextSearchLabel(lockedNext, slot.tz),
    "Next search: Full-stack Developer in Hyderabad at 12:30 PM"
  );
  assert.equal(formatSlotTime(slot.nextSlotMs, slot.tz), "12:30 PM");
});

test("readSavedPreferences tolerates null/corrupt DB data", () => {
  assert.deepEqual(readSavedPreferences(null), { roles: [], location: "", anchorSlot: 0 });
  assert.deepEqual(
    readSavedPreferences({ roles: ["Python", "python", 42, "<b>bad</b>"], location: "Pune", anchorSlot: 7 }),
    { roles: ["Python"], location: "Pune", anchorSlot: 7 }
  );
});

// --- 4. Controller & RBAC edge-case tests ---
test("controller: GET/PUT preferences and slot response persist per user", async () => {
  const origFindUnique = prisma.user.findUnique;
  const origUpdate = prisma.user.update;
  const store = new Map();

  try {
    prisma.user.findUnique = async ({ where }) => ({
      findLeadsPreferences: store.get(where.id) || null,
    });
    prisma.user.update = async ({ where, data }) => {
      store.set(where.id, data.findLeadsPreferences);
      return { id: where.id, findLeadsPreferences: data.findLeadsPreferences };
    };
    mockRedis.get = async () => null;

    const emptyRes = await callHandler(findCtrl.getFindPreferences, { user: { id: 11 } });
    assert.deepEqual(emptyRes.body.data, { roles: [], location: "" });

    const unsetSlot = await callHandler(findCtrl.getFindSlot, { user: { id: 11 } });
    assert.equal(unsetSlot.body.data.hasPreferences, false);
    assert.equal(unsetSlot.body.data.nextSearch, null);

    const putRes = await callHandler(findCtrl.updateFindPreferences, {
      user: { id: 11 },
      body: { roles: ["Python Developer", "python developer", "Frontend Developer"], location: "Hyderabad" },
    });
    assert.deepEqual(putRes.body.data, {
      roles: ["Python Developer", "Frontend Developer"],
      location: "Hyderabad",
    });

    const otherUser = await callHandler(findCtrl.getFindPreferences, { user: { id: 22 } });
    assert.deepEqual(otherUser.body.data, { roles: [], location: "" });

    mockRedis.get = async () => "1";
    const lockedSlot = await callHandler(findCtrl.getFindSlot, { user: { id: 11 } });
    assert.equal(lockedSlot.body.data.canRun, false);
    assert.equal(lockedSlot.body.data.hasPreferences, true);
    assert.equal(lockedSlot.body.data.nextSearch.role, "Frontend Developer");
    assert.equal(lockedSlot.body.data.nextSearch.location, "Hyderabad");
    assert.equal(lockedSlot.body.data.nextSearch.at, lockedSlot.body.data.nextSlotAt);
  } finally {
    prisma.user.findUnique = origFindUnique;
    prisma.user.update = origUpdate;
    mockRedis.get = async () => null;
  }
});

test("controller: discover skips without claiming slot when preferences are unset, and rotates when set", async () => {
  const origFindUnique = prisma.user.findUnique;
  const origAxiosPost = axios.post;

  let redisSetCalls = 0;
  let scraperCalls = [];
  try {
    prisma.user.findUnique = async () => ({ findLeadsPreferences: null });
    mockRedis.set = async () => {
      redisSetCalls += 1;
      return "OK";
    };
    mockRedis.del = async () => 1;
    axios.post = async (url, payload) => {
      scraperCalls.push({ url, payload });
      return { data: { job_id: "fast-1" } };
    };
    mockQueue.add = async () => ({ id: "bull-1" });

    // 1) Unset preferences -> 400 hint, slot NOT claimed, scraper NOT called
    await assert.rejects(
      () => callHandler(findCtrl.findLeads, { user: { id: 5 }, orgId: 1, body: { searchType: "discover" } }),
      (err) => err.statusCode === 400 && err.message === NO_PREFS_HINT
    );
    assert.equal(redisSetCalls, 0);
    assert.equal(scraperCalls.length, 0);

    // 2) With preferences -> uses rotated role + location, free default engine
    const slot = getSlot();
    prisma.user.findUnique = async () => ({
      findLeadsPreferences: {
        roles: ["Python Developer", "Full-stack Developer"],
        location: "Hyderabad",
        anchorSlot: slot.slotIndex,
      },
    });
    const okRes = await callHandler(findCtrl.findLeads, {
      user: { id: 5 },
      orgId: 1,
      body: { searchQuery: "ignored generic", searchType: "discover" },
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.data.jobId, "bull-1");
    assert.deepEqual(okRes.body.data.search, { role: "Python Developer", location: "Hyderabad" });
    assert.equal(scraperCalls.length, 1);
    assert.deepEqual(scraperCalls[0].payload, {
      query: "Python Developer",
      search_type: "discover",
      limit: 10,
      location: "Hyderabad",
    });

    // 3) Second run in same slot -> 429 with nextSearch
    mockRedis.set = async () => null;
    const rateLimited = await callHandler(findCtrl.findLeads, {
      user: { id: 5 },
      orgId: 1,
      body: { searchType: "discover" },
    });
    assert.equal(rateLimited.statusCode, 429);
    assert.equal(rateLimited.body.nextSearch.role, "Full-stack Developer");
    assert.equal(rateLimited.body.nextSearch.location, "Hyderabad");
  } finally {
    prisma.user.findUnique = origFindUnique;
    axios.post = origAxiosPost;
    mockRedis.set = async () => "OK";
  }
});

test("RBAC: unauthorized or VIEWER user is blocked from preferences/slot endpoints", () => {
  const guard = permit("OWNER", "ADMIN", "MEMBER");

  const unauthRes = mockRes();
  let nextCalled = false;
  guard({ user: null }, unauthRes, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(unauthRes.statusCode, 401);

  const viewerRes = mockRes();
  guard({ user: { id: 9, role: "VIEWER" } }, viewerRes, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(viewerRes.statusCode, 403);

  const memberRes = mockRes();
  guard({ user: { id: 10, role: "MEMBER" } }, memberRes, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});
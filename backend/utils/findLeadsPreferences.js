// Validation and slot-rotation helpers for per-user Auto Find Leads preferences.
const { AppError } = require("../middleware/errorHandler");
const { formatSlotTime } = require("./findLeadsSlots");

const MAX_ROLES = 5;
const MAX_ROLE_LENGTH = 60;
const MAX_LOCATION_LENGTH = 80;
const NO_PREFS_HINT = "Set the roles you want, then Discover will run automatically.";

// Allow normal tech punctuation (C++, C#, .NET, Node.js, Full-stack, UI/UX, R&D)
// while blocking control characters and HTML angle brackets.
const UNSAFE_CHARS_RE = /[\x00-\x1F\x7F<>]/;

const normalizeText = (value) => String(value).trim().replace(/\s+/g, " ");

const validateFindPreferences = (payload) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new AppError("Preferences payload must be an object.", 400);
  }

  const rawRoles = payload.roles;
  if (!Array.isArray(rawRoles)) {
    throw new AppError("roles must be an array of strings.", 400);
  }

  const roles = [];
  const seen = new Set();

  for (const entry of rawRoles) {
    if (typeof entry !== "string") {
      throw new AppError("Each role must be a text string.", 400);
    }
    const cleaned = normalizeText(entry);
    if (!cleaned) continue;
    if (UNSAFE_CHARS_RE.test(cleaned)) {
      throw new AppError("Roles cannot contain control characters or HTML brackets (< >).", 400);
    }
    if (cleaned.length > MAX_ROLE_LENGTH) {
      throw new AppError(`Each role must be ${MAX_ROLE_LENGTH} characters or fewer.`, 400);
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    roles.push(cleaned);
  }

  if (roles.length > MAX_ROLES) {
    throw new AppError(`You can save at most ${MAX_ROLES} roles.`, 400);
  }

  let location = "";
  if (payload.location !== undefined && payload.location !== null) {
    if (typeof payload.location !== "string") {
      throw new AppError("location must be a text string.", 400);
    }
    location = normalizeText(payload.location);
    if (UNSAFE_CHARS_RE.test(location)) {
      throw new AppError("Location cannot contain control characters or HTML brackets (< >).", 400);
    }
    if (location.length > MAX_LOCATION_LENGTH) {
      throw new AppError(`Location must be ${MAX_LOCATION_LENGTH} characters or fewer.`, 400);
    }
  }

  return { roles, location };
};

// Safely read preferences stored in User.findLeadsPreferences (tolerant of legacy/empty DB values).
const readSavedPreferences = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { roles: [], location: "", anchorSlot: 0 };
  }

  const seen = new Set();
  const roles = [];
  if (Array.isArray(raw.roles)) {
    for (const item of raw.roles) {
      if (typeof item !== "string") continue;
      const cleaned = normalizeText(item);
      if (!cleaned || UNSAFE_CHARS_RE.test(cleaned) || cleaned.length > MAX_ROLE_LENGTH) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      roles.push(cleaned);
      if (roles.length >= MAX_ROLES) break;
    }
  }

  let location = "";
  if (typeof raw.location === "string") {
    const cleaned = normalizeText(raw.location);
    if (!UNSAFE_CHARS_RE.test(cleaned) && cleaned.length <= MAX_LOCATION_LENGTH) {
      location = cleaned;
    }
  }

  const anchorSlot = Number.isInteger(raw.anchorSlot) ? raw.anchorSlot : 0;
  return { roles, location, anchorSlot };
};

// Pick exactly one role for the given monotonic slotIndex, rotating in saved order.
const pickRoleForSlot = (prefs, slotIndex) => {
  const roles = Array.isArray(prefs?.roles) ? prefs.roles : [];
  if (roles.length === 0) return null;
  const anchor = Number.isInteger(prefs?.anchorSlot) ? prefs.anchorSlot : 0;
  const delta = slotIndex - anchor;
  const idx = ((delta % roles.length) + roles.length) % roles.length;
  return roles[idx];
};

// Build the nextSearch object returned by GET /api/leads/find/slot and 429 responses.
const buildNextSearch = (prefs, slot, { canRun = false, nowMs = Date.now() } = {}) => {
  if (!prefs || !Array.isArray(prefs.roles) || prefs.roles.length === 0) {
    return null;
  }
  const targetSlotIndex = canRun ? slot.slotIndex : slot.slotIndex + 1;
  const role = pickRoleForSlot(prefs, targetSlotIndex);
  if (!role) return null;
  return {
    role,
    location: prefs.location || "",
    at: new Date(canRun ? nowMs : slot.nextSlotMs).toISOString(),
  };
};

const formatNextSearchLabel = (nextSearch, tz) => {
  if (!nextSearch || !nextSearch.role) return "";
  const where = nextSearch.location ? ` in ${nextSearch.location}` : "";
  const when = nextSearch.at ? ` at ${formatSlotTime(nextSearch.at, tz)}` : "";
  return `Next search: ${nextSearch.role}${where}${when}`;
};

module.exports = {
  MAX_ROLES,
  MAX_ROLE_LENGTH,
  MAX_LOCATION_LENGTH,
  NO_PREFS_HINT,
  validateFindPreferences,
  readSavedPreferences,
  pickRoleForSlot,
  buildNextSearch,
  formatNextSearchLabel,
};
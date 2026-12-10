// Find Leads "discover" slots: a user may start discovery once per slot.
// Slot length is FIND_LEADS_SLOT_MINUTES (default 30, must divide 1440 evenly, e.g. 15, 30, 60, 180).
// Slots are aligned to midnight in FIND_LEADS_TZ (default Asia/Kolkata): 12:00am, 12:30am, 1:00am, ...
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SLOT_MINUTES = 30;

const getSlotMinutes = () => {
  const n = Number(process.env.FIND_LEADS_SLOT_MINUTES);
  return Number.isInteger(n) && n >= 1 && n <= 1440 && 1440 % n === 0 ? n : DEFAULT_SLOT_MINUTES;
};

const getDefaultTz = () => process.env.FIND_LEADS_TZ || "Asia/Kolkata";

const localParts = (ms, tz) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t) => Number(parts.find((x) => x.type === t).value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
};

// Returns { slotStartMs, nextSlotMs, slotOfDay, slotIndex, tz } for the slot containing nowMs.
const getSlot = (nowMs = Date.now(), tz = getDefaultTz()) => {
  const q = localParts(nowMs, tz);
  const offsetMs =
    Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) -
    Math.floor(nowMs / 1000) * 1000;
  const slotMinutes = getSlotMinutes();
  const slotsPerDay = 1440 / slotMinutes;
  const slotOfDay = Math.floor((q.hour * 60 + q.minute) / slotMinutes);
  const dayStartMs = Date.UTC(q.year, q.month - 1, q.day) - offsetMs;
  const slotStartMs = dayStartMs + slotOfDay * slotMinutes * 60000;
  const nextSlotMs = slotStartMs + slotMinutes * 60000;
  const localDayNumber = Math.floor(Date.UTC(q.year, q.month - 1, q.day) / DAY_MS);
  const slotIndex = localDayNumber * slotsPerDay + slotOfDay;
  return { slotStartMs, nextSlotMs, slotOfDay, slotIndex, slotMinutes, tz };
};

const formatSlotTime = (msOrIso, tz = getDefaultTz()) =>
  new Date(msOrIso)
    .toLocaleTimeString("en-US", {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s+/g, " ")
    .trim();

module.exports = { getSlot, formatSlotTime, getSlotMinutes };
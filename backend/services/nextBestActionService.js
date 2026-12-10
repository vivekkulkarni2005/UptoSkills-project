const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const getNextBestAction = ({ latestReply, latestSent, now = new Date() }) => {
  const currentTime = new Date(now).getTime();

  if (!Number.isFinite(currentTime)) {
    throw new TypeError("now must be a valid date.");
  }

  const replyTime = latestReply
    ? new Date(latestReply.createdAt).getTime()
    : null;

  const sentTime = latestSent
    ? new Date(latestSent.createdAt).getTime()
    : null;

  const hasValidReply = Number.isFinite(replyTime);
  const hasValidSent = Number.isFinite(sentTime);

  // Only act on a reply if it is newer than the most recent sent email.
  if (hasValidReply && (!hasValidSent || replyTime >= sentTime)) {
    const analysis = latestReply.metadata?.replyIntelligence || {};
    const body = String(latestReply.metadata?.body || "");
    const intent = String(analysis.intent || "").toUpperCase();
    const sentiment = String(analysis.sentiment || "").toUpperCase();

    // An explicit rejection always takes priority over other wording.
    if (intent === "NOT_INTERESTED") {
      return {
        type: "STOP_OUTREACH",
        title: "Stop promotional outreach",
        suggestion:
          "The lead has indicated they are not interested. Respect their decision and stop promotional follow-ups.",
        reminderAt: null,
      };
    }

    // Detect a clear postponement without overriding an explicit rejection.
    const laterPattern =
      /\blater\b|\bnot right now\b|\bnot at the moment\b|\bnext week\b|\bnext month\b|\bcircle back\b|\bget back to you\b|\breach out (?:again )?later\b|\bat a later date\b/i;

    if (intent !== "MEETING_REQUEST" && laterPattern.test(body)) {
      const reminderAt = new Date(replyTime + SEVEN_DAYS_MS);

      return {
        type: "SET_REMINDER",
        title: "Set a reminder",
        suggestion:
          "The lead has asked to connect later. Consider following up in seven days.",
        reminderAt: reminderAt.toISOString(),
      };
    }

    if (intent === "OUT_OF_OFFICE") {
      const reminderAt = new Date(replyTime + SEVEN_DAYS_MS);

      return {
        type: "SET_REMINDER",
        title: "Follow up later",
        suggestion:
          "The lead appears to be out of office. Consider checking back in seven days.",
        reminderAt: reminderAt.toISOString(),
      };
    }

    if (
      intent === "MEETING_REQUEST" ||
      intent === "INTERESTED" ||
      sentiment === "POSITIVE"
    ) {
      return {
        type: "BOOK_CALL",
        title: "Suggest booking a call",
        suggestion:
          "The lead has shown positive interest. Reach out to arrange a call or meeting.",
        reminderAt: null,
      };
    }

    if (intent === "QUESTION") {
      return {
        type: "ANSWER_QUESTION",
        title: "Respond to the lead's question",
        suggestion:
          "The lead has asked a question. Send a clear response with the information they need.",
        reminderAt: null,
      };
    }

    return {
      type: "REVIEW_REPLY",
      title: "Review the latest reply",
      suggestion:
        "Review the lead's latest reply and decide on the appropriate next step.",
      reminderAt: null,
    };
  }

  // Suggest a follow-up only when the latest sent email is at least 3 days old.
  if (hasValidSent && currentTime - sentTime >= THREE_DAYS_MS) {
    return {
      type: "FOLLOW_UP",
      title: "Follow up with this lead",
      suggestion:
        "No reply has been recorded since the latest email, which was sent at least three days ago. Consider sending a follow-up.",
      reminderAt: null,
    };
  }

  return null;
};

module.exports = { getNextBestAction };

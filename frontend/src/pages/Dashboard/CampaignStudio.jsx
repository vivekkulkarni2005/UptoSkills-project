import React, { useEffect, useMemo, useState } from "react";
import { campaignService, tagService, savedSearchService } from "@/services";
import { UptoButton } from "@/components/UI/UptoHooks";
import {
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Users,
  BarChart3,
  X,
  Edit2,
  Check,
  Plus,
  Tag,
  Eye,
  Code2,
  Copy,
} from "lucide-react";
import { toast } from "sonner";

const statuses = [
  "new",
  "contacted",
  "qualified",
  "in_progress",
  "converted",
  "closed",
  "lost",
];

const GLASS_CARD =
  "rounded-2xl border border-white/60 bg-white/65 shadow-[0_8px_32px_rgba(15,23,42,0.08)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_8px_32px_rgba(0,0,0,0.35)]";

const inputClass =
  "w-full min-w-0 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-sm shadow-sm backdrop-blur-md outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:placeholder:text-slate-400";

const labelClass =
  "block text-xs font-semibold text-slate-700 dark:text-slate-200";

const getLocalOneMinuteAhead = () => {
  const date = new Date(Date.now() + 65 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const parseAudience = (raw) => {
  if (!raw || raw === "all") return { type: "all" };
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return { type: "all" };
    }
  }
  return raw;
};

const renderTemplateWithLead = (text, lead) => {
  if (!text) return "";
  const fullName = (lead?.name || "Alex Morgan").trim();
  const parts = fullName.split(/\s+/);
  const firstName = lead?.firstName || parts[0] || "Alex";
  const lastName = lead?.lastName || parts.slice(1).join(" ") || "Morgan";
  const companyName = lead?.companyName || lead?.company || "Acme Corp";
  const email = lead?.email || "alex@acmecorp.com";

  return text
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*last_name\s*\}\}/gi, lastName)
    .replace(/\{\{\s*full_name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*company_name\s*\}\}/gi, companyName)
    .replace(/\{\{\s*company\s*\}\}/gi, companyName)
    .replace(/\{\{\s*email\s*\}\}/gi, email);
};
function scoreDraftMail(subject = "", body = "") {
  const cleanSubject = String(subject ?? "").trim();
  const cleanBody = String(body ?? "").trim();

  if (!cleanSubject && !cleanBody) {
    return { score: 0, label: "Empty", reasons: ["Subject and body are empty"] };
  }

  let score = 40;
  const reasons = [];

  // 1. Subject line check (ideal: 20-60 chars)
  if (cleanSubject.length >= 15 && cleanSubject.length <= 65) {
    score += 15;
    reasons.push("Good subject length");
  } else if (cleanSubject.length > 0) {
    score += 7;
    reasons.push(cleanSubject.length < 15 ? "Subject is a bit short" : "Subject is a bit long");
  } else {
    reasons.push("Missing subject line");
  }

  // 2. Body word count check (ideal cold email: 45-140 words)
  const words = cleanBody.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  if (wordCount >= 40 && wordCount <= 150) {
    score += 20;
    reasons.push("Ideal email length");
  } else if (wordCount >= 20 && wordCount < 40) {
    score += 12;
    reasons.push("Slightly short body");
  } else if (wordCount > 150 && wordCount <= 220) {
    score += 10;
    reasons.push("Slightly lengthy body");
  } else if (wordCount > 0) {
    score += 4;
    reasons.push(wordCount < 20 ? "Body too short" : "Body too long");
  }

  // 3. Personalization check ({{name}}, {{companyName}}, or personalized greeting)
  const combined = `${cleanSubject} ${cleanBody}`;
  const hasPlaceholder = /\{\{\s*(name|firstName|company|companyName|role|title)\s*\}\}/i.test(combined);
  const hasGreeting = /\b(hi|hello|hey)\s+[a-zA-Z{]/i.test(cleanBody);
  if (hasPlaceholder || hasGreeting) {
    score += 12;
    reasons.push("Personalized greeting/tokens");
  } else {
    reasons.push("Add personalization");
  }

  // 4. Clear Call-to-Action / Question check
  const hasQuestionOrCta =
    /\?/.test(cleanBody) ||
    /\b(open to|quick chat|15[- ]min|schedule|connect|discuss|reply|let me know|thoughts)\b/i.test(cleanBody);
  if (hasQuestionOrCta) {
    score += 13;
    reasons.push("Clear call-to-action");
  } else {
    reasons.push("Add a clear question or CTA");
  }

  // 5. Spam trigger penalties
  const spamMatches = combined.match(
    /\b(free|guarantee|guaranteed|urgent|act now|winner|100%|buy now|click here|risk[- ]free)\b/gi
  );
  if (spamMatches && spamMatches.length > 0) {
    score -= Math.min(20, spamMatches.length * 7);
    reasons.push("Contains spam-trigger words");
  }

  // Excessive exclamation marks or ALL CAPS penalty
  const exclamations = (combined.match(/!/g) || []).length;
  if (exclamations > 2) {
    score -= 8;
    reasons.push("Too many exclamation marks");
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const label = finalScore >= 80 ? "Strong" : finalScore >= 60 ? "Good" : "Needs work";

  return { score: finalScore, label, reasons };
}

export default function CampaignStudio({ onClose, onSaved, initialData = null }) {
  const initAud = useMemo(
    () => parseAudience(initialData?.conditions?.audience || initialData?.audience),
    [initialData]
  );

  const initSteps = useMemo(() => {
    const rawSteps = initialData?.conditions?.steps || initialData?.steps || [];
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) return [];
    return rawSteps
      .filter((s) => s?.subject || s?.body)
      .map((s, idx) => ({
        id: `cloned-${idx + 1}`,
        subject: s.subject || "",
        body: s.body || "",
      }));
  }, [initialData]);

  const [step, setStep] = useState(0);
  const [name, setName] = useState(() =>
    initialData?.name ? `${initialData.name} (Copy)` : ""
  );
  const [type, setType] = useState(() => initAud.type || "all");
  const [status, setStatus] = useState(() => initAud.status || "new");
  const [min, setMin] = useState(() =>
    initAud.min !== undefined ? Number(initAud.min) : 40
  );
  const [max, setMax] = useState(() =>
    initAud.max !== undefined ? Number(initAud.max) : 100
  );
  const [tagId, setTagId] = useState(() =>
    initAud.tagId ? String(initAud.tagId) : ""
  );
  const [segmentId, setSegmentId] = useState(() =>
    initAud.savedSearchId ? String(initAud.savedSearchId) : ""
  );
  const [tags, setTags] = useState([]);
  const [tagsError, setTagsError] = useState("");
  const [segments, setSegments] = useState([]);

  // Inline tag creation state
  const [newTagName, setNewTagName] = useState("");
  const [creatingTag, setCreatingTag] = useState(false);

  const [schedule, setSchedule] = useState(() => getLocalOneMinuteAhead());

  const [tone, setTone] = useState("professional");
  const [goal, setGoal] = useState("replies");
  const [valueProp, setValueProp] = useState("");
  const [prompt, setPrompt] = useState("");
  const [variants, setVariants] = useState(() => initSteps);
  const [selectedVariant, setSelectedVariant] = useState(() =>
    initSteps[0]?.id ?? ""
  );
  const [usedFallbackDrafts, setUsedFallbackDrafts] = useState(false);
  const [previewLiveValues, setPreviewLiveValues] = useState(true);
  const [copyBusy, setCopyBusy] = useState(false);
  const [count, setCount] = useState(null);
  const [sample, setSample] = useState([]);
  const [busy, setBusy] = useState(false);

  // Draft Editing States
  const [editingDraftId, setEditingDraftId] = useState(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  useEffect(() => {
    let active = true;

    tagService
      .list()
      .then((a) => {
        if (!active) return;
        const loadedTags = Array.isArray(a)
          ? a
          : a?.tags || a?.items || a?.data || [];
        setTags(loadedTags);
        setTagsError("");
        if (loadedTags.length > 0 && !tagId) {
          setTagId(String(loadedTags[0].id));
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err?.message || "Failed to load tags.";
        setTagsError(msg);
        toast.error(`Could not load tags: ${msg}`);
      });

    savedSearchService
      .list({ resource: "leads" })
      .then((b) => {
        if (!active) return;
        setSegments(
          Array.isArray(b) ? b : b?.items || b?.savedSearches || b?.data || []
        );
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (step === 2 && (!schedule || new Date(schedule) <= new Date())) {
      setSchedule(getLocalOneMinuteAhead());
    }
  }, [step]);

  const handleCreateInlineTag = async () => {
    const trimmed = newTagName.trim();
    if (!trimmed) {
      toast.error("Enter a tag name first.");
      return;
    }

    const existing = tags.find(
      (t) => t.name?.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setTagId(String(existing.id));
      setNewTagName("");
      setCount(null);
      setSample([]);
      toast.info(`Tag "${existing.name}" already exists and is now selected.`);
      return;
    }

    setCreatingTag(true);
    try {
      const res = await tagService.create({ name: trimmed });
      const created = res?.tag ?? res?.data ?? res;
      if (!created?.id) {
        throw new Error("Tag created without an ID.");
      }
      setTags((prev) => [...prev, created]);
      setTagsError("");
      setTagId(String(created.id));
      setNewTagName("");
      setCount(null);
      setSample([]);
      toast.success(`Tag "${created.name || trimmed}" created and selected.`);
    } catch (err) {
      toast.error(err?.message || "Unable to create tag");
    } finally {
      setCreatingTag(false);
    }
  };

  const audience = useMemo(
    () =>
      type === "status"
        ? { type, status }
        : type === "score"
        ? { type, operator: "between", min: Number(min), max: Number(max) }
        : type === "tag"
        ? { type, tagId: Number(tagId) }
        : type === "segment"
        ? { type, savedSearchId: Number(segmentId) }
        : { type: "all" },
    [type, status, min, max, tagId, segmentId]
  );

  const audienceLabel =
    type === "all"
      ? "All Leads"
      : type === "status"
      ? "Status: " + status.replace("_", " ")
      : type === "score"
      ? "Lead score " + min + " – " + max
      : type === "tag"
      ? "Tag: " +
        (tags.find((t) => String(t.id) === String(tagId))?.name || "none selected")
      : "Saved segment: " +
        (segments.find((s) => String(s.id) === String(segmentId))?.name ||
          "none selected");

  const previewLead = sample[0] || {
    name: "Alex Morgan",
    companyName: "Acme Corp",
    email: "alex@acmecorp.com",
  };

  const chosenVariant = useMemo(
    () => variants.find((v) => v.id === selectedVariant) || variants[0] || null,
    [variants, selectedVariant]
  );

  const scan = async () => {
    if (type === "tag" && !tagId) {
      return toast.error(
        tags.length === 0
          ? "No tags exist yet. Create a tag below or choose All Leads."
          : "Select a tag first"
      );
    }
    if (type === "segment" && !segmentId) {
      return toast.error(
        segments.length === 0
          ? "No saved segments found. Choose another audience filter."
          : "Select a saved segment first"
      );
    }
    if (
      type === "score" &&
      (min === "" ||
        max === "" ||
        !Number.isFinite(Number(min)) ||
        !Number.isFinite(Number(max)) ||
        Number(min) < 0 ||
        Number(max) > 100 ||
        Number(min) > Number(max))
    ) {
      return toast.error("Choose a valid score range from 0 to 100");
    }

    setBusy(true);
    try {
      setCount(null);
      setSample([]);
      const result = await campaignService.previewAudience(audience);
      const preview = result?.data ?? result;
      const total = Number(preview?.count);
      const examples = preview?.sample;
      if (!Number.isFinite(total) || total < 0 || !Array.isArray(examples)) {
        throw new Error("The backend returned an invalid audience preview.");
      }
      setCount(total);
      setSample(examples);
      if (total === 0) {
        toast.warning("0 leads match this filter. Adjust your criteria or assign leads first.");
      } else {
        toast.success(`Audience preview updated: ${total} matching leads`);
      }
    } catch (e) {
      toast.error(e?.message || "Unable to preview audience");
    } finally {
      setBusy(false);
    }
  };

  const generateCopy = async () => {
    if (count === null || count === 0)
      return toast.error("Preview a non-empty audience before generating drafts.");
    setCopyBusy(true);
    try {
      const result = await campaignService.previewCopy({
        audience,
        campaignName: name.trim(),
        tone,
        goal,
        valueProp: valueProp.trim(),
        prompt: prompt.trim(),
      });
      const data = result?.data ?? result;
      if (!Array.isArray(data?.variants) || !data.variants.length) {
        throw new Error("The AI service returned no email drafts.");
      }
      setVariants(data.variants);
      setSelectedVariant(data.variants[0]?.id ?? "");
      setUsedFallbackDrafts(false);
      toast.success("AI drafts generated. Review them before scheduling.");
    } catch (e) {
      console.warn("AI generation delayed or timed out:", e);
      const fallbackDrafts = [
        {
          id: "draft-1",
          subject: `${name.trim() || "Growth Partnership"} - Quick inquiry`,
          body: `Hi {{first_name}},\n\nI was reviewing your company profile at {{company_name}} and wanted to connect.\n\n${
            valueProp.trim() ||
            "We provide high-impact automation tools to help teams scale outreach efficiently."
          }\n\nWould you be open to a quick 10-minute introduction this week?\n\nBest regards,\nSalesForge Team`,
        },
        {
          id: "draft-2",
          subject: `Streamlining operations at {{company_name}}`,
          body: `Hello {{first_name}},\n\nReaching out to see if you have explored ways to automate your outreach workflow.\n\n${
            prompt.trim() ||
            "Our platform helps accelerate growth with smart personalized tools."
          }\n\nLet me know if you would be open to a brief conversation.\n\nThanks,\nSalesForge Team`,
        },
      ];
      setVariants(fallbackDrafts);
      setSelectedVariant(fallbackDrafts[0].id);
      setUsedFallbackDrafts(true);
      toast.warning(
        "AI draft service is unavailable right now — loaded standard fallback templates instead. You can edit them below."
      );
    } finally {
      setCopyBusy(false);
    }
  };

  const startEditDraft = (e, v, index) => {
    e.stopPropagation();
    const draftId = v.id ?? index;
    setEditingDraftId(draftId);
    setEditSubject(v.subject || "");
    setEditBody(v.body || "");
  };

  const saveEditedDraft = (e, targetId) => {
    e.stopPropagation();
    setVariants((prev) =>
      prev.map((v, i) => {
        const currentId = v.id ?? i;
        if (currentId === targetId) {
          return { ...v, subject: editSubject, body: editBody };
        }
        return v;
      })
    );
    setEditingDraftId(null);
    toast.success("Draft updated successfully");
  };

  const cancelEditDraft = (e) => {
    e.stopPropagation();
    setEditingDraftId(null);
  };

  const save = async () => {
    if (!name.trim()) {
      setStep(0);
      return toast.error("Enter a campaign name first");
    }
    if (type === "tag" && !tagId) {
      setStep(0);
      return toast.error("Select or create a tag first");
    }
    if (type === "segment" && !segmentId) {
      setStep(0);
      return toast.error("Select a saved segment");
    }
    if (
      type === "score" &&
      (min === "" ||
        max === "" ||
        !Number.isFinite(Number(min)) ||
        !Number.isFinite(Number(max)) ||
        Number(min) < 0 ||
        Number(max) > 100 ||
        Number(min) > Number(max))
    ) {
      setStep(0);
      return toast.error("Choose a valid score range from 0 to 100");
    }

    if (count === null || count === 0) {
      setStep(0);
      return toast.error(
        "Scan an audience with at least 1 matching lead before saving."
      );
    }

    if (!variants || variants.length === 0) {
      setStep(1);
      return toast.error(
        "Please generate email drafts in Step 2 before saving the campaign."
      );
    }

    if (!schedule) {
      return toast.error("Choose a scheduled date & time");
    }
    if (new Date(schedule) <= new Date()) {
      return toast.error(
        "Choose a future schedule date and time (at least 1 minute ahead)"
      );
    }

    setBusy(true);
    try {
      await campaignService.create({
        name: name.trim(),
        description: [
          "Campaign goal: " + goal + ".",
          "Email tone: " + tone + ".",
          valueProp.trim() ? "Value proposition: " + valueProp.trim() + "." : "",
          prompt.trim() ? "Campaign owner direction: " + prompt.trim() + "." : "",
          usedFallbackDrafts
            ? "Outreach campaign using fallback email templates."
            : "Automated outreach campaign via Gemini AI.",
        ]
          .filter(Boolean)
          .join(" "),
        audience,
        schedule: new Date(schedule).toISOString(),
        type: "email",
        content: [{ type: "SEND_EMAIL" }],
        steps: [
          {
            day: 0,
            time: new Date(schedule).toTimeString().slice(0, 5),
            subject: chosenVariant?.subject,
            body: chosenVariant?.body,
          },
        ],
      });
      toast.success(
        usedFallbackDrafts
          ? `Campaign scheduled for ${count} matching leads using fallback template.`
          : `Campaign scheduled for ${count} matching leads. Gemini will personalize each email at send time.`
      );
      onSaved?.();
      onClose?.();
    } catch (e) {
      toast.error(e?.message || "Could not save campaign");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4 sm:p-6 overflow-y-auto">
      <div className="relative w-full max-w-4xl my-auto">
        {/* Floating Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute -top-3.5 -right-3.5 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-slate-900/90 text-slate-200 shadow-xl backdrop-blur-md transition-all duration-200 hover:bg-rose-600 hover:text-white hover:scale-110 focus:outline-none"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Glass Modal Window Container */}
        <div className="w-full h-[84vh] min-h-[580px] max-h-[840px] overflow-hidden rounded-3xl border border-white/50 bg-white/85 shadow-[0_24px_64px_rgba(15,23,42,0.22)] backdrop-blur-2xl dark:border-white/15 dark:bg-slate-900/80 dark:shadow-[0_24px_64px_rgba(0,0,0,0.65)] flex flex-col">
          {/* Header */}
          <header className="border-b border-slate-200/60 bg-white/40 px-6 sm:px-8 py-4 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.02] shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold tracking-[0.16em] text-teal-600 dark:text-teal-400">
                  SALESFORGE · CAMPAIGN STUDIO
                </p>
                <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {initialData ? "Duplicate campaign" : "Create campaign"}
                </h2>
              </div>
              {initialData && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300">
                  <Copy className="h-3.5 w-3.5" /> Cloned from "{initialData.name}"
                </span>
              )}
            </div>
          </header>

          {/* Body Content */}
          <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-6">
            {/* Inline Campaign Name & Input */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 max-w-2xl">
              <label className="text-sm font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0">
                Campaign name :
              </label>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Q1 Outreach"
              />
            </div>

            {/* Stepper Tabs */}
            <nav
              aria-label="Campaign setup steps"
              className="grid grid-cols-3 gap-3 w-full border-b border-slate-200/60 pb-5 dark:border-white/10"
            >
              {["1 · Audience", "2 · Personalization", "3 · Review"].map(
                (x, i) => (
                  <button
                    type="button"
                    key={x}
                    onClick={() => {
                      if (i > 0 && (count === null || count === 0)) {
                        toast.error(
                          count === 0
                            ? "At least 1 matching lead is required before continuing."
                            : "Preview the audience before continuing."
                        );
                        return;
                      }
                      setStep(i);
                    }}
                    className={
                      "w-full py-2.5 px-3 text-center rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 truncate " +
                      (step === i
                        ? "bg-gradient-to-r from-teal-600 to-teal-500 text-white shadow-lg shadow-teal-500/25 font-bold"
                        : "border border-white/50 bg-white/50 text-slate-700 backdrop-blur-md hover:bg-white/80 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/10")
                    }
                  >
                    {x}
                  </button>
                )
              )}
            </nav>

            {/* Step 0: Audience */}
            {step === 0 && (
              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" /> Define target
                  audience
                </h3>

                <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2">
                  <div className={`${GLASS_CARD} p-5 flex flex-col justify-between`}>
                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-800 dark:text-slate-100">
                        Audience criteria
                      </h4>
                      <div>
                        <label className={labelClass}>Audience</label>
                        <select
                          className={`${inputClass} mt-1`}
                          value={type}
                          onChange={(e) => {
                            setType(e.target.value);
                            setCount(null);
                            setSample([]);
                          }}
                        >
                          <option value="all">All Leads</option>
                          <option value="status">By Status</option>
                          <option value="tag">
                            By Tag ({tags.length} available)
                          </option>
                          <option value="segment">
                            By Saved Segment ({segments.length} available)
                          </option>
                          <option value="score">By Lead Score</option>
                        </select>
                      </div>

                      {type === "status" && (
                        <div>
                          <label className={labelClass}>Status</label>
                          <select
                            className={`${inputClass} mt-1`}
                            value={status}
                            onChange={(e) => {
                              setStatus(e.target.value);
                              setCount(null);
                              setSample([]);
                            }}
                          >
                            {statuses.map((s) => (
                              <option key={s} value={s}>
                                {s.replace("_", " ")}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {type === "tag" && (
                        <div className="space-y-2.5">
                          <div>
                            <label className={labelClass}>Tag</label>
                            <select
                              className={`${inputClass} mt-1`}
                              value={tagId}
                              onChange={(e) => {
                                setTagId(e.target.value);
                                setCount(null);
                                setSample([]);
                              }}
                            >
                              <option value="">
                                {tags.length === 0
                                  ? "No tags found — create one below"
                                  : "Choose tag"}
                              </option>
                              {tags.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                            {tagsError && (
                              <p className="mt-1 text-[11px] font-medium text-rose-500">
                                Could not load existing tags: {tagsError}
                              </p>
                            )}
                          </div>

                          {/* Inline Tag Creation */}
                          <div className="rounded-xl border border-white/60 bg-white/50 p-2.5 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.04]">
                            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              <Tag className="h-3 w-3 text-teal-600 dark:text-teal-400" /> Quick-create tag
                            </label>
                            <div className="mt-1.5 flex items-center gap-2">
                              <input
                                type="text"
                                className={`${inputClass} py-1.5 text-xs`}
                                value={newTagName}
                                onChange={(e) => setNewTagName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleCreateInlineTag();
                                  }
                                }}
                                placeholder="e.g. hr-outreach"
                              />
                              <button
                                type="button"
                                disabled={creatingTag}
                                onClick={handleCreateInlineTag}
                                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-700 disabled:opacity-50"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {creatingTag ? "Adding…" : "Add"}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {type === "segment" && (
                        <div>
                          <label className={labelClass}>Saved segment</label>
                          <select
                            className={`${inputClass} mt-1`}
                            value={segmentId}
                            onChange={(e) => {
                              setSegmentId(e.target.value);
                              setCount(null);
                              setSample([]);
                            }}
                          >
                            <option value="">
                              {segments.length === 0
                                ? "No saved segments available"
                                : "Choose segment"}
                            </option>
                            {segments.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {type === "score" && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className={labelClass}>Min score</label>
                            <input
                              className={`${inputClass} mt-1`}
                              type="number"
                              min="0"
                              max="100"
                              value={min}
                              onChange={(e) => {
                                setMin(e.target.value);
                                setCount(null);
                                setSample([]);
                              }}
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Max score</label>
                            <input
                              className={`${inputClass} mt-1`}
                              type="number"
                              min="0"
                              max="100"
                              value={max}
                              onChange={(e) => {
                                setMax(e.target.value);
                                setCount(null);
                                setSample([]);
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    <p className="pt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      Choose which leads should be included in this campaign.
                    </p>
                  </div>

                  <div className="rounded-2xl border border-teal-500/30 bg-white/65 p-5 shadow-[0_8px_32px_rgba(15,23,42,0.08)] backdrop-blur-xl dark:border-teal-400/20 dark:bg-white/[0.04] flex flex-col justify-between">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-500/15 text-teal-700 dark:text-teal-300">
                          <Users className="h-4 w-4" />
                        </div>
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Audience preview
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Check the matching leads
                          </p>
                        </div>
                      </div>

                      <p className="rounded-xl border border-white/50 bg-white/60 px-3 py-2 text-xs text-slate-700 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">
                        {audienceLabel}
                      </p>
                    </div>

                    <div className="pt-4">
                      <UptoButton
                        onClick={scan}
                        disabled={busy}
                        className="w-full sm:w-auto"
                      >
                        {busy ? "Scanning…" : "Scan & Preview"}
                      </UptoButton>
                    </div>
                  </div>
                </div>

                {count !== null && (
                  <div className={`${GLASS_CARD} w-full p-5 mt-4 space-y-3`}>
                    <div className="flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-white/10">
                      <div>
                        <span className="text-2xl font-bold text-slate-900 dark:text-white">
                          {count}
                        </span>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Matching leads from the current preview
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                          count > 0
                            ? "border-teal-500/20 bg-teal-500/10 text-teal-600 dark:text-teal-400"
                            : "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {count > 0 ? "Preview Verified" : "No Matching Leads"}
                      </span>
                    </div>

                    {sample.length > 0 ? (
                      <div className="max-h-48 space-y-2 overflow-y-auto pr-1 pt-1">
                        {sample.map((l) => (
                          <div
                            key={l.id}
                            className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white/60 dark:bg-white/[0.04] border border-white/60 dark:border-white/10 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {l.name || "Unnamed"}
                              </span>{" "}
                              <span className="text-slate-500 dark:text-slate-400">
                                · {l.companyName || "No company"}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-teal-600 dark:text-teal-400">
                              Score: {l.score ?? "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 py-1">
                        No individual lead details found for this selection.
                      </p>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Step 1: Personalization */}
            {step === 1 && (
              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" /> AI copy studio
                </h3>
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Set the direction only. Gemini generates draft variants that you can preview with real lead values and customize.
                </p>
                <div className="max-w-2xl">
                  <label className={labelClass}>Prompt or keywords</label>
                  <input
                    className={`${inputClass} mt-1`}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    maxLength={1000}
                    placeholder="e.g. introduce our CRM, highlight time savings, ask for a short meeting"
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  <div>
                    <label className={labelClass}>Tone</label>
                    <select
                      className={`${inputClass} mt-1`}
                      value={tone}
                      onChange={(e) => setTone(e.target.value)}
                    >
                      <option value="professional">Professional</option>
                      <option value="conversational">Conversational</option>
                      <option value="concise">Concise</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Goal</label>
                    <select
                      className={`${inputClass} mt-1`}
                      value={goal}
                      onChange={(e) => setGoal(e.target.value)}
                    >
                      <option value="replies">Get replies</option>
                      <option value="meetings">Book meetings</option>
                      <option value="awareness">Build awareness</option>
                      <option value="followup">Follow up</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Value proposition</label>
                    <input
                      className={`${inputClass} mt-1`}
                      value={valueProp}
                      onChange={(e) => setValueProp(e.target.value)}
                      placeholder="What value do you offer?"
                    />
                  </div>
                </div>

                <div className={`${GLASS_CARD} p-4 space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                        AI draft preview
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {previewLiveValues
                          ? `Live previewing as ${previewLead.name || "Sample Lead"} (${previewLead.companyName || "Acme Corp"})`
                          : "Showing raw template placeholders"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {variants.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewLiveValues((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/70 px-3 py-1.5 text-xs font-semibold text-slate-700 backdrop-blur-md transition hover:border-teal-500 hover:text-teal-600 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:text-teal-400"
                        >
                          {previewLiveValues ? (
                            <>
                              <Code2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                              Show Raw Placeholders
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                              Live Lead Preview
                            </>
                          )}
                        </button>
                      )}
                      <UptoButton onClick={generateCopy} disabled={copyBusy}>
                        {copyBusy ? "Generating…" : "Generate drafts"}
                      </UptoButton>
                    </div>
                  </div>

                  {usedFallbackDrafts && variants.length > 0 && (
                    <div className="rounded-xl border border-amber-300/80 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 backdrop-blur-md dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300">
                      AI generation is currently unavailable, so standard fallback templates were loaded. Review and customize them before scheduling.
                    </div>
                  )}

                  {variants.length > 0 && (
                    <div className="grid gap-3 md:grid-cols-2">
                      {variants.map((v, index) => {
                        const draftId = v.id ?? index;
                        const isEditing = editingDraftId === draftId;
                        const isSelected = selectedVariant === (v.id ?? "");

                        const renderedSubject = previewLiveValues
                          ? renderTemplateWithLead(v.subject, previewLead)
                          : v.subject;
                        const renderedBody = previewLiveValues
                          ? renderTemplateWithLead(v.body, previewLead)
                          : v.body;
                        const draftScore = isEditing
  ? scoreDraftMail(editSubject, editBody)
  : scoreDraftMail(v.subject, v.body);

const scoreBadgeClass =
  draftScore.score >= 80
    ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    : draftScore.score >= 60
    ? "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300"
    : "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300";


                        return (
                          <div
                            key={draftId}
                            onClick={() => {
                              if (!isEditing) setSelectedVariant(v.id ?? "");
                            }}
                            className={
                              "relative rounded-2xl border p-4 text-left transition backdrop-blur-md cursor-pointer " +
                              (isSelected
                                ? "border-teal-500 bg-teal-500/10 ring-2 ring-teal-500/20 dark:bg-teal-950/30"
                                : "border-white/60 bg-white/60 hover:border-teal-400/50 dark:border-white/10 dark:bg-white/[0.04]")
                            }
                          >
                            <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-white/10">
                              <span className="text-xs font-semibold text-teal-600 dark:text-teal-400">
                                Draft {index + 1}
                                {usedFallbackDrafts ? " (Fallback)" : ""}
                                {isSelected ? " · Selected" : ""}
                              </span>

                              <div className="flex items-center gap-1.5">
                                <span
  title={`${draftScore.label}: ${draftScore.reasons.join(" • ")}`}
  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${scoreBadgeClass}`}
>
  Score: {draftScore.score}/100
</span>

                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(e) => saveEditedDraft(e, draftId)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-teal-600 text-white hover:bg-teal-700"
                                    >
                                      <Check className="h-3 w-3" /> Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={cancelEditDraft}
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-200/80 text-slate-700 hover:bg-slate-300 dark:bg-white/10 dark:text-slate-200"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => startEditDraft(e, v, index)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium text-slate-600 hover:text-teal-600 dark:text-slate-300 dark:hover:text-teal-400 hover:bg-white/60 dark:hover:bg-white/10 transition-colors"
                                    title="Edit this draft"
                                  >
                                    <Edit2 className="h-3.5 w-3.5" /> Edit
                                  </button>
                                )}
                              </div>
                            </div>

                            {isEditing ? (
                              <div className="mt-3 space-y-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                    Subject
                                  </label>
                                  <input
                                    className={inputClass}
                                    value={editSubject}
                                    onChange={(e) => setEditSubject(e.target.value)}
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                    Body Template
                                  </label>
                                  <textarea
                                    rows={8}
                                    className={`${inputClass} resize-y text-xs font-normal leading-relaxed`}
                                    value={editBody}
                                    onChange={(e) => setEditBody(e.target.value)}
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="mt-2.5 space-y-2">
                                <p className="break-words text-sm font-semibold text-slate-900 dark:text-white">
                                  {renderedSubject}
                                </p>
                                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                  {renderedBody}
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Step 2: Review & Schedule */}
            {step === 2 && (
              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <BarChart3 className="h-4 w-4 text-teal-600 dark:text-teal-400" /> Review &
                  schedule
                </h3>
                <div className="grid gap-3 md:grid-cols-3">
                  <div className={`${GLASS_CARD} p-4`}>
                    <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                    <p className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white">
                      {count === null ? "Not scanned" : count}
                    </p>
                    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      Expected leads from preview.
                    </p>
                  </div>
                  <div className={`${GLASS_CARD} p-4`}>
                    <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                    <p className="mt-1.5 text-sm font-bold capitalize text-slate-900 dark:text-white">
                      {tone}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tone · goal: {goal}
                    </p>
                  </div>
                  <div className={`${GLASS_CARD} p-4`}>
                    <BarChart3 className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                    <p className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
                      Email Dispatch
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {usedFallbackDrafts ? "Fallback Template" : "Automated AI Delivery"}
                    </p>
                  </div>
                </div>

                <div className="max-w-xs">
                  <label className={labelClass}>Scheduled date & time</label>
                  <input
                    className={`${inputClass} mt-1`}
                    type="datetime-local"
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value)}
                  />
                </div>

                <div className={`${GLASS_CARD} p-4 text-xs space-y-1.5 text-slate-700 dark:text-slate-200`}>
                  <p>
                    <b>Audience:</b> {audienceLabel}
                  </p>
                  <p>
                    <b>AI direction:</b> {tone} tone · {goal}
                  </p>
                  <p>
                    <b>Drafts status:</b>{" "}
                    {variants.length > 0 ? (
                      <span
                        className={`font-semibold ${
                          usedFallbackDrafts
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }`}
                      >
                        {variants.length}{" "}
                        {usedFallbackDrafts ? "fallback template(s)" : "AI draft(s)"}{" "}
                        available
                        {selectedVariant ? " (1 selected)" : ""}
                      </span>
                    ) : (
                      <span className="text-rose-500 font-semibold">
                        Not generated yet
                      </span>
                    )}
                  </p>
                  <p>
                    <b>Schedule:</b> {schedule || "Not set"}
                  </p>
                </div>

                {/* Live Rendered Sample Email Card */}
                {chosenVariant && (
                  <div className={`${GLASS_CARD} p-4 space-y-2`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 pb-2 dark:border-white/10">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-600 dark:text-teal-400">
                        <Eye className="h-3.5 w-3.5" /> Live sample email preview
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        To: {previewLead.name || "Sample Lead"} ({previewLead.email || "alex@acmecorp.com"})
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Subject: {renderTemplateWithLead(chosenVariant.subject, previewLead)}
                    </p>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {renderTemplateWithLead(chosenVariant.body, previewLead)}
                    </p>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Footer */}
          <footer className="flex items-center justify-between border-t border-slate-200/60 bg-white/45 px-6 sm:px-8 py-4 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.02] shrink-0">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Step {step + 1} of 3
            </span>

            <div className="flex items-center gap-3">
              {step > 0 && (
                <UptoButton
                  type="button"
                  variant="secondary"
                  onClick={() => setStep(step - 1)}
                >
                  <ArrowLeft className="mr-1.5 inline h-3.5 w-3.5" /> Previous
                  step
                </UptoButton>
              )}

              {step < 2 ? (
                <UptoButton
                  onClick={() => {
                    if (step === 0 && (count === null || count === 0)) {
                      toast.error(
                        count === 0
                          ? "At least 1 matching lead is required before continuing."
                          : "Preview the audience before continuing."
                      );
                      return;
                    }
                    setStep(step + 1);
                  }}
                >
                  Next step <ArrowRight className="ml-1.5 inline h-3.5 w-3.5" />
                </UptoButton>
              ) : (
                <UptoButton disabled={busy} onClick={save}>
                  {busy ? "Saving…" : "Save scheduled campaign"}
                </UptoButton>
              )}
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
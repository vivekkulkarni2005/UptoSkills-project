"""Contact validation + scoring shared by linkedin_hr_scraper.py and main.py.

Rules come from Akshita's validator.py (format check, disposable domains, Indian
mobile rules, dummy numbers) so the scraper, the HR search and the exports all
agree on what a *usable* contact is.
"""
import os
import re
from typing import Dict, Tuple

NOT_DISCLOSED = "Not Disclosed"


DISPOSABLE_DOMAINS = {
    "10minutemail.com", "guerrillamail.com", "guerrillamail.biz", "mailinator.com",
    "tempmail.com", "yopmail.com", "throwawaymail.com", "getnada.com", "trashmail.com",
    "sharklasers.com", "maildrop.cc", "dispostable.com", "temp-mail.org",
}

GENERIC_EMAIL_NAMES = {
    "careers", "career", "jobs", "job", "hr", "info", "information",
    "contact", "hello", "general", "office", "admin", "mail", "team",
    "enquiry", "enquiries", "inquiry", "inquiries", "reception",

    "support", "help", "helpdesk", "service", "services",
    "care", "customercare", "wecare", "customer-care",

    "recruitment", "recruiter", "recruiting", "talent", "hiring",
    "apply", "sales", "marketing", "billing", "accounts", "account",
    "finance", "legal", "press", "media", "privacy", "partners",
    "partnership", "business", "abuse", "feedback",

    "noreply", "no-reply", "webmaster", "postmaster",
    "infodesk", "desk",
}

# HR mailboxes are accepted only when ACCEPT_HR_MAILBOX is enabled.
HR_ROLE_RE = re.compile(
    r"^(hr|careers?|jobs?|recruit[a-z]*|talent[a-z]*|hiring|people|humanresources)([._-][a-z0-9._-]+)?$"
)

DUMMY_NUMBERS = {
    "0000000000", "1111111111", "2222222222", "3333333333",
    "4444444444", "5555555555", "6666666666", "7777777777",
    "8888888888", "9999999999",
    "1234567890", "0987654321", "0123456789", "9876543210",
    "6000000000",
}


_LOCAL_RE = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+")
_LABEL_RE = re.compile(r"[A-Za-z0-9-]+")
# STD landline written with its area code split off, e.g. "080-4455-6677" or "(011) 2345 6789".
# Area codes starting with 9 do not exist, so "09876-543210" is still read as a mobile with a trunk 0.
_LANDLINE_RE = re.compile(r"^\(?0(?![09])\d{2,4}\)?[\s.-]+\d")


def is_blank(value) -> bool:
    return str(value if value is not None else "").strip().lower() in (
        "", "nan", "none", "null", "not disclosed", "not found", "n/a", "na", "-", "--", "unknown")


def is_generic_email_name(base: str) -> bool:
    """Match generic mailbox names and their dotted, underscored or hyphenated variants."""
    base = base.lower()
    return any(
        base == name or re.match(rf"^{re.escape(name)}([._-]|\d+$)", base)
        for name in GENERIC_EMAIL_NAMES
    )


def validate_email(value) -> str:
    """Missing | Invalid | Invalid (Disposable) | Generic | Valid"""
    if is_blank(value):
        return "Missing"

    email = str(value).strip()
    if len(email) > 254 or email.count("@") != 1 or re.search(r"\s", email):
        return "Invalid"

    local, domain = email.rsplit("@", 1)

    if not local or len(local) > 64 or not domain or "." not in domain:
        return "Invalid"

    if not _LOCAL_RE.fullmatch(local):
        return "Invalid"

    if local.startswith(".") or local.endswith(".") or ".." in local:
        return "Invalid"

    if not domain.isascii():  # internationalised domain (café-example.fr): check its punycode form
        try:
            domain = domain.encode("idna").decode("ascii")
        except UnicodeError:
            return "Invalid"

    labels = domain.split(".")
    if any(
        not label or len(label) > 63 or label.startswith("-")
        or label.endswith("-") or not _LABEL_RE.fullmatch(label)
        for label in labels
    ):
        return "Invalid"

    if labels[-1].isdigit() or len(labels[-1]) < 2:
        return "Invalid"

    if domain.lower() in DISPOSABLE_DOMAINS:
        return "Invalid (Disposable)"

    base = local.split("+")[0].lower()

    if HR_ROLE_RE.match(base):
        return "Valid" if accept_hr_mailbox() else "Generic"

    if is_generic_email_name(base):
        return "Generic"

    return "Valid"


def accept_hr_mailbox() -> bool:
    return os.environ.get("ACCEPT_HR_MAILBOX", "0").strip().lower() in (
        "1", "true", "yes", "on"
    )


def email_kind(value) -> str:
    """personal | hr_mailbox | generic | ''."""
    status = validate_email(value)

    if status in ("Missing", "Invalid", "Invalid (Disposable)"):
        return ""

    base = str(value).strip().rsplit("@", 1)[0].split("+")[0].lower()

    if HR_ROLE_RE.match(base):
        return "hr_mailbox"
    return "generic" if is_generic_email_name(base) else "personal"


def validate_phone(value) -> Tuple[str, str]:
    """(status, +91XXXXXXXXXX)."""
    if is_blank(value):
        return "Missing", ""

    if isinstance(value, float) and value == int(value):
        raw = str(int(value))
    else:
        raw = str(value).strip()

    if re.fullmatch(r"\d+\.0+", raw):  # Excel / pandas wrote the number as "9812345678.0"
        raw = raw.split(".")[0]

    if _LANDLINE_RE.match(raw):
        return "Invalid", ""  # a landline is not a mobile

    digits = re.sub(r"\D", "", raw)

    if digits.startswith("0091"):
        digits = digits[4:]
    elif digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith("0") and len(digits) == 11:
        digits = digits[1:]

    repeated_digits = len(digits) == 10 and len(set(digits)) == 1
    repeated_halves = len(digits) == 10 and digits[:5] == digits[5:]

    if digits in DUMMY_NUMBERS or repeated_digits or repeated_halves:
        return "Invalid (Dummy)", ""

    if len(digits) != 10 or digits[0] not in "6789":
        return "Invalid", ""

    return "Valid", "+91" + digits


def phone_identity(value) -> str:
    """+91 number to use when matching duplicates; '' unless the phone is Valid.

    Dummy and invalid numbers must never make two different people look like duplicates.
    """
    status, normalized = validate_phone(value)
    return normalized if status == "Valid" else ""


def email_identity(value) -> str:
    """Lower-cased email to use when matching duplicates; '' unless the email is Valid.

    AARAV.MEHTA@NORTHSTAR.IO and aarav.mehta@northstar.io are the same person.
    """
    return str(value).strip().lower() if validate_email(value) == "Valid" else ""


def lead_dedupe_key(lead: Dict) -> str:
    """Key for dropping duplicate leads: email, else a Valid mobile, else job URL, else company.

    "Not Disclosed" is never a key (it used to make every lead without an email look like ONE lead),
    and dummy phone numbers never match, so two different people are not merged by accident.
    """
    email = lead.get("HR EMAIL")
    if not is_blank(email):
        return "email:" + str(email).strip().lower()
    phone = phone_identity(lead.get("HR PHONE"))
    if phone:
        return "phone:" + phone
    url = lead.get("JOB URL")
    if not is_blank(url):
        return "url:" + str(url).strip().lower()
    company = lead.get("COMPANY")
    return "" if is_blank(company) else "company:" + str(company).strip().lower()


def verification_label(email: str, email_status: str, matched_hr: bool) -> str:
    """Text the CRM controller understands (it skips 'generic email' and 'Not Disclosed')."""
    if email_status == "Valid" and email_kind(email) == "hr_mailbox":
        return "Unverified (HR mailbox)"
    if email_status == "Valid":
        return "Unverified (HR data matched)" if matched_hr else "Unverified"
    if email_status == "Generic":
        return "Unverified (generic email)"
    if email_status.startswith("Invalid"):
        return "Not Disclosed (" + email_status.lower() + ")"
    return NOT_DISCLOSED


DEFAULT_CUTOFFS = (70, 40)  # (high_cut, low_cut) used when a batch is too small to adapt


def batch_cutoffs(scores) -> Tuple[int, int]:
    """Score cutoffs that adapt to one uploaded batch. Returns (high_cut, low_cut).

    high_cut = 70th percentile of the batch, clamped to 60-80
    low_cut  = 30th percentile of the batch, clamped to 30-50
    Fewer than 5 scores -> the fixed defaults (70, 40).
    """
    vals = sorted(int(s) for s in scores if isinstance(s, (int, float)))
    if len(vals) < 5:
        return DEFAULT_CUTOFFS

    def pct(p):
        return vals[min(len(vals) - 1, int(round((len(vals) - 1) * p)))]

    return max(60, min(80, pct(0.70))), max(30, min(50, pct(0.30)))


def lead_confidence(lead: Dict, score=None, cutoffs=None) -> tuple:
    """How sure we are that this lead can be reached.

    Contact quality sets the level (email / name / phone). When a score is given it can only
    LOWER that level, never raise it:
        score >= high_cut          -> level kept
        low_cut <= score < high_cut -> capped at "medium"
        score <  low_cut           -> "weak" (shown as Low)
    A phone-only ("low") or unusable ("none") lead is never changed by the score.
    """
    level, why = _contact_confidence(lead)
    if score is None or level in ("none", "low"):
        return level, why
    try:
        score = float(score)
    except (TypeError, ValueError):
        return level, why
    high_cut, low_cut = cutoffs or DEFAULT_CUTOFFS
    if score < low_cut:
        return "weak", f"Contact looks usable but the lead score is only {score:.0f} (below {low_cut}). {why}"
    if score < high_cut and level == "high":
        return "medium", f"Score {score:.0f} is below {high_cut}, so confidence is capped at Medium. {why}"
    return level, why


# Each level keeps its own band, so the number never disagrees with the badge it sits next to.
CONFIDENCE_BANDS = {"high": (75, 100), "medium": (50, 74), "weak": (25, 49), "low": (10, 24), "none": (0, 0)}


def confidence_score(lead: Dict, level=None, score=None) -> int:
    """0-100 version of lead_confidence. Built only from facts we have:
        valid personal email 50 (published HR mailbox 35) + named contact 20 + valid mobile 15
        + matched by URL (not company only) 10 + up to 5 from the lead score (when given) = 0-100.
    That number is then placed inside the level's band (High 75-100, Medium 50-74, ...), in proportion,
    so two leads of the same level still differ, and the number never disagrees with the badge.
    """
    if level is None:
        level, _ = lead_confidence(lead, score=score)
    lo, hi = CONFIDENCE_BANDS.get(level, (0, 0))
    if hi == 0:
        return 0
    email_status = validate_email(lead.get("HR EMAIL"))
    kind = email_kind(lead.get("HR EMAIL")) if email_status == "Valid" else ""
    points = 50 if kind == "personal" else 35 if kind == "hr_mailbox" else 0
    name = str(lead.get("HR NAME") or "").strip()
    if not is_blank(name) and not name.upper().startswith(("HR —", "HR -", "HR –")):  # "HR — Company" is a placeholder
        points += 20
    if validate_phone(lead.get("HR PHONE"))[0] == "Valid":
        points += 15
    if kind and lead.get("HR MATCH") != "company":
        points += 10
    try:
        points += min(5, max(0.0, float(score)) / 20)
    except (TypeError, ValueError):
        pass
    return int(round(lo + (hi - lo) * max(0.0, min(100.0, points)) / 100))


def _contact_confidence(lead: Dict) -> tuple:
    email_status = validate_email(lead.get("HR EMAIL"))
    kind = email_kind(lead.get("HR EMAIL")) if email_status == "Valid" else ""
    named = not is_blank(lead.get("HR NAME"))
    phone_ok = validate_phone(lead.get("HR PHONE"))[0] == "Valid"

    if kind == "personal" and named:
        level, why = "high", "Personal email and a named HR contact"
        if lead.get("HR MATCH") == "company":
            level, why = "medium", "Personal email and named HR contact, matched by company only"
        return level, why
    if kind == "personal":
        return "medium", "Personal email, HR name not known"
    if kind == "hr_mailbox":
        return "medium", "Published HR mailbox (hr@ / careers@), not a named person"
    if phone_ok:
        return "low", "Valid mobile only: usable for follow-up calls, not for the CRM"
    return "none", "No usable email or mobile"


def score_lead(lead: Dict) -> int:
    """0-100. Contact quality dominates: a lead nobody can reach is not a good lead."""
    score = 0
    if not is_blank(lead.get("COMPANY")):
        score += 10
    if not is_blank(lead.get("JOB TITLE")):
        score += 10
    if not is_blank(lead.get("AREA / LOCATION")):
        score += 5
    if len(str(lead.get("FULL DESCRIPTION") or "")) >= 200:
        score += 10
    if not is_blank(lead.get("HR NAME")):
        score += 10
    if validate_email(lead.get("HR EMAIL")) == "Valid":
        score += 35
    # Generic mailbox emails receive zero email-quality points.

    if validate_phone(lead.get("HR PHONE"))[0] == "Valid":
        score += 20
    # HR contact found only by company name (not this exact job) is less certain.
    if lead.get("HR MATCH") == "company":
        return min(score, 90)
    return min(score, 100)

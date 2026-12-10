"""Edge-case tests for lead_validation: confidence bands, phone and email matrices.

Run:  python test_lead_validation_edge.py      (from the scraper folder)
The phone and email cases live in samples/*.csv so new cases are added as rows, not code.
"""
import csv
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
os.environ.pop("ACCEPT_HR_MAILBOX", None)  # default behaviour: hr@ / careers@ are generic

import lead_validation as v  # noqa: E402


def _rows(name):
    with open(os.path.join(HERE, "samples", name), encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def band_of(n):
    for level, (lo, hi) in v.CONFIDENCE_BANDS.items():
        if hi and lo <= n <= hi:
            return level
    return None


def test_bands_do_not_overlap():
    bands = sorted((lo, hi, lvl) for lvl, (lo, hi) in v.CONFIDENCE_BANDS.items() if hi)
    for (lo1, hi1, a), (lo2, hi2, b) in zip(bands, bands[1:]):
        assert hi1 < lo2, f"bands overlap: {a} {lo1}-{hi1} and {b} {lo2}-{hi2}"


def test_band_boundaries():
    expected = {10: "low", 24: "low", 25: "weak", 49: "weak", 50: "medium", 74: "medium", 75: "high", 100: "high"}
    for n, level in expected.items():
        assert band_of(n) == level, f"{n} should be {level}, got {band_of(n)}"


def test_number_agrees_with_badge():
    personal = {"HR EMAIL": "a.person@acme.io", "HR NAME": "A Person", "HR PHONE": "9812345678"}
    cases = {
        "high": (personal, 90),
        "medium": ({**personal, "HR MATCH": "company"}, 90),
        "weak": (personal, 30),
        "low": ({"HR EMAIL": "", "HR NAME": "", "HR PHONE": "9812345678"}, None),
    }
    for level, (lead, score) in cases.items():
        got, _ = v.lead_confidence(lead, score=score)
        assert got == level, f"{level}: lead_confidence gave {got}"
        n = v.confidence_score(lead, score=score)
        assert band_of(n) == level, f"{level}: number {n} sits in band '{band_of(n)}'"
    none_lead = {"HR EMAIL": "", "HR NAME": "", "HR PHONE": ""}
    assert v.lead_confidence(none_lead)[0] == "none" and v.confidence_score(none_lead) == 0


def test_phone_matrix():
    for r in _rows("phone_matrix.csv"):
        status, phone = v.validate_phone(r["input"])
        assert (status, phone) == (r["expected_status"], r["expected_phone"]), (
            f"{r['case']!r}: {r['input']!r} -> {(status, phone)}, expected {(r['expected_status'], r['expected_phone'])}")


def test_email_matrix():
    for r in _rows("email_matrix.csv"):
        got = v.validate_email(r["input"])
        assert got == r["expected_status"], f"{r['case']!r}: {r['input']!r} -> {got}, expected {r['expected_status']}"


def test_hr_mailbox_switch_on():
    os.environ["ACCEPT_HR_MAILBOX"] = "1"
    try:
        assert v.validate_email("hr@silverline.co") == "Valid"
        assert v.validate_email("info@meridianworks.com") == "Generic"
    finally:
        os.environ.pop("ACCEPT_HR_MAILBOX", None)


def test_phone_identity_ignores_dummy_numbers():
    # Kabir Rao and Aarav Mehta share the dummy 9876543210: they must not look like duplicates.
    assert v.phone_identity("+91 98765 43210") == ""
    assert v.phone_identity("9876543210") == ""
    assert v.phone_identity("0000000000") == ""
    assert v.phone_identity("+91 98123 45678") == v.phone_identity("09812345678") == "+919812345678"


def test_email_identity_matches_case_and_ignores_unusable():
    assert v.email_identity("AARAV.MEHTA@NORTHSTAR.IO") == v.email_identity(" aarav.mehta@northstar.io ")
    assert v.email_identity("aarav.mehta@northstar.io") == "aarav.mehta@northstar.io"
    for bad in ("info@meridianworks.com", "leena@@marigold.com", "someone@mailinator.com", ""):
        assert v.email_identity(bad) == "", bad


def test_dedupe_key_does_not_merge_leads_without_email():
    # Before: every lead whose HR EMAIL was "Not Disclosed" got the same key and only the first survived.
    a = {"HR EMAIL": "Not Disclosed", "HR PHONE": "+91 98123 45678", "COMPANY": "Acme"}
    b = {"HR EMAIL": "Not Disclosed", "HR PHONE": "+91 97654 32109", "COMPANY": "Beta"}
    c = {"HR EMAIL": "", "HR PHONE": "Not Disclosed", "JOB URL": "https://x.io/j/1", "COMPANY": "Gamma"}
    d = {"HR EMAIL": "Not Disclosed", "HR PHONE": "Not Disclosed", "JOB URL": "Not Disclosed", "COMPANY": "Delta"}
    keys = [v.lead_dedupe_key(x) for x in (a, b, c, d)]
    assert len(set(keys)) == 4 and all(keys), keys


def test_dedupe_key_matches_real_duplicates():
    a = {"HR EMAIL": "AARAV.MEHTA@northstar.io", "HR PHONE": "9812345678"}
    b = {"HR EMAIL": " aarav.mehta@northstar.io ", "HR PHONE": "9000000000"}
    assert v.lead_dedupe_key(a) == v.lead_dedupe_key(b)
    p1 = {"HR EMAIL": "", "HR PHONE": "+91 98123 45678"}
    p2 = {"HR EMAIL": "Not Disclosed", "HR PHONE": "098123 45678"}
    assert v.lead_dedupe_key(p1) == v.lead_dedupe_key(p2)


def test_dedupe_key_never_matches_on_dummy_phone():
    kabir = {"HR EMAIL": "", "HR PHONE": "9876543210", "COMPANY": "Vertex Labs"}
    aarav = {"HR EMAIL": "", "HR PHONE": "+91 98765 43210", "COMPANY": "Northstar Analytics"}
    assert v.lead_dedupe_key(kabir) != v.lead_dedupe_key(aarav)
    assert v.lead_dedupe_key({"HR EMAIL": "", "HR PHONE": "", "COMPANY": ""}) == ""


TESTS = [t for n, t in sorted(globals().items()) if n.startswith("test_") and callable(t)]

if __name__ == "__main__":
    failed = 0
    for t in TESTS:
        try:
            t()
            print(f"[PASS] {t.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"[FAIL] {t.__name__}: {e}")
    print(f"\nRESULT: {len(TESTS) - failed}/{len(TESTS)} passed; {failed} failed")
    sys.exit(1 if failed else 0)

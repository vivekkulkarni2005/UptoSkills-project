"""Duplicate-detection regression tests for the intelligent tool (tools/leadscore-termux/app.py).

Run:  python test_leadscore_dedupe.py      (from the scraper folder)
Needs no internet: the duplicate verdict does not depend on the DNS/MX check.
"""
import importlib.util
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOL = Path(os.environ.get("LEADSCORE_DIR") or HERE.parent / "tools" / "leadscore-termux") / "app.py"
os.environ.setdefault("LEADSCORE_DATA_DIR", tempfile.mkdtemp(prefix="leadscore-dedupe-"))

spec = importlib.util.spec_from_file_location("leadscore_app", TOOL)
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


def classes(records):
    out = tool.evaluate_leads(records, "any", persist=False, filename="test")
    return [r["lead_class"] for r in out["results"]]


def rec(name, email, phone, company):
    return {"HR Name": name, "HR Email": email, "Mobile NO:": phone, "Company": company, "Job Title": "Manager"}


def test_dummy_phone_does_not_make_two_people_duplicates():
    # Kabir Rao / Aarav Mehta from the 36-record stress test: both carry the placeholder 9876543210.
    got = classes([
        rec("Aarav Mehta", "aarav.mehta@northstar.io", "+91 98765 43210", "Northstar Analytics"),
        rec("Kabir Rao", "kabir.rao@vertexlabs.ai", "9876543210", "Vertex Labs"),
    ])
    assert "Duplicate" not in got, got


def test_real_shared_phone_is_still_a_duplicate():
    got = classes([
        rec("Anita Roy", "anita.roy@acme.io", "+91 98123 45678", "Acme"),
        rec("Bharat Nair", "bharat.nair@beta.io", "09812345678", "Beta"),
    ])
    assert got[1] == "Duplicate", got


def test_same_email_in_any_case_is_still_a_duplicate():
    got = classes([
        rec("Aarav Mehta", "aarav.mehta@northstar.io", "", "Northstar Analytics"),
        rec("AARAV MEHTA", "AARAV.MEHTA@NORTHSTAR.IO", "", "Northstar Analytics"),
    ])
    assert got[1] == "Duplicate", got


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

"""Offline tests for streaming "Discover new" (no internet, no browser, no HR data file needed).
Run: python test_discover_streaming.py
"""
import os
import sys
import tempfile
import threading
import time

os.environ.setdefault("ENABLE_OSM", "0")  # tests never touch the network
os.environ["INTELLIGENT_FILTER"] = "off"  # the tool itself is tested in test_scraper.py; here we test streaming
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("SCRAPER_OUTPUT_DIR", tempfile.mkdtemp())

import company_discovery as cd  # noqa: E402
import discovery_stream as ds  # noqa: E402
import linkedin_hr_scraper as m  # noqa: E402

passed = total = 0


def check(name, cond):
    global passed, total
    total += 1
    passed += bool(cond)
    print(("[PASS] " if cond else "[FAIL] ") + name)


ND = m.NOT_DISCLOSED


def lead(company, email=ND, phone=ND, url=None):
    return {"COMPANY": company, "JOB TITLE": "Dev", "HR EMAIL": email, "HR PHONE": phone,
            "HR CONTACT": email, "JOB URL": url or f"https://l/{company}", "SCORE": 60}


# ---- discovery_queries ------------------------------------------------------------------
os.environ.pop("DISCOVERY_QUERIES", None)
check("a typed query is searched as typed", ds.discovery_queries("Python Developer in Pune") == ["Python Developer in Pune"])
many = ds.discovery_queries("*", "Software Developer")
check("empty / * / all search several keywords, default first, no duplicates",
      len(many) >= 5 and many[0] == "Software Developer" and len(many) == len(set(many))
      and ds.discovery_queries("", "x")[0] == "x" and ds.discovery_queries("all", "x") == ds.discovery_queries("*", "x"))
os.environ["DISCOVERY_QUERIES"] = "A, B ,,C"
check("DISCOVERY_QUERIES env overrides the list", ds.discovery_queries("*") == ["A", "B", "C"])
os.environ.pop("DISCOVERY_QUERIES")

# ---- LeadSink ---------------------------------------------------------------------------
res = []
sink = ds.LeadSink(res, "any")
check("sink keeps a new lead", sink.add(lead("Alpha", "a.b@alpha.com")) and len(res) == 1 and len(sink) == 1)
check("sink skips a duplicate (same email)", not sink.add(lead("Alpha Two", "A.B@alpha.com")) and len(res) == 1 and sink.stats["duplicate"] == 1)
check("sink keeps a different lead", sink.add(lead("Beta", "c.d@beta.com")) and len(res) == 2)
check("sink ignores junk", not sink.add(None) and not sink.add("x") and len(res) == 2)

only_even = lambda leads, mode: ([l for l in leads if l["COMPANY"] != "Bad"], "removed 1")  # noqa: E731
res2 = []
s2 = ds.LeadSink(res2, "email", filter_fn=only_even)
s2.add(lead("Good", "g@good.com"))
check("sink drops what the filter rejects and counts it", not s2.add(lead("Bad", "b@bad.com")) and len(res2) == 1 and s2.stats["removed"] == 1 and s2.removed_notes == ["removed 1"])


def boom(leads, mode):
    raise RuntimeError("tool crashed")


res3 = []
check("a crashing filter keeps the lead instead of losing it", ds.LeadSink(res3, "any", filter_fn=boom).add(lead("C", "c@c.com")) and len(res3) == 1)
s4 = ds.LeadSink([], "any")
s4.close()
check("a closed sink ignores late leads", not s4.add(lead("Late", "l@l.com")))

res5 = []
s5 = ds.LeadSink(res5, "any")
threads = [threading.Thread(target=lambda i=i: s5.add(lead(f"Co{i % 20}", f"p{i % 20}@co.com"))) for i in range(100)]
[t.start() for t in threads]
[t.join() for t in threads]
check("sink is thread safe: 100 concurrent adds of 20 distinct leads keep exactly 20", len(res5) == 20)
check("has_contact: email or phone counts, Not Disclosed does not",
      ds.has_contact(lead("A", "a@a.com")) and ds.has_contact(lead("A", phone="+919876501234")) and not ds.has_contact(lead("A")))

# ---- company_discovery.discover streams -------------------------------------------------
sites = {
    "https://www.alphatech.com": "<title>AlphaTech</title>",
    "https://www.alphatech.com/contact": "mail <a href='mailto:ravi.kumar@alphatech.com'>x</a>",
    "https://www.betalabs.com": "<title>BetaLabs</title>",
    "https://www.betalabs.com/contact": "call +91 98765 01234",
}
fake_site = lambda url: sites.get(url, "")  # noqa: E731
jobs_in = [lead("AlphaTech"), lead("BetaLabs"), lead("Ghost Corp")]
got = []
found, st = cd.discover(jobs_in, 20, fake_site, pause=0, on_lead=got.append)
check("discover(on_lead) streams every discovered lead and still returns them all",
      len(got) == 2 and len(found) == 2 and {l["COMPANY"] for l in got} == {"AlphaTech", "BetaLabs"} and st["discovered"] == 2)
found2, st2 = cd.discover(jobs_in, 20, fake_site, pause=0)
check("discover() without on_lead behaves as before (same leads, same stats)", {l["COMPANY"] for l in found2} == {"AlphaTech", "BetaLabs"} and st2 == st)


def bad_consumer(_lead):
    raise ValueError("consumer bug")


found3, _ = cd.discover(jobs_in, 20, fake_site, pause=0, on_lead=bad_consumer)
check("a failing consumer does not stop the crawl", len(found3) == 2)

# ---- run_master_job_army streams --------------------------------------------------------
def card(job_id, title, company, loc):
    return (f'<li><div class="base-card"><a class="base-card__full-link" '
            f'href="https://in.linkedin.com/jobs/view/{title.lower().replace(" ", "-")}-at-{company.lower().replace(" ", "-")}-{job_id}?trk=x">'
            f'</a><h3 class="base-search-card__title">{title}</h3><h4 class="base-search-card__subtitle">{company}</h4>'
            f'<span class="job-search-card__location">{loc}</span><time datetime="2026-11-01">x</time></div></li>')


LONG = "Build services in Python and cloud. " * 12
PAGE = "<ul>" + card(1000000001, "Python Developer", "Alpha Co", "Pune") + card(1000000002, "Data Analyst", "Beta Co", "Pune") \
    + card(1000000003, "Web Developer", "Gamma Co", "Pune") + card(1000000004, "QA", "Old Co", "Pune") + "</ul>"
POSTS = {"1000000001": LONG, "1000000002": LONG, "1000000003": LONG, "1000000004": "This job is no longer accepting applications"}


def fake_fetch(url):
    if "seeMoreJobPostings" in url:
        return PAGE if "start=0" in url else ""
    for jid, body in POSTS.items():
        if url.endswith(jid):
            return f'<div class="show-more-less-html__markup">{body}</div>'
    return ""


EMPTY_IDX = {"by_url": {}, "by_company_job": {}, "by_company": {}, "count": 0}
streamed = []
returned = m.run_master_job_army("Python", limit=None, fetch=fake_fetch, hr_index=EMPTY_IDX, use_browser_fallback=False,
                                 pause=0, time_budget=30, on_lead=streamed.append)
check("run_master_job_army(on_lead) streams each valid lead, expired ones are not streamed",
      {l["COMPANY"] for l in streamed} == {"Alpha Co", "Beta Co", "Gamma Co"} and len(streamed) == 3)
check("streamed leads carry score + confidence, and the full list is still returned",
      all("SCORE" in l and "CONFIDENCE" in l and "CONFIDENCE_SCORE" in l for l in streamed) and len(returned) == 3)
plain = m.run_master_job_army("Python", limit=None, fetch=fake_fetch, hr_index=EMPTY_IDX, use_browser_fallback=False, pause=0)
check("without on_lead the result is unchanged", {l["COMPANY"] for l in plain} == {"Alpha Co", "Beta Co", "Gamma Co"})


def failing(_lead):
    raise RuntimeError("consumer bug")


check("a failing on_lead does not break the search",
      len(m.run_master_job_army("Python", limit=None, fetch=fake_fetch, hr_index=EMPTY_IDX, use_browser_fallback=False,
                                pause=0, time_budget=30, on_lead=failing)) == 3)

# ---- main.py: the streaming job and the ?since= API --------------------------------------
try:
    import main
except ImportError as e:  # fastapi is not installed in this environment
    print(f"SKIP main.py tests: {e}")
    print(f"\nRESULT: {passed}/{total} passed; {total - passed} failed")
    sys.exit(0 if passed == total else 1)


class Req:
    def __init__(self, q="*", t="discover"):
        self.query, self.search_type, self.limit, self.location, self.max_pages, self.headful = q, t, 10, "", 2, False
        self.selection = "any"


main.SCRAPER_ENGINE = "linkedin"
os.environ.pop("SERPER_API_KEY", None)
main.apollo_enabled = lambda: False
main.osm_companies = lambda *a, **k: []
main.DISCOVER_TOTAL_BUDGET = 20

gate = threading.Event()
seen_queries = []


def fake_li(search_query=None, on_lead=None, **kw):
    seen_queries.append(search_query)
    out = []
    for name, email in (("Alpha", "meera.rao@alpha.com"), ("Beta", ND)):
        l = lead(name, email)
        out.append(l)
        if on_lead:
            on_lead(l)
        if name == "Alpha":
            gate.wait(5)  # hold the search here so the test can look at the half-finished job
    return out


main.run_master_job_army = fake_li
main.discover_company = lambda entry, fetch=None, pause=0: (
    (lead(entry["company"], "hiring@" + entry["company"].lower() + ".com"), "ok") if entry["company"] == "Beta" else (None, "domain_not_found"))
os.environ["DISCOVERY_QUERIES"] = "Python Developer"

job = main.jobs[main._new_job()]
check("a new job shares one list between 'results' and 'leads'", job["results"] is job["leads"])
t = threading.Thread(target=lambda: job.update(note=main.discover_streaming(job, Req())))
t.start()
for _ in range(100):
    if len(job["results"]) >= 1:
        break
    time.sleep(0.05)
check("STREAMING: the first lead is in the job while the search is still running", len(job["results"]) == 1 and job["results"][0]["COMPANY"] == "Alpha" and t.is_alive())
gate.set()
t.join(30)
names = [l["COMPANY"] for l in job["results"]]
check("after the run: the LinkedIn lead and the website-discovered lead are both there, once each",
      sorted(names) == ["Alpha", "Beta"] and job["results"][0]["HR EMAIL"] == "meera.rao@alpha.com")
check("note + stats + progress describe the run",
      "2 jobs read" in job["note"] and job["stats"]["with_contact"] == 1 and job["stats"]["companies_queued"] == 1
      and job["progress"]["phase"] == "Done" and job["progress"]["found"] == 2)
check("discover uses the multi-keyword list from DISCOVERY_QUERIES", seen_queries == ["Python Developer"])
check("jobs without a contact were sent to the website crawler, with-contact jobs were not",
      job["stats"]["companies_queued"] == 1)

# LinkedIn blocked: the other sources still produce leads and the problem is reported
def li_down(**kw):
    raise RuntimeError("HTTP 429")


main.run_master_job_army = li_down
main.osm_companies = lambda *a, **k: [{"company": "Beta", "website": "", "phone": "", "email": "", "address": "Pune"}]
job2 = main.jobs[main._new_job()]
note2 = main.discover_streaming(job2, Req())
check("LinkedIn down: OpenStreetMap company is still crawled, leads are streamed, problem is noted",
      [l["COMPANY"] for l in job2["results"]] == ["Beta"] and "429" in note2)

# an engine that only returns its list (does not stream) is still used
main.osm_companies = lambda *a, **k: []
main.run_master_job_army = lambda **kw: [lead("Delta", "x.y@delta.com")]
job3 = main.jobs[main._new_job()]
main.discover_streaming(job3, Req())
check("a leads list that was returned but not streamed is not lost", [l["COMPANY"] for l in job3["results"]] == ["Delta"])

# ---- GET /scrape/{id}?since=N -----------------------------------------------------------
jid = main._new_job()
main.jobs[jid]["results"].extend([lead("A", "a@a.com"), lead("B", "b@b.com"), lead("C", "c@c.com")])
main.jobs[jid]["status"] = "running"
full = main.get_scrape(jid)
part = main.get_scrape(jid, since=1)
none_new = main.get_scrape(jid, since=3)
check("GET /scrape/{id} without 'since' is unchanged (whole job)", len(full["results"]) == 3 and "offset" not in full)
check("GET /scrape/{id}?since=1 returns only the newer leads plus offset and total",
      [l["COMPANY"] for l in part["results"]] == ["B", "C"] and part["leads"] == part["results"] and part["offset"] == 1 and part["total"] == 3 and part["status"] == "running")
check("?since=total returns nothing new, a huge/negative since never crashes",
      none_new["results"] == [] and none_new["total"] == 3 and main.get_scrape(jid, since=99)["results"] == [] and len(main.get_scrape(jid, since=-5)["results"]) == 3)
try:
    main.get_scrape("nope", since=0)
    check("unknown job is a 404", False)
except Exception as e:
    check("unknown job is a 404", getattr(e, "status_code", None) == 404)

os.environ.pop("DISCOVERY_QUERIES", None)
print(f"\nRESULT: {passed}/{total} passed; {total - passed} failed")
sys.exit(0 if passed == total else 1)

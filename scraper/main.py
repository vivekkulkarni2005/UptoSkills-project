from fastapi import FastAPI, BackgroundTasks, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any, Optional
import base64
import binascii
import concurrent.futures as cf
import os
import re
import threading
import time
import uuid

from lead_validation import NOT_DISCLOSED, is_blank, lead_dedupe_key, score_lead, verification_label
from apollo_client import ApolloError, apollo_enabled, find_hr_contacts
from osm_discovery import as_job_rows, osm_companies
from company_discovery import collect_companies, discover, discover_company, find_domain, quick_fetch
from discovery_stream import LeadSink, discovery_queries, has_contact
from ingest_upload import MAX_BYTES, UploadError, run_ingest
from intelligent_filter import apply_filter, filter_enabled
from linkedin_hr_scraper import HR_EXCEL_FILE, match_existing_hr, run_master_job_army

app = FastAPI(title="Master Job Army API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://uptoskills-project.vercel.app"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

jobs: Dict[str, Dict[str, Any]] = {}

# Job-search engines (both are kept):
#   linkedin (default) - LinkedIn guest API + HR-file matching, needs no API key.
#   serper             - the multi-platform Serper search in master_job_army.py (needs SERPER_API_KEY).
#   both               - LinkedIn first; if it finds nothing and SERPER_API_KEY is set, use Serper.
SCRAPER_ENGINE = os.environ.get("SCRAPER_ENGINE", "linkedin").strip().lower()
SEARCH_TIME_BUDGET = float(os.environ.get("SEARCH_TIME_BUDGET", "40"))  # seconds per live LinkedIn search
DISCOVERY_TIME_BUDGET = float(os.environ.get("DISCOVERY_TIME_BUDGET", "60"))  # seconds spent crawling company websites
DEFAULT_DISCOVERY_QUERY = os.environ.get("DEFAULT_DISCOVERY_QUERY", "Software Developer")
DEFAULT_DISCOVERY_LOCATION = os.environ.get("DEFAULT_DISCOVERY_LOCATION", "India")
# "Discover new" streams leads while it works, so it can afford to look much longer and wider than the old
# all-at-the-end run (which read ~20 jobs and 40 companies in ~100 s). All values can be changed with env vars.
DISCOVER_TOTAL_BUDGET = float(os.environ.get("DISCOVER_TOTAL_BUDGET", "180"))  # seconds for the whole run
DISCOVER_LINKEDIN_SHARE = float(os.environ.get("DISCOVER_LINKEDIN_SHARE", "0.7"))  # part of it for LinkedIn paging
DISCOVER_MAX_PAGES = int(os.environ.get("DISCOVER_MAX_PAGES", "5"))  # LinkedIn gives ~10 jobs per page
DISCOVER_MAX_COMPANIES = int(os.environ.get("DISCOVER_MAX_COMPANIES", "150"))  # company websites to crawl
DISCOVER_OSM_LIMIT = int(os.environ.get("DISCOVER_OSM_LIMIT", "60"))  # OpenStreetMap companies per search
DISCOVER_WORKERS = int(os.environ.get("DISCOVERY_WORKERS", "8"))
scrape_lock = threading.Lock()  # the Serper engine drives Chromium: one run at a time (memory)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?[6-9]\d{9}")


def serper_search(req) -> list:
    """Run the Serper/Playwright engine (master_job_army.py) and adapt its leads to the shared lead format."""
    if not os.environ.get("SERPER_API_KEY"):
        raise RuntimeError("SERPER_API_KEY is not set on the scraper service")
    import master_job_army as serper_engine  # imported on demand: it needs Playwright

    with scrape_lock:
        raw = serper_engine.run_master_job_army(
            search_query=req.query, headful=bool(req.headful), limit=None if filter_enabled() else req.limit
        )
    leads = []
    for item in raw:
        lead = dict(item)
        contact = str(lead.get("HR CONTACT") or "")
        email = _EMAIL_RE.search(contact)
        phone = _PHONE_RE.search(contact.replace(" ", ""))
        lead.setdefault("HR NAME", NOT_DISCLOSED)
        lead["HR EMAIL"] = email.group(0).lower() if email else NOT_DISCLOSED
        lead["HR PHONE"] = phone.group(0) if phone else NOT_DISCLOSED
        try:
            lead = match_existing_hr(lead, None)  # enrich from the HR data when the company is known
        except Exception:
            pass
        leads.append(lead)
    return leads


def _new_job() -> str:
    """Create a queued job and forget jobs older than an hour (the dict used to grow forever)."""
    job_id = str(uuid.uuid4())
    shared: list = []  # "results" and "leads" are the same list, so a streaming job fills both
    jobs[job_id] = {"status": "queued", "results": shared, "leads": shared, "error": None, "note": "",
                    "created": time.time()}
    for old in [k for k, v in jobs.items() if time.time() - v.get("created", 0) > 3600]:
        jobs.pop(old, None)
    return job_id


class ScrapeRequest(BaseModel):
    query: str
    search_type: Optional[str] = "all"
    limit: Optional[int] = 5
    headful: Optional[bool] = False
    location: Optional[str] = ""
    max_pages: Optional[int] = 2
    selection: Optional[str] = "any"  # intelligent tool: any | email | mobile | both


def clean(value) -> str:
    return NOT_DISCLOSED if is_blank(value) else str(value).strip()


def search_hr_file(query: str, search_type: str, limit) -> list:
    """Search the HR index (leads_with_hr.xlsx) by HR name, HR email or company."""
    import pandas as pd

    if not os.path.exists(HR_EXCEL_FILE):
        # Not an error: a fresh checkout has no HR data file (it holds real contacts and is not in git).
        # Live discovery and Upload CSV / Excel work without it.
        print(f"[-] HR data file not found: {HR_EXCEL_FILE} (continuing without it)")
        return []
    df = pd.read_excel(HR_EXCEL_FILE)
    column = {"name": "HR Name", "email": "HR Email", "company": "Company"}[search_type]
    q = query.strip().lower()
    max_rows = int(limit or 20)
    results = []

    for _, row in df.iterrows():
        if q not in str(row.get(column, "")).lower():
            continue
        lead = {
            "COMPANY": clean(row.get("Company")),
            "JOB TITLE": clean(row.get("Job Title")),
            "AREA / LOCATION": clean(row.get("Location")),
            "SALARY": NOT_DISCLOSED,
            "HR NAME": clean(row.get("HR Name")),
            "HR TITLE": "" if is_blank(row.get("HR Title")) else str(row.get("HR Title")).strip(),
            "HR EMAIL": clean(row.get("HR Email")),
            "HR PHONE": clean(row.get("Mobile NO:")),
            "HR PROFILE URL": "" if is_blank(row.get("HR Profile URL")) else str(row.get("HR Profile URL")).strip(),
            "SOURCE": clean(row.get("Source")),
            "JOB URL": clean(row.get("Job URL")),
            "DISCOVERED": "" if is_blank(row.get("Posted")) else str(row.get("Posted"))[:10],
            "FULL DESCRIPTION": NOT_DISCLOSED,
        }
        lead = match_existing_hr(lead, None)  # validate only; the row already is HR data
        lead["VERIFICATION"] = verification_label(lead["HR EMAIL"], lead["EMAIL STATUS"], True)
        lead["SCORE"] = score_lead(lead)
        results.append(lead)
        if len(results) >= max_rows:
            break

    results.sort(key=lambda x: x["SCORE"], reverse=True)
    return results


def discover_search(req):
    """Automatic discovery with free sources (Apollo API is optional and only used when APOLLO_API_KEY is set):
    LinkedIn jobs (+ the Serper multi-platform search when SERPER_API_KEY is set) -> HR data match ->
    for companies still without an HR contact, public contacts from the company website -> intelligent tool.
    Returns (leads before filtering, note)."""
    query = req.query.strip()
    if query in ("", "*", "all"):
        query = DEFAULT_DISCOVERY_QUERY
    location = req.location or DEFAULT_DISCOVERY_LOCATION
    problems, linkedin_jobs, other_jobs = [], [], []
    try:
        linkedin_jobs = run_master_job_army(search_query=query, headful=bool(req.headful), limit=None,
                                            location=location, max_pages=int(req.max_pages or 2),
                                            time_budget=SEARCH_TIME_BUDGET)
    except Exception as e:  # LinkedIn blocked / offline: the other sources still run
        problems.append(f"LinkedIn: {e}")
    if os.environ.get("SERPER_API_KEY") and SCRAPER_ENGINE in ("serper", "both", "linkedin"):
        try:
            other_jobs = serper_search(req)  # Naukri, Indeed, Wellfound ... through the original Serper engine
        except Exception as e:
            problems.append(f"Other job sites: {e}")
    jobs_found = linkedin_jobs + other_jobs
    try:  # free map source (OpenStreetMap): extra companies for the website discovery below
        maps_rows = as_job_rows(osm_companies(query, location), query, location)
        if maps_rows:
            jobs_found = jobs_found + maps_rows
    except Exception as e:
        problems.append(f"OpenStreetMap: {e}")
    with_contact = [j for j in jobs_found if str(j.get("HR EMAIL") or NOT_DISCLOSED) != NOT_DISCLOSED
                    or str(j.get("HR PHONE") or NOT_DISCLOSED) != NOT_DISCLOSED]
    from_websites, stats = [], {"companies_without_contact": 0, "discovered": 0, "domain_not_found": 0, "nothing_public": 0}
    try:
        from_websites, stats = discover(jobs_found, time_budget=DISCOVERY_TIME_BUDGET)
    except Exception as e:
        problems.append(f"Company websites: {e}")
    apollo_leads = []
    if apollo_enabled():  # optional: only when an Apollo API key is configured (otherwise the pilot stays manual)
        try:
            budget = [int(os.environ.get("APOLLO_MAX_ENRICH", "10"))]  # credit guard
            for entry in collect_companies(jobs_found)[:15]:
                if budget[0] <= 0:
                    break
                domain = find_domain(entry["company"])
                if not domain:
                    continue
                for lead in find_hr_contacts(entry["company"], domain, budget):
                    lead.update({"JOB TITLE": (entry["positions"] or [""])[0], "AREA / LOCATION": (entry["locations"] or [""])[0],
                                 "JOB URL": (entry["job_urls"] or [""])[0], "VERIFICATION": "Verified (Apollo)"})
                    lead["SCORE"] = score_lead(lead)
                    apollo_leads.append(lead)
        except ApolloError as e:
            problems.append(f"Apollo: {e}")
    merged, seen = [], set()
    for lead in with_contact + apollo_leads + from_websites:
        key = lead_dedupe_key(lead)
        if not key or key not in seen:
            if key:
                seen.add(key)
            merged.append(lead)
    note = (f"Live discovery for '{query}' in {location}: {len(jobs_found)} jobs read, "
            f"{len(with_contact)} with an HR contact, {stats['discovered']} company websites gave a public contact"
            + (f", {len(apollo_leads)} verified by Apollo." if apollo_enabled() else "."))
    if problems:
        note += " Skipped: " + "; ".join(problems) + "."
    return merged, note


def discover_streaming(job: Dict[str, Any], req) -> str:
    """Live discovery that publishes every lead the moment it is found.

    Everything runs side by side: LinkedIn jobs (several keywords when none was typed) and the optional
    Serper sites feed job rows in; a job row that already has a contact becomes a lead at once, one without
    a contact sends its company to the website crawler (8 workers); OpenStreetMap adds more companies.
    Each lead passes the intelligent tool and is appended to job["results"] (GET /scrape/{id}?since=N).
    Returns the note. Leads found before a problem or the time limit are kept."""
    typed = req.query.strip()
    queries = discovery_queries(typed, DEFAULT_DISCOVERY_QUERY)
    location = req.location or DEFAULT_DISCOVERY_LOCATION
    started = time.monotonic()
    deadline = started + DISCOVER_TOTAL_BUDGET
    linkedin_deadline = started + DISCOVER_TOTAL_BUDGET * DISCOVER_LINKEDIN_SHARE
    sink = LeadSink(job["results"], req.selection or "any")
    problems: list = []
    lock = threading.Lock()
    jobs_found: list = []
    companies_seen: set = set()
    stats = {"jobs_read": 0, "with_contact": 0, "companies_queued": 0, "discovered": 0,
             "domain_not_found": 0, "nothing_public": 0, "not_reached": 0}
    pool = cf.ThreadPoolExecutor(max_workers=max(1, DISCOVER_WORKERS) + 2)  # +2: OpenStreetMap and Serper side tasks
    crawls: list = []
    progress = job.setdefault("progress", {})

    def update_progress(phase: str) -> None:
        progress.update({"phase": phase, "found": len(sink), "jobs_read": stats["jobs_read"],
                         "companies_queued": stats["companies_queued"], "elapsed": round(time.monotonic() - started)})

    def crawl(entry) -> None:
        if time.monotonic() > deadline or sink.closed:
            with lock:
                stats["not_reached"] += 1
            return
        lead, reason = discover_company(entry, quick_fetch, 0.3)
        with lock:
            if lead is None:
                stats[reason] = stats.get(reason, 0) + 1
                return
            stats["discovered"] += 1
        sink.add(lead)

    def on_job(lead) -> None:
        """One job row (LinkedIn / Serper / OpenStreetMap): a lead right now, or a company to crawl."""
        with lock:
            jobs_found.append(lead)
            stats["jobs_read"] += 1
            if has_contact(lead):
                stats["with_contact"] += 1
                direct = True
            else:
                direct = False
                entries = collect_companies([lead])
                entry = entries[0] if entries else None
                key = str(lead.get("COMPANY") or "").strip().lower()
                if entry and key not in companies_seen and len(companies_seen) < DISCOVER_MAX_COMPANIES:
                    companies_seen.add(key)
                    stats["companies_queued"] += 1
                    crawls.append(pool.submit(crawl, entry))
        if direct:
            sink.add(lead)

    def run_osm() -> None:
        try:
            rows = as_job_rows(osm_companies(queries[0], location, limit=DISCOVER_OSM_LIMIT), queries[0], location)
        except Exception as e:  # free map source: optional
            problems.append(f"OpenStreetMap: {e}")
            return
        for row in rows:
            on_job(row)

    def run_serper() -> None:
        try:
            for lead in serper_search(req):  # Naukri, Indeed, Wellfound ... (Playwright: lands as one batch)
                on_job(lead)
        except Exception as e:
            problems.append(f"Other job sites: {e}")

    side = [pool.submit(run_osm)]
    if os.environ.get("SERPER_API_KEY") and SCRAPER_ENGINE in ("serper", "both", "linkedin"):
        side.append(pool.submit(run_serper))

    streamed: set = set()

    def on_linkedin_lead(lead) -> None:
        streamed.add(id(lead))
        on_job(lead)

    update_progress("LinkedIn jobs")
    for q in queries:
        remaining = linkedin_deadline - time.monotonic()
        if remaining < 8:
            break
        try:
            returned = run_master_job_army(search_query=q, headful=bool(req.headful), limit=None, location=location,
                                           max_pages=DISCOVER_MAX_PAGES, time_budget=min(60.0, remaining),
                                           on_lead=on_linkedin_lead)
            for lead in returned or []:  # anything the engine returned but did not stream
                if id(lead) not in streamed:
                    on_job(lead)
        except Exception as e:  # LinkedIn blocked / offline: the other sources still run
            problems.append(f"LinkedIn ({q}): {e}")
            if len(problems) >= 2 and not jobs_found:
                break
        update_progress("LinkedIn jobs")

    update_progress("Company websites")
    wait_for = max(1.0, deadline - time.monotonic())
    with lock:
        waiting = side + list(crawls)
    cf.wait(waiting, timeout=wait_for)
    while True:  # crawls queued while we were waiting
        with lock:
            pending = [f for f in crawls if not f.done()]
        if not pending or time.monotonic() > deadline:
            break
        cf.wait(pending, timeout=max(0.5, deadline - time.monotonic()))

    apollo_count = 0
    if apollo_enabled() and time.monotonic() < deadline:  # optional: only when an Apollo API key is configured
        try:
            budget = [int(os.environ.get("APOLLO_MAX_ENRICH", "10"))]  # credit guard
            for entry in collect_companies(jobs_found)[:15]:
                if budget[0] <= 0:
                    break
                domain = find_domain(entry["company"])
                if not domain:
                    continue
                for lead in find_hr_contacts(entry["company"], domain, budget):
                    lead.update({"JOB TITLE": (entry["positions"] or [""])[0], "AREA / LOCATION": (entry["locations"] or [""])[0],
                                 "JOB URL": (entry["job_urls"] or [""])[0], "VERIFICATION": "Verified (Apollo)"})
                    lead["SCORE"] = score_lead(lead)
                    if sink.add(lead):
                        apollo_count += 1
        except ApolloError as e:
            problems.append(f"Apollo: {e}")

    sink.close()  # a thread that is still busy can no longer add leads
    pool.shutdown(wait=False, cancel_futures=True)
    job["stats"] = {**stats, **sink.stats}
    update_progress("Done")
    note = (f"Live discovery for {', '.join(queries[:3])}{'...' if len(queries) > 3 else ''} in {location}: "
            f"{stats['jobs_read']} jobs read, {stats['with_contact']} with an HR contact, "
            f"{stats['discovered']} company websites gave a public contact, {len(sink)} leads kept"
            + (f" ({apollo_count} verified by Apollo)." if apollo_enabled() else "."))
    if sink.stats["removed"] or sink.stats["duplicate"]:
        note += (f" The intelligent tool removed {sink.stats['removed']} leads without a usable email/mobile"
                 f" and {sink.stats['duplicate']} duplicates were skipped.")
    if problems:
        note += " Skipped: " + "; ".join(problems) + "."
    return note


def _finish(results: list, note: str, req: ScrapeRequest, limit: int = 0):
    """Pass the leads through the intelligent tool (valid email/mobile, not expired, not duplicate,
    scored, with a reason) and keep the best `limit`."""
    results, filter_note = apply_filter(results, req.selection or "any")
    limit = int(limit or req.limit or 10)
    results = results[:limit]
    notes = [n for n in (note, filter_note) if n]
    if not results and filter_note:
        notes.append("Nothing is left after filtering - try another search, or ask for more HR data.")
    return results, " ".join(notes)


NO_HR_FILE_NOTE = ("No HR data file on this machine, so there is nothing saved to show yet. "
                    "Click \"Discover new\" to find leads from the internet, or use Upload CSV / Excel.")


def smart_search(req: ScrapeRequest):
    """Return (results, note). `note` explains an empty/filtered result so the UI never just says "0 leads"."""
    stype = req.search_type or "all"
    query = req.query.strip()
    if stype == "discover":  # automatic live discovery (free sources), screened by the intelligent tool
        found, note = discover_search(req)
        return _finish(found, note, req, limit=1000)
    if query in ("*", "all"):  # list every lead we have (HR data), screened by the intelligent tool
        results = search_hr_file("", "company", 1000)
        empty = NO_HR_FILE_NOTE if not os.path.exists(HR_EXCEL_FILE) else "No leads available yet in the HR data."
        return _finish(results, "" if results else empty, req, limit=1000)
    if stype in ("name", "email", "company"):
        results = search_hr_file(query, stype, 1000)
        note = "" if results else f"No HR record in our HR data matches this {stype}: '{query}'."
        return _finish(results, note, req)
    # "all": an email is looked up in the HR data, everything else is a LinkedIn job search.
    if "@" in query:
        results = search_hr_file(query, "email", 1000)
        return _finish(results, "" if results else f"No HR record with the email '{query}'.", req)
    linkedin_error = ""
    results = []
    if SCRAPER_ENGINE in ("linkedin", "both"):
        try:
            results = run_master_job_army(
                search_query=query,
                headful=bool(req.headful),
                # With the filter on, read every candidate job: many have no HR contact and will be removed.
                limit=None if filter_enabled() else req.limit,
                location=req.location or "",
                max_pages=int(req.max_pages or 2),
                time_budget=SEARCH_TIME_BUDGET,
            )
        except Exception as e:  # LinkedIn blocked / network error: fall back to the HR data
            results, linkedin_error = [], str(e)
    if not results and (SCRAPER_ENGINE == "serper" or (SCRAPER_ENGINE == "both" and os.environ.get("SERPER_API_KEY"))):
        try:
            results = serper_search(req)
        except Exception as e:
            linkedin_error = f"{linkedin_error} Serper: {e}".strip()
    if results:
        # Also show HR records of a company/person with this name that LinkedIn did not list (instant, no network).
        seen = {lead_dedupe_key(r) for r in results}
        extra = []
        for kind in ("company", "name"):
            for hr in search_hr_file(query, kind, 50):
                key = lead_dedupe_key(hr)
                if key and key not in seen:
                    seen.add(key)
                    extra.append(hr)
        return _finish(results + extra, "", req)
    # LinkedIn gave nothing: the text may be a company or an HR name, so try the HR data.
    for kind in ("company", "name"):
        hr_results = search_hr_file(query, kind, 1000)
        if hr_results:
            return _finish(hr_results, f"No LinkedIn jobs found for '{query}'; showing HR records matching the {kind}.", req)
    reason = f" ({linkedin_error})" if linkedin_error else ""
    return [], (f"No jobs found on LinkedIn for '{query}'{reason} and no HR record matches it. "
                "LinkedIn may be limiting requests - try again in a few minutes, or search a job title "
                "like 'Python Developer in Hyderabad'.")


def run_job(job_id: str, req: ScrapeRequest):
    jobs[job_id]["status"] = "running"
    try:
        if (req.search_type or "all") == "discover":
            # Streaming: leads are appended to jobs[job_id]["results"] while the search is still running.
            jobs[job_id]["note"] = discover_streaming(jobs[job_id], req)
            jobs[job_id]["status"] = "done"
            return
        results, note = smart_search(req)
        jobs[job_id]["results"] = results
        jobs[job_id]["leads"] = results  # same data under the key the original API used
        jobs[job_id]["note"] = note
        jobs[job_id]["status"] = "done"
    except Exception as e:
        jobs[job_id]["error"] = str(e)
        jobs[job_id]["status"] = "error"


class DiscoverRequest(BaseModel):
    query: str
    location: Optional[str] = ""
    max_companies: Optional[int] = 20
    max_pages: Optional[int] = 2
    selection: Optional[str] = "any"


def run_discovery(job_id: str, req: DiscoverRequest):
    """Pilot: jobs -> companies with no HR contact -> public website contacts -> intelligent tool."""
    jobs[job_id]["status"] = "running"
    try:
        scraped = run_master_job_army(search_query=req.query, limit=None, location=req.location or "",
                                      max_pages=int(req.max_pages or 2), time_budget=SEARCH_TIME_BUDGET)
        found, stats = discover(scraped, int(req.max_companies or 20))
        note = (f"Company discovery: {stats['companies_without_contact']} companies without an HR contact, "
                f"{stats['discovered']} with public contacts, {stats['domain_not_found']} website not found, "
                f"{stats['nothing_public']} nothing published.")
        results, filter_note = apply_filter(found, req.selection or "any")
        jobs[job_id]["results"] = results
        jobs[job_id]["leads"] = results
        jobs[job_id]["note"] = " ".join(n for n in (note, filter_note) if n)
        jobs[job_id]["stats"] = stats
        jobs[job_id]["status"] = "done"
    except Exception as e:
        jobs[job_id]["error"] = str(e)
        jobs[job_id]["status"] = "error"


@app.post("/discover")
def start_discovery(req: DiscoverRequest, background_tasks: BackgroundTasks):
    if not req.query.strip():
        raise HTTPException(status_code=400, detail="query is required")
    job_id = _new_job()
    background_tasks.add_task(run_discovery, job_id, req)
    return {"job_id": job_id, "status": "queued"}  # read the result with GET /scrape/{job_id}


@app.get("/")
def health():
    return {"status": "ok"}


@app.post("/scrape")
def start_scrape(req: ScrapeRequest, background_tasks: BackgroundTasks):
    if req.search_type not in (None, "all", "name", "email", "company", "discover"):
        raise HTTPException(status_code=400, detail="Invalid search_type")
    job_id = _new_job()
    background_tasks.add_task(run_job, job_id, req)
    return {"job_id": job_id, "status": "queued"}


@app.get("/scrape/{job_id}")
def get_scrape(job_id: str, since: Optional[int] = None):
    """The job. With ?since=N only the leads after the first N are returned (plus `total` and `offset`),
    so a poller can pick up new leads while the job is still running."""
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if since is None:
        return job
    snapshot = list(job["results"])  # copy: the search thread keeps appending
    start = max(0, int(since))
    out = {k: v for k, v in job.items() if k not in ("results", "leads")}
    out["results"] = out["leads"] = snapshot[start:]
    out["offset"], out["total"] = start, len(snapshot)
    return out


# ---------------------------------------------------------------- upload ingestion (Leads page)
ingest_jobs: Dict[str, Dict[str, Any]] = {}
INGEST_TIME_BUDGET = float(os.environ.get("INGEST_TIME_BUDGET", "300"))  # seconds per uploaded file


class IngestRequest(BaseModel):
    filename: str
    content_base64: str
    selection: Optional[str] = "any"


def run_ingest_job(job_id: str, filename: str, data: bytes, selection: str):
    job = ingest_jobs[job_id]
    job["status"] = "processing"
    started = time.time()

    def progress(p):
        if time.time() - started > INGEST_TIME_BUDGET:
            raise TimeoutError(f"Processing took longer than {int(INGEST_TIME_BUDGET)} seconds")
        job["processed"], job["total"] = p["processed"], p["total"]

    try:
        report = run_ingest(filename, data, progress=progress, mode=selection or "any")
        job.update(report)
        job["processed"] = job["total"] = report["summary"]["total"]
        job["status"] = "done"
    except UploadError as e:
        job.update(status="error", error=e.message, error_code=e.code)
    except TimeoutError as e:
        job.update(status="error", error=str(e), error_code="timeout")
    except Exception as e:  # never leave a job hanging in "processing"
        job.update(status="error", error=f"Unexpected error: {str(e)[:200]}", error_code="internal")


@app.post("/ingest")
def start_ingest(req: IngestRequest, background_tasks: BackgroundTasks):
    try:
        data = base64.b64decode(req.content_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="content_base64 is not valid base64")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="File is too large")
    job_id = str(uuid.uuid4())
    ingest_jobs[job_id] = {"status": "queued", "filename": req.filename, "processed": 0, "total": 0,
                           "summary": None, "rows": [], "warnings": [], "error": None, "error_code": None,
                           "created": time.time()}
    for old in [k for k, v in ingest_jobs.items() if time.time() - v["created"] > 3600]:
        ingest_jobs.pop(old, None)  # keep memory bounded
    background_tasks.add_task(run_ingest_job, job_id, req.filename, data, req.selection or "any")
    return {"job_id": job_id, "status": "queued"}


@app.get("/ingest/{job_id}")
def get_ingest(job_id: str):
    job = ingest_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job

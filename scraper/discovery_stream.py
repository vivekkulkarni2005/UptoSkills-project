"""Streaming helpers for "Discover new".

Before: the scraper read every job, crawled every company website, ran the intelligent tool on the
whole batch and only then showed leads (after 1-2 minutes, all at once).
Now:    every lead goes through the intelligent tool the moment it is found and is appended to the job's
        result list, so GET /scrape/{job_id}?since=N can hand it to the backend (and the screen) at once.

Nothing here talks to the network; it only collects, de-duplicates and screens leads.
"""
import os
import threading
from typing import Any, Callable, Dict, List, Optional, Tuple

from intelligent_filter import apply_filter
from lead_validation import is_blank, lead_dedupe_key

DEFAULT_QUERIES = (
    "Software Developer,Python Developer,Web Developer,Full Stack Developer,"
    "Frontend Developer,Backend Developer,Java Developer,Data Analyst"
)

Filter = Callable[[List[Dict[str, Any]], str], Tuple[List[Dict[str, Any]], str]]


def discovery_queries(query: str, default_query: str = "") -> List[str]:
    """What to search on LinkedIn. A typed query is used as it is. An empty / "*" / "all" query (the
    "Discover new" button on the full list) used to search one keyword only, which found very few leads,
    so it now runs several common role keywords (env DISCOVERY_QUERIES, comma separated)."""
    q = (query or "").strip()
    if q not in ("", "*", "all"):
        return [q]
    configured = os.environ.get("DISCOVERY_QUERIES")
    queries = [x.strip() for x in (configured or DEFAULT_QUERIES).split(",") if x.strip()]
    if not configured and default_query and default_query not in queries:
        queries.insert(0, default_query)  # the team's configured default keyword always runs first
    return queries or [default_query or "Software Developer"]


class LeadSink:
    """Thread-safe collector. add() screens one lead with the intelligent tool and, when it is selected and
    not a duplicate, appends it to `results` (the same list object the API serves as job["results"])."""

    def __init__(self, results: List[Dict[str, Any]], mode: str = "any", filter_fn: Filter = apply_filter):
        self.results = results
        self.mode = mode or "any"
        self._filter = filter_fn
        self._lock = threading.Lock()
        self._seen: set = set()
        self.closed = False
        self.stats = {"checked": 0, "duplicate": 0, "removed": 0, "kept": 0}
        self.removed_notes: List[str] = []

    def add(self, lead: Dict[str, Any]) -> bool:
        """True when the lead was kept and published."""
        if not isinstance(lead, dict):
            return False
        with self._lock:
            if self.closed:
                return False
            key = lead_dedupe_key(lead)
            if key and key in self._seen:
                self.stats["duplicate"] += 1
                return False
            if key:
                self._seen.add(key)
            self.stats["checked"] += 1
            try:
                kept, note = self._filter([lead], self.mode)
            except Exception as e:  # a tool failure must not lose the lead or stop the search
                kept, note = [lead], f"intelligent tool error: {e}"
            if not kept:
                self.stats["removed"] += 1
                if note and len(self.removed_notes) < 3:
                    self.removed_notes.append(note)
                return False
            self.results.append(kept[0])
            self.stats["kept"] += 1
            return True

    def close(self) -> None:
        """Late results from a thread that is still running are ignored from now on."""
        with self._lock:
            self.closed = True

    def __len__(self) -> int:
        return len(self.results)


def has_contact(lead: Dict[str, Any]) -> bool:
    """A lead we can already contact (email or phone). Others only give a company to crawl for a contact."""
    return not is_blank(lead.get("HR EMAIL")) or not is_blank(lead.get("HR PHONE"))

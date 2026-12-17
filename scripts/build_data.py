"""Compile modular content/ files, validate the schema and vocabularies, and build data exports."""
import argparse
import csv
import datetime
import json
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlparse

import build_assets
import build_graph
import build_supabase_seed
import build_trial_pages

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "content"
DATA = ROOT / "data"
SEED = ROOT / "supabase" / "seed.sql"

DOI_RE = re.compile(r"^10\.\d{4,9}/\S+$")
ORCID_RE = re.compile(r"^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")
SYSTEM_KEY_RE = re.compile(r"^[A-Z0-9][A-Z0-9_+-]*$")

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sources(id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL UNIQUE, doi TEXT);
CREATE TABLE researchers(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, orcid TEXT, profile_url TEXT,
    collaboration_signals TEXT);
CREATE TABLE projects(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, design TEXT NOT NULL, category TEXT NOT NULL,
    period TEXT NOT NULL, start_year INTEGER, city TEXT NOT NULL, country TEXT NOT NULL,
    lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90), lng REAL NOT NULL CHECK(lng BETWEEN -180 AND 180),
    region TEXT, location_type TEXT NOT NULL, focus TEXT NOT NULL,
    soil TEXT, soil_group TEXT, climate TEXT, climate_zone TEXT,
    nutrient_source TEXT, control_arm TEXT, location_note TEXT);
CREATE TABLE project_sources(project_id TEXT REFERENCES projects, source_id TEXT REFERENCES sources,
    PRIMARY KEY(project_id, source_id));
CREATE TABLE project_tags(project_id TEXT REFERENCES projects, kind TEXT NOT NULL, tag TEXT NOT NULL,
    PRIMARY KEY(project_id, kind, tag));
CREATE TABLE contributions(researcher_id TEXT REFERENCES researchers, project_id TEXT REFERENCES projects,
    institution TEXT NOT NULL, role TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES sources,
    PRIMARY KEY(researcher_id, project_id));
CREATE TABLE evidence(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects,
    source_id TEXT NOT NULL REFERENCES sources, year INTEGER, outcome_domain TEXT NOT NULL,
    exposure TEXT NOT NULL, comparator TEXT NOT NULL, outcome TEXT NOT NULL,
    finding TEXT NOT NULL, limitation TEXT NOT NULL, measure TEXT, estimate REAL, unit TEXT,
    ci95_low REAL, ci95_high REAL,
    estimate_low REAL, estimate_high REAL, estimate_label TEXT,
    estimate_qualifier TEXT CHECK(estimate_qualifier IN ('about', 'at least', 'more than') OR estimate_qualifier IS NULL),
    estimate_note TEXT,
    sampling_depth_cm TEXT, esm_standardized INTEGER CHECK(esm_standardized IN (0, 1) OR esm_standardized IS NULL),
    transition_status TEXT,
    CHECK (estimate IS NULL OR measure IS NOT NULL),
    CHECK ((ci95_low IS NULL) = (ci95_high IS NULL)),
    CHECK (ci95_low IS NULL OR (estimate IS NOT NULL AND ci95_low <= estimate AND estimate <= ci95_high)),
    CHECK ((estimate_low IS NULL) = (estimate_high IS NULL)),
    CHECK (estimate_low IS NULL OR (estimate IS NULL AND ci95_low IS NULL AND measure IS NOT NULL AND estimate_low < estimate_high)),
    CHECK ((estimate IS NULL AND estimate_low IS NULL) OR estimate_label IS NOT NULL));
CREATE TABLE publications(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects,
    catalog_id INTEGER, year INTEGER, doc_type TEXT NOT NULL, section TEXT,
    title TEXT NOT NULL, authors TEXT, venue TEXT, doi TEXT, url TEXT,
    outcome TEXT, finding TEXT, evidence_basis TEXT, status TEXT NOT NULL,
    evidence_id TEXT REFERENCES evidence);
CREATE TABLE publication_tags(
    publication_id TEXT NOT NULL REFERENCES publications, kind TEXT NOT NULL, tag TEXT NOT NULL,
    PRIMARY KEY(publication_id, kind, tag));
CREATE TABLE publication_researchers(
    publication_id TEXT NOT NULL REFERENCES publications, researcher_id TEXT NOT NULL REFERENCES researchers,
    PRIMARY KEY(publication_id, researcher_id));
CREATE TABLE series(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects, measure TEXT NOT NULL, unit TEXT NOT NULL,
    outcome_domain TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('value', 'relative')),
    reference_system TEXT NOT NULL, depth_cm TEXT, basis TEXT NOT NULL,
    source_id TEXT REFERENCES sources, publication_id TEXT REFERENCES publications,
    evidence_id TEXT REFERENCES evidence, note TEXT,
    CHECK ((source_id IS NULL) != (publication_id IS NULL)));
CREATE TABLE series_systems(
    series_id TEXT NOT NULL REFERENCES series, system_key TEXT NOT NULL, label TEXT NOT NULL,
    tone TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(series_id, system_key));
CREATE TABLE series_points(
    series_id TEXT NOT NULL, system_key TEXT NOT NULL, year_start INTEGER NOT NULL, year_end INTEGER NOT NULL,
    time_basis TEXT NOT NULL, period_label TEXT, value REAL NOT NULL,
    PRIMARY KEY(series_id, system_key, year_start, year_end),
    FOREIGN KEY(series_id, system_key) REFERENCES series_systems(series_id, system_key),
    CHECK (year_start <= year_end));
CREATE VIEW shared_projects AS
    SELECT a.researcher_id AS researcher_a, b.researcher_id AS researcher_b, a.project_id,
           a.source_id AS source_a, b.source_id AS source_b
    FROM contributions a JOIN contributions b ON a.project_id=b.project_id
    AND a.researcher_id < b.researcher_id;
"""


def require_https(url_str, label):
    url = urlparse(url_str or "")
    if url.scheme != "https" or not url.hostname:
        raise ValueError(f"Invalid HTTPS URL for {label}: {url_str!r}")


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value


def validate_series(raw, pid, vocab, source_ids, project_pub_ids, project_ev_ids, seen_ids):
    """Check one results-by-system series and return its export form.

    A series is one measure reported for two or more management systems over one or
    more periods. `value` series hold measurements; `relative` series hold percent
    differences from the reference system, which therefore has no points of its own.
    """
    sid = raw.get("id")
    if not isinstance(sid, str) or not SLUG_RE.match(sid):
        raise ValueError(f"Invalid series id slug: {sid!r}")
    if sid in seen_ids:
        raise ValueError(f"Duplicate series id: {sid!r}")
    seen_ids.add(sid)
    for field in ("measure", "unit"):
        if not raw.get(field):
            raise ValueError(f"Missing {field} for series {sid}")
    if raw.get("outcome_domain") not in vocab["outcome_domains"]:
        raise ValueError(f"Unknown outcome_domain for series {sid}: {raw.get('outcome_domain')!r}")
    if raw.get("kind") not in vocab["kinds"]:
        raise ValueError(f"Unknown kind for series {sid}: {raw.get('kind')!r}")
    if raw.get("basis") not in vocab["bases"]:
        raise ValueError(f"Unknown basis for series {sid}: {raw.get('basis')!r}")

    source_id, publication_id = raw.get("source_id"), raw.get("publication_id")
    if (source_id is None) == (publication_id is None):
        raise ValueError(f"Series {sid} needs exactly one of source_id or publication_id")
    if source_id is not None and source_id not in source_ids:
        raise ValueError(f"Series {sid} references unknown source_id {source_id!r}")
    if publication_id is not None and publication_id not in project_pub_ids:
        raise ValueError(f"Series {sid} references unknown publication_id {publication_id!r} for project {pid}")
    evidence_id = raw.get("evidence_id")
    if evidence_id is not None and evidence_id not in project_ev_ids:
        raise ValueError(f"Series {sid} references unknown evidence_id {evidence_id!r} for project {pid}")

    systems = []
    keys = set()
    for system in raw.get("systems") or []:
        key = system.get("key")
        if not isinstance(key, str) or not SYSTEM_KEY_RE.match(key):
            raise ValueError(f"Invalid system key in series {sid}: {key!r}")
        if key in keys:
            raise ValueError(f"Duplicate system key in series {sid}: {key!r}")
        keys.add(key)
        if not system.get("label"):
            raise ValueError(f"Missing label for system {key} in series {sid}")
        if system.get("tone") not in vocab["tones"]:
            raise ValueError(f"Unknown tone for system {key} in series {sid}: {system.get('tone')!r}")
        systems.append({"key": key, "label": system["label"], "tone": system["tone"]})
    if len(systems) < 2:
        raise ValueError(f"Series {sid} needs at least two systems to compare")
    if len(systems) > 4:
        raise ValueError(f"Series {sid} has more than four systems; split it so the chart stays readable")
    reference = raw.get("reference")
    if reference not in keys:
        raise ValueError(f"Series {sid} reference {reference!r} is not one of its systems")

    points = []
    seen_points = set()
    for point in raw.get("points") or []:
        key = point.get("system")
        if key not in keys:
            raise ValueError(f"Series {sid} has a point for unknown system {key!r}")
        if raw["kind"] == "relative" and key == reference:
            raise ValueError(f"Series {sid} is relative to {reference}, so {reference} cannot have points")
        start, end = point.get("year_start"), point.get("year_end")
        if not (isinstance(start, int) and isinstance(end, int)) or isinstance(start, bool) or isinstance(end, bool):
            raise ValueError(f"Series {sid} point needs integer year_start and year_end")
        if not (1850 <= start <= end <= 2100):
            raise ValueError(f"Out-of-range period for series {sid}: {start!r}-{end!r}")
        if point.get("time_basis") not in vocab["time_bases"]:
            raise ValueError(f"Unknown time_basis in series {sid}: {point.get('time_basis')!r}")
        if not _is_number(point.get("value")):
            raise ValueError(f"Series {sid} point value must be a number: {point.get('value')!r}")
        slot = (key, start, end)
        if slot in seen_points:
            raise ValueError(f"Series {sid} repeats the point {key} {start}-{end}")
        seen_points.add(slot)
        points.append({
            "system": key, "year_start": start, "year_end": end, "time_basis": point["time_basis"],
            "period_label": point.get("period_label"), "value": point["value"],
        })
    if not points:
        raise ValueError(f"Series {sid} has no points")
    with_points = {p["system"] for p in points}
    expected = keys - {reference} if raw["kind"] == "relative" else keys
    if with_points != expected:
        raise ValueError(f"Series {sid} is missing points for: {sorted(expected - with_points)}")

    return {
        "id": sid,
        "project_id": pid,
        "measure": raw["measure"],
        "unit": raw["unit"],
        "outcome_domain": raw["outcome_domain"],
        "kind": raw["kind"],
        "reference": reference,
        "depth_cm": raw.get("depth_cm"),
        "basis": raw["basis"],
        "source_id": source_id,
        "publication_id": publication_id,
        "evidence_id": evidence_id,
        "note": raw.get("note"),
        "systems": systems,
        "points": points,
    }


ESTIMATE_QUALIFIERS = ("about", "at least", "more than")


def check_estimate(e):
    """A finding's number box: one reported value or a reported range, always named.

    The same rule applies whichever way a result points: when the source gives a number for
    the finding's main outcome, the finding carries it, as `estimate` (one value, with an
    optional 95% interval) or as `estimate_low`/`estimate_high` (the range the source gives
    across crops, systems or fractions). `estimate_label` names what the number measures.
    `estimate_qualifier` marks an approximate value ("about") or a lower bound ("at least", "more than").
    `estimate_note` says how the number was obtained when the atlas computed it, or why a
    finding that quotes figures has no number box.
    """
    fid = e.get("id")
    est, low, high = e.get("estimate"), e.get("estimate_low"), e.get("estimate_high")
    if (low is None) != (high is None):
        raise ValueError(f"estimate_low and estimate_high go together for {fid}")
    if low is not None:
        if est is not None or e.get("ci95_low") is not None:
            raise ValueError(f"A reported range replaces a single estimate and its interval for {fid}")
        if not low < high:
            raise ValueError(f"estimate_low must be below estimate_high for {fid}: {low!r}, {high!r}")
    numbered = est is not None or low is not None
    if numbered and not e.get("measure"):
        raise ValueError(f"A number needs its measure for {fid}")
    if numbered and not (e.get("estimate_label") or "").strip():
        raise ValueError(f"A number needs an estimate_label saying what it measures for {fid}")
    if not numbered and (e.get("estimate_label") or e.get("estimate_qualifier")):
        raise ValueError(f"estimate_label and estimate_qualifier describe a number, and {fid} has none")
    q = e.get("estimate_qualifier")
    if q is not None and q not in ESTIMATE_QUALIFIERS:
        raise ValueError(f"Unknown estimate_qualifier for {fid}: {q!r}")


def series_ref(item, publications, sources, evidence):
    """The record a series was read from: a short label, its title, URL, DOI and year."""
    if item.get("publication_id"):
        pub = next(p for p in publications if p["id"] == item["publication_id"])
        authors = pub.get("authors") or []
        surname = lambda name: name.split(",")[0].strip()
        if not authors:
            who = pub["title"]
        elif len(authors) == 1:
            who = surname(authors[0])
        elif len(authors) == 2:
            who = f"{surname(authors[0])} & {surname(authors[1])}"
        else:
            who = f"{surname(authors[0])} et al."
        url = pub.get("url") or (f"https://doi.org/{pub['doi']}" if pub.get("doi") else None)
        return {"label": f"{who} {pub['year']}" if pub.get("year") else who, "title": pub["title"],
                "url": url, "doi": pub.get("doi"), "year": pub.get("year")}
    src = next(s for s in sources if s["id"] == item["source_id"])
    # A source carries no year of its own; a finding read from the same source does.
    year = next((e.get("year") for e in evidence if e["id"] == item.get("evidence_id")), None)
    if year is None:
        years = {e.get("year") for e in evidence if e.get("source_id") == item["source_id"] and e.get("year")}
        year = years.pop() if len(years) == 1 else None
    who = src["title"].split(" · ")[0].strip()
    return {"label": f"{who} {year}" if year else who, "title": src["title"], "url": src["url"],
            "doi": src.get("doi"), "year": year}


def load_content(content_dir=CONTENT):
    meta = json.loads((content_dir / "metadata.json").read_text(encoding="utf-8"))
    sources = json.loads((content_dir / "sources.json").read_text(encoding="utf-8"))
    researchers_raw = json.loads((content_dir / "researchers.json").read_text(encoding="utf-8"))

    try:
        datetime.date.fromisoformat(meta["reviewed_on"])
    except (KeyError, ValueError) as exc:
        raise ValueError(f"Invalid reviewed_on date: {meta.get('reviewed_on')!r}") from exc

    version = meta.get("version")
    if not isinstance(version, str) or not SEMVER_RE.match(version):
        raise ValueError(f"Invalid dataset version: {version!r}")
    try:
        datetime.date.fromisoformat(meta["released_on"])
    except (KeyError, ValueError) as exc:
        raise ValueError(f"Invalid released_on date: {meta.get('released_on')!r}") from exc
    license_info = meta.get("license") or {}
    for part in ("data", "code"):
        entry = license_info.get(part) or {}
        if not entry.get("id") or not entry.get("name"):
            raise ValueError(f"Missing {part} licence in content/metadata.json")
        require_https(entry.get("url"), f"{part} licence")

    vocab = meta["vocabularies"]
    design_cats = vocab["design_categories"]
    loc_types = set(vocab["location_types"])
    climate_zones = set(vocab["climate_zones"])
    soil_groups = set(vocab["soil_groups"])
    outcome_domains = set(vocab["outcome_domains"])
    transition_statuses = set(vocab.get("transition_statuses", []))
    pub_types = set(vocab.get("publication_types", []))
    pub_statuses = set(vocab.get("publication_statuses", []))
    stewardship_statuses = set(vocab.get("stewardship_statuses", []))
    series_vocab = {
        "kinds": set(vocab.get("series_kinds", [])),
        "bases": set(vocab.get("series_bases", [])),
        "time_bases": set(vocab.get("series_time_bases", [])),
        "tones": set(vocab.get("system_tones", [])),
        "outcome_domains": outcome_domains,
    }

    seen_source_ids = set()
    for s in sources:
        sid = s["id"]
        if not SLUG_RE.match(sid):
            raise ValueError(f"Invalid source id slug: {sid!r}")
        if sid in seen_source_ids:
            raise ValueError(f"Duplicate source id: {sid!r}")
        seen_source_ids.add(sid)
        require_https(s["url"], f"source {sid}")
        if s.get("doi") is not None and not DOI_RE.match(s["doi"]):
            raise ValueError(f"Invalid DOI for source {sid}: {s['doi']!r}")

    seen_res_ids = set()
    researchers = []
    for r in researchers_raw:
        rid = r["id"]
        if not SLUG_RE.match(rid):
            raise ValueError(f"Invalid researcher id slug: {rid!r}")
        if rid in seen_res_ids:
            raise ValueError(f"Duplicate researcher id: {rid!r}")
        seen_res_ids.add(rid)
        if r.get("orcid") is not None and not ORCID_RE.match(r["orcid"]):
            raise ValueError(f"Invalid ORCID for researcher {rid}: {r['orcid']!r}")
        if r.get("profile_url") is not None:
            require_https(r["profile_url"], f"researcher {rid} profile_url")
        researchers.append({
            "id": rid,
            "name": r["name"],
            "orcid": r.get("orcid"),
            "profile_url": r.get("profile_url"),
            "collaboration_signals": list(r.get("collaboration_signals") or []),
        })

    project_files = sorted((content_dir / "projects").glob("*.json"))
    if not project_files:
        raise ValueError("No project files found in content/projects/")

    projects = []
    contributions = []
    evidence = []
    publications = []
    series = []
    seen_pub_ids = set()
    seen_series_ids = set()
    used_sources = set()

    for path in project_files:
        raw = json.loads(path.read_text(encoding="utf-8"))
        pid = raw["id"]
        if path.stem != pid:
            raise ValueError(f"Project filename {path.name} does not match id {pid!r}")
        if not SLUG_RE.match(pid):
            raise ValueError(f"Invalid project id slug: {pid!r}")
        if raw["design"] not in design_cats:
            raise ValueError(f"Unknown study design for {pid}: {raw['design']!r}")
        if raw["location_type"] not in loc_types:
            raise ValueError(f"Unknown location_type for {pid}: {raw['location_type']!r}")
        note = raw.get("location_note")
        if note is not None and (not isinstance(note, str) or not note.strip() or len(note) > 300):
            raise ValueError(f"location_note for {pid} must be a short sentence (300 characters at most)")
        if raw.get("climate_zone") is not None and raw["climate_zone"] not in climate_zones:
            raise ValueError(f"Unknown climate_zone for {pid}: {raw['climate_zone']!r}")
        if raw.get("soil_group") is not None and raw["soil_group"] not in soil_groups:
            raise ValueError(f"Unknown soil_group for {pid}: {raw['soil_group']!r}")
        if raw.get("start_year") is not None and not (1850 <= raw["start_year"] <= 2100):
            raise ValueError(f"Out-of-range start_year for {pid}: {raw['start_year']!r}")
        if not raw.get("sources") or not raw.get("topics"):
            raise ValueError(f"Missing project sources or topics for {pid}")

        used_sources.update(raw["sources"])

        stewardship = raw.get("stewardship")
        if stewardship is not None:
            st_status = stewardship.get("status")
            if stewardship_statuses and st_status not in stewardship_statuses:
                raise ValueError(f"Unknown stewardship status for {pid}: {st_status!r}")
            if stewardship.get("steward_url") is not None:
                require_https(stewardship["steward_url"], f"project {pid} steward_url")
            if stewardship.get("last_verified") is not None:
                try:
                    datetime.date.fromisoformat(stewardship["last_verified"])
                except ValueError as exc:
                    raise ValueError(f"Invalid stewardship last_verified for {pid}: {stewardship['last_verified']!r}") from exc

        profile = raw.get("profile")
        if profile is not None:
            for idx, ds in enumerate(profile.get("datasets") or []):
                require_https(ds.get("url"), f"project {pid} dataset[{idx}]")
            design_source = profile.get("design_source")
            if design_source is not None:
                # The design statement names the document it was checked against.
                if design_source.get("source_id") not in raw["sources"]:
                    raise ValueError(
                        f"profile.design_source for {pid} must cite one of the project's sources: {design_source.get('source_id')!r}"
                    )
                if not profile.get("experimental_design"):
                    raise ValueError(f"profile.design_source for {pid} needs an experimental_design to describe")

        project = {
            "id": pid,
            "name": raw["name"],
            "design": raw["design"],
            "category": design_cats[raw["design"]],
            "period": raw["period"],
            "start_year": raw.get("start_year"),
            "city": raw["city"],
            "region": raw.get("region"),
            "country": raw["country"],
            "lat": raw["lat"],
            "lng": raw["lng"],
            "location_type": raw["location_type"],
            "location_note": raw.get("location_note"),
            "focus": raw["focus"],
            "topics": raw["topics"],
            "practices": raw.get("practices", []),
            "crops": raw.get("crops", []),
            "soil": raw.get("soil"),
            "soil_group": raw.get("soil_group"),
            "climate": raw.get("climate"),
            "climate_zone": raw.get("climate_zone"),
            "nutrient_source": raw.get("nutrient_source"),
            "control_arm": raw.get("control_arm"),
            "sources": raw["sources"],
        }
        if stewardship is not None:
            project["stewardship"] = stewardship
        if profile is not None:
            project["profile"] = profile
            project["page_url"] = f"trials/{pid}/"
        projects.append(project)

        for c in raw.get("contributions", []):
            used_sources.add(c["source_id"])
            contributions.append({
                "researcher_id": c["researcher_id"],
                "project_id": pid,
                "institution": c["institution"],
                "role": c["role"],
                "source_id": c["source_id"],
            })

        project_ev_ids = set()
        for e in raw.get("evidence", []):
            if e.get("outcome_domain") not in outcome_domains:
                raise ValueError(f"Unknown outcome_domain for {e.get('id')}: {e.get('outcome_domain')!r}")
            if e.get("year") is not None and not (1850 <= e["year"] <= 2100):
                raise ValueError(f"Out-of-range year for evidence {e['id']}: {e['year']!r}")
            ts = e.get("transition_status")
            if ts is not None and transition_statuses and ts not in transition_statuses:
                raise ValueError(f"Unknown transition_status for {e.get('id')}: {ts!r}")
            esm = e.get("esm_standardized")
            if esm is not None and not isinstance(esm, bool):
                raise ValueError(f"esm_standardized must be boolean or null for {e.get('id')}: {esm!r}")
            check_estimate(e)
            used_sources.add(e["source_id"])
            project_ev_ids.add(e["id"])
            evidence.append({
                "id": e["id"],
                "project_id": pid,
                "source_id": e["source_id"],
                "year": e.get("year"),
                "outcome_domain": e["outcome_domain"],
                "exposure": e["exposure"],
                "comparator": e["comparator"],
                "outcome": e["outcome"],
                "finding": e["finding"],
                "limitation": e["limitation"],
                "measure": e.get("measure"),
                "estimate": e.get("estimate"),
                "unit": e.get("unit"),
                "ci95_low": e.get("ci95_low"),
                "ci95_high": e.get("ci95_high"),
                "estimate_low": e.get("estimate_low"),
                "estimate_high": e.get("estimate_high"),
                "estimate_label": e.get("estimate_label"),
                "estimate_qualifier": e.get("estimate_qualifier"),
                "estimate_note": e.get("estimate_note"),
                "sampling_depth_cm": e.get("sampling_depth_cm"),
                "esm_standardized": esm,
                "transition_status": ts,
            })

        for pub in raw.get("publications", []):
            pub_id = pub["id"]
            if not SLUG_RE.match(pub_id):
                raise ValueError(f"Invalid publication id slug: {pub_id!r}")
            if pub_id in seen_pub_ids:
                raise ValueError(f"Duplicate publication id: {pub_id!r}")
            seen_pub_ids.add(pub_id)
            if not pub.get("title"):
                raise ValueError(f"Missing title for publication {pub_id}")
            if pub.get("year") is not None and not (1850 <= pub["year"] <= 2100):
                raise ValueError(f"Out-of-range year for publication {pub_id}: {pub['year']!r}")
            if pub_types and pub.get("doc_type") not in pub_types:
                raise ValueError(f"Unknown doc_type for publication {pub_id}: {pub.get('doc_type')!r}")
            if pub_statuses and pub.get("status") not in pub_statuses:
                raise ValueError(f"Unknown status for publication {pub_id}: {pub.get('status')!r}")
            if pub.get("doi") is not None and not DOI_RE.match(pub["doi"]):
                raise ValueError(f"Invalid DOI for publication {pub_id}: {pub['doi']!r}")
            if pub.get("url") is not None:
                require_https(pub["url"], f"publication {pub_id}")
            ev_link = pub.get("evidence_id")
            if ev_link is not None and ev_link not in project_ev_ids:
                raise ValueError(f"Publication {pub_id} references unknown evidence_id {ev_link!r} for project {pid}")
            rids = list(pub.get("researcher_ids") or [])
            for rid in rids:
                if rid not in seen_res_ids:
                    raise ValueError(f"Publication {pub_id} references unknown researcher_id {rid!r}")
            publications.append({
                "id": pub_id,
                "project_id": pid,
                "catalog_id": pub.get("catalog_id"),
                "year": pub.get("year"),
                "doc_type": pub["doc_type"],
                "section": pub.get("section"),
                "title": pub["title"],
                "authors": list(pub.get("authors") or []),
                "researcher_ids": rids,
                "venue": pub.get("venue"),
                "doi": pub.get("doi"),
                "url": pub.get("url"),
                "topics": list(pub.get("topics") or []),
                "crops": list(pub.get("crops") or []),
                "outcome": pub.get("outcome"),
                "finding": pub.get("finding"),
                "evidence_basis": pub.get("evidence_basis"),
                "status": pub["status"],
                "evidence_id": ev_link,
            })

        project_pub_ids = {pub["id"] for pub in raw.get("publications", [])}
        for item in raw.get("series", []):
            entry = validate_series(item, pid, series_vocab, seen_source_ids, project_pub_ids, project_ev_ids, seen_series_ids)
            if entry["source_id"] is not None:
                used_sources.add(entry["source_id"])
            series.append(entry)

    for entry in series:
        entry["ref"] = series_ref(entry, publications, sources, evidence)

    unused = sorted(seen_source_ids - used_sources)
    if unused:
        raise ValueError(f"Unused orphan sources in content/sources.json: {unused}")

    return {
        "schema_version": meta["schema_version"],
        "version": version,
        "released_on": meta["released_on"],
        "reviewed_on": meta["reviewed_on"],
        "license": license_info,
        "sources": sources,
        "researchers": researchers,
        "projects": projects,
        "contributions": contributions,
        "evidence": evidence,
        "publications": publications,
        "series": series,
    }


def populate(db, atlas):
    db.executescript(SCHEMA)
    db.executemany("INSERT INTO metadata VALUES (?,?)", [
        ("schema_version", str(atlas["schema_version"])),
        ("reviewed_on", atlas["reviewed_on"]),
        ("version", atlas["version"]),
        ("released_on", atlas["released_on"]),
        ("data_license", atlas["license"]["data"]["id"]),
        ("code_license", atlas["license"]["code"]["id"]),
    ])
    for table in ("sources", "researchers", "projects", "contributions", "evidence", "publications"):
        columns = [col[1] for col in db.execute(f"PRAGMA table_info({table})")]
        rows = []
        for item in atlas.get(table, []):
            row = dict(item)
            if table == "researchers":
                sigs = row.get("collaboration_signals") or []
                row["collaboration_signals"] = "; ".join(sigs) if sigs else None
            elif table == "evidence":
                esm = row.get("esm_standardized")
                row["esm_standardized"] = None if esm is None else (1 if esm else 0)
            elif table == "publications":
                auths = row.get("authors") or []
                row["authors"] = "; ".join(auths) if auths else None
            rows.append(row)
        if rows:
            db.executemany(
                f"INSERT INTO {table} VALUES ({','.join(':' + c for c in columns)})",
                rows,
            )
    for project in atlas["projects"]:
        pid = project["id"]
        db.executemany("INSERT INTO project_sources VALUES (?,?)", [(pid, s) for s in project["sources"]])
        for group in ("topics", "practices", "crops"):
            db.executemany("INSERT INTO project_tags VALUES (?,?,?)", [(pid, group, t) for t in project[group]])
    for pub in atlas.get("publications", []):
        pub_id = pub["id"]
        for group in ("topics", "crops"):
            db.executemany("INSERT INTO publication_tags VALUES (?,?,?)", [(pub_id, group, t) for t in pub.get(group, [])])
        db.executemany(
            "INSERT INTO publication_researchers VALUES (?,?)",
            [(pub_id, rid) for rid in pub.get("researcher_ids", [])],
        )
    for item in atlas.get("series", []):
        db.execute(
            "INSERT INTO series VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (item["id"], item["project_id"], item["measure"], item["unit"], item["outcome_domain"], item["kind"],
             item["reference"], item.get("depth_cm"), item["basis"], item.get("source_id"), item.get("publication_id"),
             item.get("evidence_id"), item.get("note")),
        )
        db.executemany(
            "INSERT INTO series_systems VALUES (?,?,?,?,?)",
            [(item["id"], sys_["key"], sys_["label"], sys_["tone"], idx) for idx, sys_ in enumerate(item["systems"])],
        )
        db.executemany(
            "INSERT INTO series_points VALUES (?,?,?,?,?,?,?)",
            [(item["id"], p["system"], p["year_start"], p["year_end"], p["time_basis"], p.get("period_label"), p["value"])
             for p in item["points"]],
        )
    for table, key in [("researchers", "researcher_id"), ("projects", "project_id")]:
        orphan = db.execute(f"SELECT id FROM {table} EXCEPT SELECT {key} FROM contributions").fetchone()
        if orphan:
            raise ValueError(f"{orphan[0]} has no credited project relationship")
    db.commit()
    if db.execute("PRAGMA foreign_key_check").fetchall() or db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError("Database integrity check failed")


def export_csv(path, atlas):
    people = {r["id"]: r for r in atlas["researchers"]}
    projects = {p["id"]: p for p in atlas["projects"]}
    sources = {s["id"]: s for s in atlas["sources"]}
    columns = [
        "id", "name", "orcid", "role", "institution", "city", "region", "country", "lat", "lng",
        "project_id", "project", "study_design", "category", "period", "topics", "practices", "crops",
        "soil", "soil_group", "climate", "climate_zone", "nutrient_source", "control_arm", "focus",
        "credit_source", "project_sources", "location_type", "reviewed_on", "start_year", "website",
        "outcome_domains", "sampling_depths", "key_findings", "study_limitations", "publications",
    ]
    with path.open("w", newline="", encoding="utf-8") as out:
        writer = csv.DictWriter(out, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for c in atlas["contributions"]:
            p = projects[c["project_id"]]
            r = people[c["researcher_id"]]
            findings = [e for e in atlas["evidence"] if e["project_id"] == p["id"]]
            writer.writerow({
                "id": r["id"],
                "name": r["name"],
                "orcid": r.get("orcid") or "",
                "start_year": p["start_year"],
                "website": sources[c["source_id"]]["url"],
                "outcome_domains": "; ".join(sorted({e["outcome_domain"] for e in findings})),
                "sampling_depths": "; ".join(sorted({e["sampling_depth_cm"] for e in findings if e.get("sampling_depth_cm")})),
                "key_findings": " ".join(e["finding"] for e in findings),
                "study_limitations": " ".join(e["limitation"] for e in findings),
                "publications": "; ".join(sources[e["source_id"]]["title"] + "|" + sources[e["source_id"]]["url"] for e in findings),
                **{k: p[k] for k in ("city", "region", "country", "lat", "lng", "period", "soil", "soil_group", "climate", "climate_zone", "nutrient_source", "control_arm", "focus", "location_type", "category")},
                **{k: "; ".join(p[k]) for k in ("topics", "practices", "crops")},
                **{k: c[k] for k in ("role", "institution", "project_id")},
                "project": p["name"],
                "study_design": p["design"],
                "credit_source": sources[c["source_id"]]["url"],
                "project_sources": "; ".join(sources[s]["url"] for s in p["sources"]),
                "reviewed_on": atlas["reviewed_on"],
            })


def export_publications_csv(path, atlas):
    projects = {p["id"]: p for p in atlas["projects"]}
    columns = [
        "id", "project_id", "project", "catalog_id", "year", "doc_type", "section",
        "authors", "researcher_ids", "title", "venue", "doi", "url",
        "topics", "crops", "outcome", "finding", "evidence_basis", "status", "evidence_id",
    ]
    with path.open("w", newline="", encoding="utf-8") as out:
        writer = csv.DictWriter(out, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for pub in atlas.get("publications", []):
            p = projects[pub["project_id"]]
            writer.writerow({
                "id": pub["id"],
                "project_id": pub["project_id"],
                "project": p["name"],
                "catalog_id": pub.get("catalog_id") if pub.get("catalog_id") is not None else "",
                "year": pub.get("year") if pub.get("year") is not None else "",
                "doc_type": pub["doc_type"],
                "section": pub.get("section") or "",
                "authors": "; ".join(pub.get("authors") or []),
                "researcher_ids": "; ".join(pub.get("researcher_ids") or []),
                "title": pub["title"],
                "venue": pub.get("venue") or "",
                "doi": pub.get("doi") or "",
                "url": pub.get("url") or "",
                "topics": "; ".join(pub.get("topics") or []),
                "crops": "; ".join(pub.get("crops") or []),
                "outcome": pub.get("outcome") or "",
                "finding": pub.get("finding") or "",
                "evidence_basis": pub.get("evidence_basis") or "",
                "status": pub["status"],
                "evidence_id": pub.get("evidence_id") or "",
            })


def export_series_csv(path, atlas):
    """One row per system and period, so the file opens straight into a pivot table."""
    projects = {p["id"]: p for p in atlas["projects"]}
    columns = [
        "series_id", "project_id", "project", "country", "outcome_domain", "measure", "unit", "kind",
        "system_key", "system", "system_tone", "is_reference", "reference_system", "year_start", "year_end",
        "time_basis", "period_label", "value", "depth_cm", "basis", "note",
        "source_title", "source_url", "doi", "publication_id", "evidence_id",
    ]
    with path.open("w", newline="", encoding="utf-8") as out:
        writer = csv.DictWriter(out, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for item in atlas.get("series", []):
            project = projects[item["project_id"]]
            cite = item["ref"]
            systems = {s["key"]: s for s in item["systems"]}
            for point in item["points"]:
                system = systems[point["system"]]
                writer.writerow({
                    "series_id": item["id"],
                    "project_id": item["project_id"],
                    "project": project["name"],
                    "country": project["country"],
                    "outcome_domain": item["outcome_domain"],
                    "measure": item["measure"],
                    "unit": item["unit"],
                    "kind": item["kind"],
                    "system_key": system["key"],
                    "system": system["label"],
                    "system_tone": system["tone"],
                    "is_reference": "yes" if system["key"] == item["reference"] else "no",
                    "reference_system": systems[item["reference"]]["label"],
                    "year_start": point["year_start"],
                    "year_end": point["year_end"],
                    "time_basis": point["time_basis"],
                    "period_label": point.get("period_label") or "",
                    "value": point["value"],
                    "depth_cm": item.get("depth_cm") or "",
                    "basis": item["basis"],
                    "note": item.get("note") or "",
                    "source_title": cite["title"],
                    "source_url": cite["url"] or "",
                    "doi": cite["doi"] or "",
                    "publication_id": item.get("publication_id") or "",
                    "evidence_id": item.get("evidence_id") or "",
                })


def sqlite_snapshot(path):
    con = sqlite3.connect(path)
    try:
        tables = [
            row[0] for row in con.execute(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            ).fetchall()
        ]
        return {t: con.execute(f"SELECT * FROM {t}").fetchall() for t in tables}
    finally:
        con.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate content/ and verify committed data/ exports are up to date without overwriting.",
    )
    args = parser.parse_args()

    catalog = load_content()
    atlas_text = json.dumps(catalog, indent=2, ensure_ascii=False) + "\n"
    # Pages load their scripts and styles under versioned URLs (see build_assets.py).
    trial_pages = {rel: build_assets.version_page(text, ROOT, "../../")
                   for rel, text in build_trial_pages.build_trial_pages(catalog, ROOT).items()}
    index_path = ROOT / "index.html"
    index_text = build_assets.version_page(index_path.read_text(encoding="utf-8"), ROOT, "")
    # Generated text files outside data/: the program seed and the knowledge-graph exports.
    generated = {
        SEED: build_supabase_seed.build_seed(catalog),
        SEED.parent / "setup.sql": build_supabase_seed.build_setup(catalog, SEED.parent / "migrations"),
    }
    generated.update({SEED.parent / "live-upgrade" / name: text
                      for name, text in build_supabase_seed.build_live_upgrade(SEED.parent / "migrations").items()})
    generated.update({ROOT / rel: text for rel, text in build_graph.build_graph_files(catalog).items()})

    with TemporaryDirectory(dir=DATA) as folder:
        tmp = Path(folder)
        (tmp / "atlas.json").write_text(atlas_text, encoding="utf-8")
        db = sqlite3.connect(tmp / "atlas.sqlite")
        try:
            populate(db, catalog)
        finally:
            db.close()
        export_csv(tmp / "researchers.csv", catalog)
        export_publications_csv(tmp / "publications.csv", catalog)
        export_series_csv(tmp / "series.csv", catalog)

        if args.check:
            mismatches = []
            for name in ("atlas.json", "researchers.csv", "publications.csv", "series.csv"):
                current = DATA / name
                if not current.exists() or current.read_text(encoding="utf-8") != (tmp / name).read_text(encoding="utf-8"):
                    mismatches.append(name)
            db_path = DATA / "atlas.sqlite"
            if not db_path.exists() or sqlite_snapshot(db_path) != sqlite_snapshot(tmp / "atlas.sqlite"):
                mismatches.append("atlas.sqlite")
            for rel, html_text in trial_pages.items():
                page_path = ROOT / rel
                if not page_path.exists() or page_path.read_text(encoding="utf-8") != html_text:
                    mismatches.append(rel)
            for path, text in generated.items():
                if not path.exists() or path.read_text(encoding="utf-8") != text:
                    mismatches.append(str(path.relative_to(ROOT)))
            if index_path.read_text(encoding="utf-8") != index_text:
                mismatches.append("index.html (script and style versions)")
            files_json = DATA / "files.json"
            if not files_json.exists() or files_json.read_text(encoding="utf-8") != build_assets.file_sizes(ROOT):
                mismatches.append("data/files.json (download sizes)")
            graph_dir = DATA / "graph"
            stale = sorted(set(graph_dir.glob("*.json")) - set(generated)) if graph_dir.exists() else []
            mismatches.extend(str(path.relative_to(ROOT)) for path in stale)
            if mismatches:
                print(
                    f"Out-of-date exports detected ({', '.join(mismatches)}). "
                    "Run `python3 scripts/build_data.py` and commit the updated files.",
                    file=sys.stderr,
                )
                sys.exit(1)
            print(
                f"OK: {len(catalog['projects'])} projects, {len(catalog['researchers'])} researchers, "
                f"{len(catalog['evidence'])} findings, {len(catalog['series'])} result series, "
                f"{len(catalog['publications'])} archived publications, "
                f"{len(catalog['sources'])} sources, {len(trial_pages)} trial page(s)."
            )
            return

        for name in ("atlas.json", "atlas.sqlite", "researchers.csv", "publications.csv", "series.csv"):
            (tmp / name).replace(DATA / name)
        for rel, html_text in trial_pages.items():
            page_path = ROOT / rel
            page_path.parent.mkdir(parents=True, exist_ok=True)
            page_path.write_text(html_text, encoding="utf-8")
        graph_dir = DATA / "graph"
        if graph_dir.exists():
            for path in set(graph_dir.glob("*.json")) - set(generated):
                path.unlink()
        for path, text in generated.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        if index_path.read_text(encoding="utf-8") != index_text:
            index_path.write_text(index_text, encoding="utf-8")
        # Last, once every download is written.
        (DATA / "files.json").write_text(build_assets.file_sizes(ROOT), encoding="utf-8")
        print(
            f"Built data exports: {len(catalog['projects'])} projects, {len(catalog['researchers'])} researchers, "
            f"{len(catalog['evidence'])} findings, {len(catalog['series'])} result series, "
                f"{len(catalog['publications'])} archived publications, "
            f"{len(catalog['sources'])} sources, {len(trial_pages)} trial page(s)."
        )


if __name__ == "__main__":
    main()

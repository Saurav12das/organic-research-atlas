"""Generate static, SEO-ready institutional trial profile pages under trials/<id>/index.html."""
from collections import Counter
from html import escape
import json
from pathlib import Path
from urllib.parse import urlencode

GITHUB_REPO = "Saurav12das/organic-research-atlas"
SITE_BASE_URL = "https://saurav12das.github.io/organic-research-atlas"


def safe_json_script(obj):
    """Serialize JSON safely for embedding inside an HTML <script> tag."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def coord_digits(project):
    """Decimal places that match what the point stands for.

    Two places (about 1 km) for a town or region; three (about 100 m) for a
    point read off the trial's own field, which is as close as a map click
    on a plot block deserves without a survey."""
    return 3 if project.get("location_type") == "Trial field" else 2


def format_coords(lat, lng, digits=2):
    ns = "N" if lat >= 0 else "S"
    ew = "E" if lng >= 0 else "W"
    return f"{abs(lat):.{digits}f}° {ns}, {abs(lng):.{digits}f}° {ew}"


def signed(n):
    """Explicit plus and a true minus sign, matching the web app."""
    text = f"{abs(n):g}"
    return ("−" + text) if n < 0 else ("+" + text if n > 0 else text)


def scale_of(ev):
    """'pct' or 'ratio' for a finding with a number (one value or a range), None without one."""
    if ev.get("estimate") is None and ev.get("estimate_low") is None:
        return None
    if ev.get("unit") == "pp":
        return "points"
    measure = ev.get("measure") or ""
    return "pct" if ev.get("unit") == "%" or measure.lower().startswith("percent") else "ratio"


def format_value(ev, v, scale):
    """One value on a finding's scale: "+12%", "HR 0.75", "0.297", "4×"."""
    if scale == "pct":
        return signed(v) + "%"
    if scale == "points":
        return signed(v) + " points"
    if ev.get("unit") == "×":
        return f"{v:g}×"
    return (ev["unit"] + " " if ev.get("unit") in ("HR", "RR") else "") + f"{v:g}"


def estimate_parts(ev):
    """{value, label, note, detail} for a finding's number, or None when the source reports none.
    Mirrors estimateParts in js/lib/present.js: a range reads "+16 to +132%", a qualifier "at least +40%"."""
    scale = scale_of(ev)
    if not scale:
        return None
    est, lo, hi = ev.get("estimate"), ev.get("estimate_low"), ev.get("estimate_high")
    if est is not None:
        value = format_value(ev, est, scale)
    elif scale == "pct":
        value = f"{signed(lo)} to {signed(hi)}%"
    elif scale == "points":
        value = f"{signed(lo)} to {signed(hi)} points"
    elif ev.get("unit") == "×":
        value = f"{lo:g}–{hi:g}×"
    else:
        value = f"{format_value(ev, lo, scale)}–{hi:g}"
    if ev.get("estimate_qualifier"):
        value = f"{ev['estimate_qualifier']} {value}"
    low, high = ev.get("ci95_low"), ev.get("ci95_high")
    ci = None
    if low is not None:
        if scale == "pct":
            ci = f"95% CI {signed(low)} to {signed(high)}%"
        elif scale == "points":
            ci = f"95% CI {signed(low)} to {signed(high)} points"
        else:
            ci = f"95% CI {low:g}–{high:g}"
    detail = " · ".join(x for x in (ev.get("measure"), "range reported" if est is None else None, ci) if x)
    return {"value": value, "label": ev.get("estimate_label"), "note": ev.get("estimate_note"), "detail": detail}


def direction(ev):
    """("pos" | "neg" | "mixed" | "zero", label): where a finding's number sits against its comparator.
    Mirrors direction in js/lib/present.js; a range that spans the comparator is "mixed"."""
    scale = scale_of(ev)
    if not scale:
        return None
    base = 1 if scale == "ratio" else 0
    measure = ev.get("measure") or ""
    versus = "than at baseline" if "baseline" in measure.lower() else "than the comparator"
    if ev.get("ci95_low") is not None and ev["ci95_low"] <= base <= ev["ci95_high"]:
        return "zero", "No clear difference: the 95% interval includes none"
    est = ev.get("estimate")
    if est is None:
        lo, hi = ev["estimate_low"], ev["estimate_high"]
        if lo >= base and hi > base:
            return "pos", f"Higher {versus}"
        if hi <= base and lo < base:
            return "neg", f"Lower {versus}"
        return "mixed", f"Both higher and lower {versus}"
    if est > base:
        return "pos", f"Higher {versus}"
    if est < base:
        return "neg", f"Lower {versus}"
    return "zero", "No difference"


def period_text(point):
    start, end = point["year_start"], point["year_end"]
    span = str(start) if start == end else f"{start}–{str(end)[2:]}"
    return f"Reported {span}" if point["time_basis"] == "reported" else span


def series_value(value, unit, relative=False):
    """Format one series value the way the web app does."""
    if relative:
        return signed(round(value, 1)) + "%"
    text = f"{round(value):,}" if abs(value) >= 1000 else f"{round(value, 2 if abs(value) < 10 else 1):g}"
    if unit.startswith("US$"):
        return "$" + text
    if unit.startswith("%"):
        return text + "%"
    return text


def series_table(series):
    """A plain table for one result series. The page script replaces it with a chart."""
    periods = []
    for point in series["points"]:
        key = (point["year_start"], point["year_end"], point["time_basis"])
        if key not in [k for k, _ in periods]:
            periods.append((key, point))
    periods.sort(key=lambda item: (item[0][0], item[0][1]))
    relative = series["kind"] == "relative"
    values = {(pt["system"], pt["year_start"], pt["year_end"], pt["time_basis"]): pt["value"] for pt in series["points"]}
    head = "".join(f'<th scope="col" class="r">{escape(period_text(point))}</th>' for _, point in periods)
    rows = ""
    for system in series["systems"]:
        cells = ""
        for key, _ in periods:
            value = values.get((system["key"], *key))
            if value is None:
                text = "reference" if system["key"] == series["reference"] else ""
            else:
                text = series_value(value, series["unit"], relative)
            cells += f'<td class="r num">{escape(text)}</td>'
        rows += f'<tr><th scope="row">{escape(system["label"])}</th>{cells}</tr>'
    ref = series.get("ref") or {}
    source = (
        f'<a class="ext" href="{escape(ref["url"])}" target="_blank" rel="noopener">{escape(ref.get("label") or "Source")}</a>'
        if ref.get("url") else escape(ref.get("label") or "")
    )
    unit = "% difference from the reference system" if relative else series["unit"]
    depth = f' · {escape(series["depth_cm"])}' if series.get("depth_cm") else ""
    note = f'<p class="sr-note">{escape(series["note"])}</p>' if series.get("note") else ""
    return (
        f'<figure class="sr" data-series="{escape(series["id"])}" id="series-{escape(series["id"])}"><figcaption><h3>{escape(series["measure"])}</h3>'
        f'<p><span>{escape(unit)}{depth}</span></p></figcaption>'
        f'<div class="table-scroll"><table class="plain sr-data"><thead><tr><th scope="col">System</th>{head}</tr></thead>'
        f'<tbody>{rows}</tbody></table></div>'
        f'<div class="sr-foot">{note}<p class="sr-source">{source}</p></div></figure>'
    )


GRAPH_TYPE_NAMES = {
    "finding": ("finding", "findings"), "paper": ("paper", "papers"), "person": ("person", "people"),
    "topic": ("topic", "topics"), "crop": ("crop", "crops"), "system": ("management system", "management systems"),
    "measure": ("result by system", "results by system"), "domain": ("outcome", "outcomes"),
    "practice": ("practice", "practices"), "study": ("study", "studies"),
}


def graph_summary(graph):
    """"187 nodes and 536 links: 71 papers, 26 people, …" for the page text."""
    if not graph:
        return ""
    counts = graph["counts"]
    parts = [
        f"{n} {GRAPH_TYPE_NAMES.get(t, (t, t + 's'))[0 if n == 1 else 1]}"
        for t, n in sorted(counts.items(), key=lambda x: -x[1])
    ]
    return f"{sum(counts.values())} nodes and {len(graph['edges'])} links: " + ", ".join(parts) + "."


def build_trial_html(project, catalog, graph=None):
    pid = project["id"]
    profile = project.get("profile") or {}
    stewardship = project.get("stewardship") or {}
    reviewed_on = catalog["reviewed_on"]
    reviewed_year = int(str(reviewed_on)[:4])
    age = (reviewed_year - project["start_year"]) if project.get("start_year") else None

    sources_by_id = {s["id"]: s for s in catalog["sources"]}
    people_by_id = {r["id"]: r for r in catalog["researchers"]}
    projects_by_id = {p["id"]: p for p in catalog["projects"]}

    team = [c for c in catalog["contributions"] if c["project_id"] == pid]
    team_ids = {c["researcher_id"] for c in team}
    ev_list = sorted(
        [e for e in catalog["evidence"] if e["project_id"] == pid],
        key=lambda e: -(e.get("year") or 0),
    )
    pub_list = [p for p in catalog.get("publications", []) if p["project_id"] == pid]
    series_list = [s for s in catalog.get("series", []) if s["project_id"] == pid]

    cataloged_pubs = [p for p in pub_list if p["status"] != "pending"]
    pending_pubs = [p for p in pub_list if p["status"] == "pending"]
    verified_cnt = sum(1 for p in pub_list if p["status"] == "verified")
    review_cnt = len(pub_list) - verified_cnt

    # Cross-trial researcher bridges via archived publications
    bridge_map = {}
    for pub in pub_list:
        for rid in pub.get("researcher_ids") or []:
            if rid in team_ids:
                continue
            person = people_by_id.get(rid)
            if not person:
                continue
            other_credits = [c for c in catalog["contributions"] if c["researcher_id"] == rid and c["project_id"] != pid]
            if not other_credits:
                continue
            entry = bridge_map.setdefault(rid, {
                "person": person,
                "credits": other_credits,
                "pub_count": 0,
                "years": [],
            })
            entry["pub_count"] += 1
            if pub.get("year"):
                entry["years"].append(pub["year"])
    bridges = sorted(bridge_map.values(), key=lambda x: (-x["pub_count"], x["person"]["name"]))

    # Top recurring archive co-authors
    coauthor_counts = Counter(
        author for pub in cataloged_pubs for author in (pub.get("authors") or [])
    )
    top_coauthors = coauthor_counts.most_common(14)

    # Compare URL (pin this trial plus 3 landmark counterparts)
    compare_ids = [pid]
    for fallback in ("dok", "russell-ranch", "wicst", "beltsville"):
        if fallback != pid and fallback in projects_by_id and len(compare_ids) < 4:
            compare_ids.append(fallback)
    compare_href = f"../../?view=trials&compare={','.join(compare_ids)}"

    # Stewardship status & pre-filled GitHub links
    is_verified_steward = stewardship.get("status") == "institution_verified"
    host_inst = stewardship.get("host_institution") or (team[0]["institution"] if team else project["name"])
    repo_file = stewardship.get("repo_file") or f"content/projects/{pid}.json"
    gh_edit_url = f"https://github.com/{GITHUB_REPO}/blob/main/{repo_file}"
    claim_qs = urlencode({
        "template": "trial-stewardship.yml",
        "title": f"Trial stewardship — {project['name']}",
        "action": "Claim institutional stewardship for this trial page",
        "trial": f"{project['name']} ({pid})",
    })
    gh_claim_url = f"https://github.com/{GITHUB_REPO}/issues/new?{claim_qs}"
    add_pub_qs = urlencode({
        "template": "trial-stewardship.yml",
        "title": f"Add publication — {project['name']}",
        "action": "Add new publications or upload a trial bibliography sheet",
        "trial": f"{project['name']} ({pid})",
    })
    gh_add_pub_url = f"https://github.com/{GITHUB_REPO}/issues/new?{add_pub_qs}"

    # SEO metadata & Schema.org Dataset structured data
    place_parts = [project["city"]]
    if project.get("region") and project["region"] not in project["city"]:
        place_parts.append(project["region"])
    place_parts.append(project["country"])
    place_str = ", ".join(place_parts)
    tagline = profile.get("tagline") or project["focus"]
    page_title = f"{project['name']} — Organic Research Atlas"
    meta_desc = (
        f"{project['name']} ({project['period']}, {place_str}): experimental design, "
        f"treatments, {len(cataloged_pubs)} indexed publications, comparative soil & yield findings, "
        f"and institutional stewardship."
    )
    canonical_url = f"{SITE_BASE_URL}/trials/{pid}/"

    json_ld = {
        "@context": "https://schema.org",
        "@type": "Dataset",
        "name": project["name"],
        "description": tagline,
        "url": canonical_url,
        "temporalCoverage": f"{project['start_year']}/.." if project.get("start_year") else project["period"],
        "spatialCoverage": {
            "@type": "Place",
            "name": place_str,
            "geo": {
                "@type": "GeoCoordinates",
                "latitude": project["lat"],
                "longitude": project["lng"],
            },
        },
        "creator": {
            "@type": "Organization",
            "name": host_inst,
            "url": stewardship.get("steward_url") or sources_by_id[project["sources"][0]]["url"],
        },
        "keywords": sorted(set(project.get("topics", []) + project.get("practices", []) + project.get("crops", []))),
        "isPartOf": {
            "@type": "WebSite",
            "name": "Organic Research Atlas",
            "url": f"{SITE_BASE_URL}/",
        },
    }

    # ---------- Page fragments ----------
    category = project.get("category") or "field"
    cat_cls = f"cat-{category if category in ('field', 'diet', 'cohort') else 'field'}"
    treatments = profile.get("treatments") or []
    milestones = profile.get("milestones") or []
    datasets = profile.get("datasets") or []
    official_url = stewardship.get("steward_url") or sources_by_id[project["sources"][0]]["url"]
    span_text = f"Running since {project['start_year']} · {age} years" if age is not None else project["period"]

    def ext_link(url, label, cls="ext"):
        return f'<a class="{cls}" href="{escape(url)}" target="_blank" rel="noopener">{label}</a>'

    # At a glance
    facts = [
        ("Established", f"{project['start_year']}" if project.get("start_year") else project["period"]),
        ("Location", escape(place_str) + '<br><span class="muted">' + format_coords(project["lat"], project["lng"], coord_digits(project)) + ", approximate</span>"
            + (f'<br><small class="muted loc-note">{escape(project["location_note"])}</small>' if project.get("location_note") else "")),
        ("Site", escape(profile["site_area"]) if profile.get("site_area") else None),
        ("Plots", escape(", ".join(x for x in (profile.get("plot_count"), profile.get("replications")) if x)) or None),
        ("Climate", escape(project.get("climate") or project.get("climate_zone") or "") or None),
        ("Soil", escape(project.get("soil") or project.get("soil_group") or "") or None),
        ("Crops", escape(", ".join(project.get("crops") or [])) or None),
        ("Organic system", escape(project.get("nutrient_source") or "") or None),
        ("Compared with", escape(project.get("control_arm") or "") or None),
    ]
    facts_html = "".join(f"<dt>{label}</dt><dd>{value}</dd>" for label, value in facts if value)

    # Design: one column per cropping system, one row per management factor
    treatments_html = ""
    if treatments:
        head_cells = "".join(
            f'<th scope="col" class="{"is-control" if tr.get("tone") == "conventional" else cat_cls}">'
            f'<span class="kicker">{escape(tr["code"])}</span><b>{escape(tr["name"])}</b></th>'
            for tr in treatments
        )
        rows = "".join(
            f'<tr><th scope="row">{label}</th>' + "".join(f"<td>{escape(tr[key])}</td>" for tr in treatments) + "</tr>"
            for label, key in (
                ("Fertility", "fertility"), ("Rotation", "rotation"), ("Tillage", "tillage"), ("Weeds and pests", "weed_control"),
            )
        )
        treatments_html = (
            '<h3 class="h-sub">Cropping systems compared</h3>'
            f'<div class="table-scroll"><table class="compare treatments" style="--cols:{len(treatments)}">'
            f"<thead><tr><td></td>{head_cells}</tr></thead><tbody>{rows}</tbody></table></div>"
        )
    measured_html = ""
    if profile.get("measured_domains"):
        items = "".join(f"<li>{escape(item)}</li>" for item in profile["measured_domains"])
        measured_html = f'<h3 class="h-sub">What is measured</h3><ul class="measured">{items}</ul>'

    milestones_html = "".join(
        f'<li><span class="ms-year num">{escape(str(m["year"]))}</span>'
        f'<div><b>{escape(m["title"])}</b><p>{escape(m["detail"])}</p></div></li>'
        for m in milestones
    )

    # Findings (same markup as the Evidence view)
    transition_labels = {
        "Mature (>=5 yrs)": "Established system, 5+ years",
        "Conversion (<5 yrs)": "Conversion years",
        "Transition + established": "Conversion and established years",
    }
    findings_html = ""
    for ev in ev_list:
        src = sources_by_id.get(ev["source_id"], {})
        chips = []
        if ev.get("sampling_depth_cm"):
            chips.append(f'<span class="badge">Depth {escape(ev["sampling_depth_cm"])}</span>')
        if ev.get("esm_standardized") is True:
            chips.append('<span class="badge badge-strong">Equivalent soil mass</span>')
        elif ev.get("esm_standardized") is False:
            chips.append('<span class="badge">Fixed depth</span>')
        if transition_labels.get(ev.get("transition_status")):
            chips.append(f'<span class="badge">{transition_labels[ev["transition_status"]]}</span>')
        est = estimate_parts(ev)
        way = direction(ev)
        note_html = f'<span class="estimate-note">{escape(ev["estimate_note"])}</span>' if ev.get("estimate_note") else ""
        if est:
            label_html = f'<span class="estimate-label">{escape(est["label"])}</span>' if est["label"] else ""
            estimate_html = (
                f'<div class="estimate"><span class="estimate-dir"><i aria-hidden="true"></i>{escape(way[1])}</span>'
                f'<strong>{escape(est["value"])}</strong>{label_html}<span class="estimate-detail">{escape(est["detail"])}</span>{note_html}</div>'
            )
        else:
            estimate_html = f'<div class="estimate estimate-none"><span>Reported without a single effect size</span>{note_html}</div>'
        linked = [s for s in series_list if s.get("evidence_id") == ev["id"]]
        series_html = (
            '<p class="finding-series"><b>Values for each system:</b> '
            + " · ".join(f'<a href="#series-{escape(s["id"])}">{escape(s["measure"])}</a>' for s in linked) + "</p>"
        ) if linked else ""
        foot = (ext_link(src["url"], "Read the source") if src.get("url") else "") + (
            f'<span class="doi">doi:{escape(src["doi"])}</span>' if src.get("doi") else ""
        )
        year_html = f'<span class="num">{ev["year"]}</span>' if ev.get("year") else ""
        chips_html = f'<div class="method">{"".join(chips)}</div>' if chips else ""
        caveat_html = f'<p class="caveat"><b>Caveat.</b> {escape(ev["limitation"])}</p>' if ev.get("limitation") else ""
        findings_html += (
            f'<article class="finding dir-{way[0] if way else "none"}" id="finding-{escape(ev["id"])}" data-finding="{escape(ev["id"])}">'
            f'<div class="finding-meta"><span class="domain">{escape(ev["outcome_domain"])}</span>{year_html}</div>'
            f'<div class="finding-main"><h4>{escape(ev["outcome"])}</h4>'
            f'<p class="finding-vs"><b>{escape(ev["exposure"])}</b> <span>compared with</span> <b>{escape(ev["comparator"])}</b></p>'
            f'<p class="finding-text">{escape(ev["finding"])}</p>{chips_html}{caveat_html}{series_html}</div>'
            f'<div class="finding-aside">{estimate_html}<div class="finding-foot">{foot}'
            f'<span class="cite-links"><button type="button" class="link-btn" data-cite="{escape(ev["id"])}">Copy citation</button>'
            f'<button type="button" class="link-btn" data-cite-bib="{escape(ev["id"])}">BibTeX</button></span></div></div>'
            "</article>"
        )

    # Publication archive: every record is in the HTML; the script only filters it
    status_labels = {
        "verified": ("Checked against source", "badge-strong"),
        "measures_only": ("Measures only", "badge-warn"),
        "catalog_only": ("Title only", "badge-warn"),
        "pending": ("Pending details", "badge-warn"),
    }
    # Newest first; records still waiting for details go last
    pubs_sorted = sorted(pub_list, key=lambda x: (x["status"] == "pending", -(x.get("year") or 0), x.get("title") or ""))
    pubs_html = ""
    for pub in pubs_sorted:
        link = f'https://doi.org/{pub["doi"]}' if pub.get("doi") else (pub.get("url") or "")
        title_html = (
            ext_link(link, escape(pub["title"]), "pub-title ext") if link else f'<span class="pub-title">{escape(pub["title"])}</span>'
        )
        by = escape("; ".join(pub.get("authors") or []))
        if pub.get("venue"):
            by += (" · " if by else "") + f'<i>{escape(pub["venue"])}</i>'
        label, badge_cls = status_labels.get(pub["status"], status_labels["pending"])
        summary = pub.get("finding") or (f'Measured: {pub["outcome"]}.' if pub.get("outcome") else "")
        tags = (
            f'<span class="badge">{escape(pub["doc_type"])}</span>'
            f'<span class="badge {badge_cls}">{label}</span>'
            + "".join(f'<span class="tag">{escape(t)}</span>' for t in pub.get("topics") or [])
        )
        pubs_html += (
            f'<article class="pub" id="pub-{escape(pub["id"])}" data-pub="{escape(pub["id"])}" data-year="{pub.get("year") or ""}" '
            f'data-type="{escape(pub["doc_type"])}" data-status="{escape(pub["status"])}" '
            f'data-topics="{escape("|".join(pub.get("topics") or []))}">'
            f'<span class="pub-year num">{pub.get("year") or "n.d."}</span><div class="pub-main">{title_html}'
            + (f'<p class="pub-by">{by}</p>' if by else "")
            + (f'<p class="pub-finding">{escape(summary)}</p>' if summary else "")
            + f'<div class="pub-tags">{tags}</div>'
            f'<p class="cite-links"><button type="button" class="link-btn" data-cite-pub="{escape(pub["id"])}">Copy citation</button>'
            f'<button type="button" class="link-btn" data-cite-pub-bib="{escape(pub["id"])}">BibTeX</button></p>'
            "</div></article>"
        )

    year_counts = Counter(p["year"] for p in pub_list if p.get("year"))
    yearbars_html = ""
    year_axis_html = ""
    if year_counts:
        first_year, last_year = min(year_counts), max(max(year_counts), reviewed_year)
        peak = max(year_counts.values())
        n_years = last_year - first_year + 1
        for year in range(first_year, last_year + 1):
            n = year_counts.get(year, 0)
            yearbars_html += (
                f'<button type="button" class="yb" data-year="{year}" data-n="{n}" aria-pressed="false" '
                f'aria-label="{year}: {n} {"paper" if n == 1 else "papers"}"{" disabled" if not n else ""}>'
                f'<i style="height:{(n / peak * 100):.1f}%"><b style="height:100%"></b></i></button>'
            )
        year_axis_html = "".join(
            f'<span style="left:{((year - first_year + 0.5) / n_years * 100):.2f}%">{year}</span>'
            for year in range(first_year, last_year + 1) if year % 5 == 0
        )
    else:
        peak = 0

    topic_counts = Counter(t for p in pub_list for t in (p.get("topics") or []))
    topic_options = "".join(
        f'<option value="{escape(t)}">{escape(t)} ({n})</option>' for t, n in sorted(topic_counts.items(), key=lambda x: (-x[1], x[0]))
    )
    type_counts = Counter(p["doc_type"] for p in pub_list)
    type_options = "".join(
        f'<option value="{escape(t)}">{escape(t)} ({n})</option>' for t, n in sorted(type_counts.items(), key=lambda x: (-x[1], x[0]))
    )
    coauthors_html = "".join(
        f'<button type="button" class="chip" data-author="{escape(name)}" aria-pressed="false">{escape(name)}<span class="n">{cnt}</span></button>'
        for name, cnt in top_coauthors[:10]
    )
    pub_years = sorted(year_counts)
    archive_summary = (
        f"{len(pub_list)} papers, reports and theses from {pub_years[0]} to {pub_years[-1]}. "
        f"{verified_cnt} have a summary checked against the source, {review_cnt - len(pending_pubs)} are listed by title or measures only"
        + (f", and {len(pending_pubs)} {'is' if len(pending_pubs) == 1 else 'are'} waiting for details." if pending_pubs else ".")
    ) if pub_list else ""

    # People
    team_html = ""
    for c in team:
        person = people_by_id[c["researcher_id"]]
        src = sources_by_id.get(c["source_id"], {})
        links = []
        if person.get("orcid"):
            links.append(ext_link(f'https://orcid.org/{person["orcid"]}', "ORCID"))
        if src.get("url"):
            links.append(ext_link(src["url"], "Credit source"))
        team_html += (
            f'<li class="person"><a class="person-name" href="../../?view=network&amp;person={escape(person["id"])}">{escape(person["name"])}</a>'
            f'<span class="person-role">{escape(c["role"])}, {escape(c["institution"])}</span>'
            f'<span class="person-links">{" ".join(links)}</span></li>'
        )
    bridges_html = ""
    for b in bridges:
        person = b["person"]
        other_names = ", ".join(projects_by_id[c["project_id"]]["name"] for c in b["credits"])
        other_insts = ", ".join(sorted({c["institution"] for c in b["credits"]}))
        years = sorted(set(b["years"]))
        yr_span = f", {years[0]} to {years[-1]}" if len(years) > 1 else (f", {years[0]}" if years else "")
        surname = person["name"].split()[-1]
        bridges_html += (
            f'<li class="person"><a class="person-name" href="../../?view=network&amp;person={escape(person["id"])}">{escape(person["name"])}</a>'
            f'<span class="person-role">{escape(other_insts)}. Credited at {escape(other_names)}.</span>'
            f'<span class="person-links"><button type="button" class="link-btn" data-author="{escape(surname)}">'
            f'{b["pub_count"]} {"paper" if b["pub_count"] == 1 else "papers"} here{yr_span}</button></span></li>'
        )

    # Data and stewardship
    datasets_html = "".join(
        f'<li>{ext_link(ds["url"], escape(ds["title"]))}<span class="badge">{escape(ds["kind"])}</span>'
        f'<p>{escape(ds["note"])}</p></li>'
        for ds in datasets
    )
    sql_snippet = (
        "SELECT year, doc_type, authors, title, doi\n"
        "FROM publications\n"
        f"WHERE project_id = '{pid}' AND status = 'verified'\n"
        "ORDER BY year DESC;"
    )
    sample_archive = stewardship.get("sample_archive") or ""
    steward_status = (
        f"This page is maintained by {escape(host_inst)}."
        if is_verified_steward
        else f"This page is compiled by the atlas from public sources. {escape(host_inst)} has not yet reviewed it."
    )
    steward_person = ""
    if stewardship.get("steward_name"):
        steward_person = (
            f'<p class="note-line">Trial contact: {escape(stewardship["steward_name"])}'
            + (f', {escape(stewardship["steward_role"])}' if stewardship.get("steward_role") else "")
            + f'. Last checked {escape(stewardship.get("last_verified") or reviewed_on)}.</p>'
        )

    # Data the page script needs for citations and the site map
    trial_source_ids = set(project["sources"]) | {c["source_id"] for c in team} | {e["source_id"] for e in ev_list}
    client_payload = {
        "project": {
            "id": pid, "name": project["name"], "city": project["city"], "country": project["country"],
            "lat": project["lat"], "lng": project["lng"], "period": project["period"], "category": category,
        },
        "team": [people_by_id[c["researcher_id"]]["name"] for c in team],
        "evidence": ev_list,
        "series": series_list,
        "span": {"start": project.get("start_year"), "end": reviewed_year},
        "publications": pub_list,
        "sources": [sources_by_id[sid] for sid in sorted(trial_source_ids) if sid in sources_by_id],
    }

    nav_items = [("design", "Design", None)]
    if milestones:
        nav_items.append(("milestones", "Milestones", None))
    if graph:
        nav_items.append(("graph", "Knowledge graph", None))
        nav_items.append(("shared", "From the team", None))
    if series_list:
        nav_items.append(("results", "Results by system", len(series_list)))
    if ev_list:
        nav_items.append(("findings", "Findings", len(ev_list)))
    if pub_list:
        nav_items.append(("publications", "Publications", len(pub_list)))
    nav_items.append(("people", "People", len(team) + len(bridges)))
    nav_items.append(("stewardship", "Data and stewardship", None))
    # "From the team" lists items shared through program sign-in; the page script shows it
    # only when sign-in is switched on (js/config.js), so it stays hidden on a plain copy.
    subnav_html = "".join(
        f'<a href="#{anchor}"' + (" hidden" if anchor == "shared" else "") + f'>{label}'
        + (f' <span class="n">{count}</span>' if count is not None else "") + "</a>"
        for anchor, label, count in nav_items
    )

    # Name the document the design statement was checked against, directly under that statement
    design_source = profile.get("design_source") or {}
    design_src = sources_by_id.get(design_source.get("source_id"), {})
    design_source_html = ""
    if design_src.get("url") and profile.get("experimental_design"):
        who = design_src["title"].split(" · ")[0]
        cited_pub = next((pb for pb in pub_list if design_src.get("doi") and (pb.get("doi") or "").lower() == design_src["doi"].lower()), None)
        label = f"{who} {cited_pub['year']}" if cited_pub and cited_pub.get("year") else who
        detail = f', {escape(design_source["detail"])}' if design_source.get("detail") else ""
        design_source_html = f'<p class="design-source">Design as described in {ext_link(design_src["url"], escape(label))}{detail}.</p>'
    design_html = "".join(
        f'<p class="prose">{escape(profile[key])}</p>' + (design_source_html if key == "experimental_design" else "")
        for key in ("experimental_design", "established_context") if profile.get(key)
    ) or f'<p class="prose">{escape(project["focus"])}</p>'
    graph_section = (
        '<section class="block" id="graph"><div class="block-head"><div><h2>Knowledge graph</h2>'
        f'<p>How this trial\'s systems, findings, papers, people, crops and topics connect. {escape(graph_summary(graph))} '
        'Every link names the source it rests on. Items the trial team shares after signing in join the graph as they are published.</p></div>'
        f'<div class="block-tools"><a class="btn" href="../../data/graph/{escape(pid)}.json" download>Graph as JSON</a>'
        '<a class="btn" href="../../data/knowledge-graph.jsonl" download>All studies, one sentence per link (JSONL)</a></div></div>'
        f'<div id="kg-root" data-graph="../../data/graph/{escape(pid)}.json" data-program="{escape(pid)}"><p class="note-line">The interactive graph needs JavaScript. '
        f'The same graph is available as <a href="../../data/graph/{escape(pid)}.json">JSON</a>.</p></div>'
        '</section>'
        f'<section class="block" id="shared" hidden data-program="{escape(pid)}"><div class="block-head"><div><h2>From the trial team</h2>'
        '<p>Papers, findings, datasets and news shared by the people who run this trial, after a program lead approved them. '
        'Each carries its author\'s name and licence, and joins the knowledge graph above.</p></div>'
        f'<div class="block-tools"><a class="btn btn-primary" href="../../?view=programs&amp;program={escape(pid)}&amp;tab=share">Share something</a>'
        f'<a class="btn" href="../../?view=programs&amp;program={escape(pid)}">Team workspace</a></div></div>'
        '<div class="items" id="shared-items"></div></section>'
    ) if graph else ""
    milestones_section = (
        f'<section class="block" id="milestones"><div class="block-head"><div><h2>Milestones</h2></div></div>'
        f'<ol class="milestones">{milestones_html}</ol></section>'
    ) if milestones else ""
    results_section = (
        f'<section class="block" id="results"><div class="block-head"><div><h2>Results by system</h2>'
        f'<p>{len(series_list)} {"measure" if len(series_list) == 1 else "measures"} reported for each management system, with the period each value covers. '
        'Every number is copied from a published source; none is read off a chart.</p></div>'
        '<div class="block-tools" id="series-tools"><a class="btn" href="../../data/series.csv" download>Download as CSV</a></div></div>'
        '<div id="series-coverage"></div>'
        f'<div class="series-grid" id="series-grid">{"".join(series_table(s) for s in series_list)}</div></section>'
    ) if series_list else ""
    findings_section = (
        f'<section class="block" id="findings"><div class="block-head"><div><h2>Findings</h2>'
        f'<p>{len(ev_list)} published {"comparison" if len(ev_list) == 1 else "comparisons"} indexed from this trial, each with its main caveat. '
        f'<a href="../../?view=evidence">See findings from every study</a>.</p></div></div>'
        f'<div class="findings-wide">{findings_html}</div></section>'
    ) if ev_list else ""
    publications_section = (
        f'<section class="block" id="publications"><div class="block-head"><div><h2>Publication archive</h2>'
        f'<p>{archive_summary}</p></div>'
        f'<div class="block-tools"><a class="btn" href="../../data/publications.csv" download>Download as CSV</a></div></div>'
        f'<figure class="chart panel yearchart"><figcaption><h3>Papers per year</h3>'
        f'<p>Select a year to see its papers. Tallest bar: {peak} papers.</p></figcaption>'
        f'<div class="yearbars" id="pub-years">{yearbars_html}</div>'
        f'<div class="yearaxis" aria-hidden="true">{year_axis_html}</div></figure>'
        '<figure class="chart panel" id="pub-heat" hidden></figure>'
        '<div class="filterbar" id="pub-filters">'
        '<label class="search-field"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="m10.6 10.6 3.2 3.2"/></svg>'
        '<span class="sr-only">Search this archive</span>'
        '<input class="field" id="pub-q" type="search" placeholder="Search titles, authors and findings" autocomplete="off"></label>'
        f'<label><span class="sr-only">Topic</span><select class="select" id="pub-topic"><option value="">All topics</option>{topic_options}</select></label>'
        f'<label><span class="sr-only">Type</span><select class="select" id="pub-type"><option value="">All types</option>{type_options}</select></label>'
        '<label class="check"><input type="checkbox" id="pub-verified">Checked summaries only</label>'
        '<span class="filterbar-count" id="pub-count" aria-live="polite"></span>'
        '<button type="button" class="btn btn-ghost btn-sm" id="pub-clear" hidden>Clear filters</button></div>'
        f'<div class="chips pub-authors" id="pub-authors"><span class="chips-label">Frequent authors</span>{coauthors_html}</div>'
        f'<div class="pub-list" id="pub-list">{pubs_html}</div>'
        '<div class="empty panel" id="pub-empty" hidden><strong>No papers match.</strong>Try a broader search or clear the filters.</div>'
        '<p class="pub-more"><button type="button" class="btn" id="pub-more" hidden></button></p>'
        "</section>"
    ) if pub_list else ""
    bridges_block = (
        f'<div><h3 class="h-sub">Researchers from other studies who publish here</h3><ul class="people-list">{bridges_html}</ul></div>'
    ) if bridges else ""
    datasets_block = (
        f'<div><h3 class="h-sub">Datasets and reports</h3><ul class="dataset-list">{datasets_html}</ul></div>'
    ) if datasets else ""
    samples_block = (
        f'<div><h3 class="h-sub">Sample archive</h3><p class="prose">{escape(sample_archive)}</p></div>'
    ) if sample_archive else ""

    brand_svg = (
        '<svg viewBox="0 0 32 32" aria-hidden="true">'
        '<rect x="3" y="3" width="8" height="8" fill="#fff"/><rect x="12" y="3" width="8" height="8" fill="#7fcfa6"/><rect x="21" y="3" width="8" height="8" fill="#fff"/>'
        '<rect x="3" y="12" width="8" height="8" fill="#7fcfa6"/><rect x="12" y="12" width="8" height="8" fill="#f6c445"/><rect x="21" y="12" width="8" height="8" fill="#7fcfa6"/>'
        '<rect x="3" y="21" width="8" height="8" fill="#fff"/><rect x="12" y="21" width="8" height="8" fill="#7fcfa6"/><rect x="21" y="21" width="8" height="8" fill="#fff"/>'
        "</svg>"
    )
    # The numbers worth knowing first; each tile jumps to its section.
    stat_items = [
        (str(age) if age is not None else "", "yr" if age is not None else "", "of records, since " + str(project.get("start_year") or ""), "field", "#design"),
        (str(len(treatments)), "", "cropping systems compared", "sun", "#design") if treatments else None,
        (str(len(series_list)), "", "results by system", "straw", "#results") if series_list else None,
        (str(len(ev_list)), "", "indexed finding" if len(ev_list) == 1 else "indexed findings", "clover", "#findings") if ev_list else None,
        (str(len(pub_list)), "", "archived papers", "cool", "#publications") if pub_list else None,
    ]
    stats_html = "".join(
        f'<a class="stat stat--{tone}" href="{href}"><b>{escape(value)}{f"<small>{unit}</small>" if unit else ""}</b><span>{escape(label)}</span></a>'
        for value, unit, label, tone, href in (item for item in stat_items if item and item[0])
    )
    license_info = catalog.get("license") or {}
    data_license = license_info.get("data") or {}
    code_license = license_info.get("code") or {}
    version = catalog.get("version") or ""
    foot_left = "<span>Organic Research Atlas" + (f" · version {escape(version)}" if version else "") + "</span>"
    if data_license:
        foot_left += (
            f'<span>Data <a class="ext" href="{escape(data_license["url"])}" target="_blank" rel="license noopener">'
            f'{escape(data_license["id"].replace("-", " "))}</a></span>'
        )
    if code_license:
        foot_left += (
            f'<span>Code <a class="ext" href="https://github.com/{GITHUB_REPO}/blob/main/LICENSE" target="_blank" rel="noopener">'
            f'{escape(code_license["id"])}</a></span>'
        )
    search_svg = (
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">'
        '<circle cx="7" cy="7" r="4.6"/><path d="m10.6 10.6 3.2 3.2"/></svg>'
    )
    tab_icons = {
        "map": '<path d="M8 14s4.5-4.1 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.9 8 14 8 14Z"/><circle cx="8" cy="6.5" r="1.6"/>',
        "evidence": '<path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6"/>',
        "connections": '<circle cx="3.5" cy="4" r="1.5"/><circle cx="3.5" cy="12" r="1.5"/><circle cx="12.5" cy="8" r="1.5"/><path d="M5 4c3 0 3 4 6 4M5 12c3 0 3-4 6-4"/>',
        "trials": '<path d="M2.5 4h7M5.5 8h8M3.5 12h6"/>',
        "people": '<circle cx="6" cy="5.5" r="2.2"/><path d="M2 13c.4-2.2 2-3.4 4-3.4s3.600 1.200 4 3.400"/><circle cx="11.5" cy="6.2" r="1.7"/><path d="M11.3 9.6c1.5.1 2.500 1.100 2.800 2.900"/>',
        "data": '<ellipse cx="8" cy="4.2" rx="5" ry="1.9"/><path d="M3 4.2v7.6c0 1 2.200 1.900 5 1.900s5-.9 5-1.900V4.2M3 8c0 1 2.200 1.900 5 1.900s5-.9 5-1.900"/>',
    }
    nav_links = [
        ("map", "Map", "../../"), ("evidence", "Evidence", "../../?view=evidence"),
        ("connections", "Connections", "../../?view=connections"), ("trials", "Trials", "../../?view=trials"),
        ("people", "People", "../../?view=network"), ("data", "Data", "../../?view=data"),
    ]
    tab_labels = {"connections": "Links"}  # the tab bar has room for five letters
    current = ' aria-current="page"'
    # About sits in the top bar and the footer; the phone tab bar keeps six tabs and shows it as an icon up top.
    topnav_html = "".join(
        f'<a href="{href}"{current if key == "trials" else ""}>{label}</a>'
        for key, label, href in nav_links[:5] + [("programs", "Programs", "../../?view=programs")] + nav_links[5:] + [("about", "About", "../../?view=about")]
    )
    tabbar_html = "".join(
        f'<a href="{href}"{current if key == "trials" else ""}>'
        f'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{tab_icons[key]}</svg>{tab_labels.get(key, label)}</a>'
        for key, label, href in nav_links
    )

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#063f2a">
  <title>{escape(page_title)}</title>
  <meta name="description" content="{escape(meta_desc)}">
  <link rel="canonical" href="{escape(canonical_url)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="{escape(page_title)}">
  <meta property="og:description" content="{escape(meta_desc)}">
  <meta property="og:url" content="{escape(canonical_url)}">
  <link rel="icon" href="../../assets/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="../../assets/fonts/libre-franklin-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="../../assets/fonts/besley-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="../../vendor/leaflet/leaflet.css">
  <link rel="stylesheet" href="../../css/atlas.css">
  <script type="application/ld+json">{safe_json_script(json_ld)}</script>
</head>
<body class="trial-page">
  <a class="skip-link" href="#main">Skip to content</a>

  <header class="topbar">
    <a class="brand" href="../../" aria-label="Organic Research Atlas, home">{brand_svg}<span>Organic Research Atlas</span></a>
    <nav class="nav" aria-label="Sections">{topnav_html}</nav>
    <div class="topbar-tools">
      <button type="button" class="search-trigger" id="archive-search-open" aria-label="Search this trial's papers">{search_svg}<span>Search this trial's papers</span><kbd>/</kbd></button>
      <a class="topbar-icon only-narrow" href="../../?view=about" aria-label="About and contact" title="About and contact"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.7"/><path d="M8 7.3v3.5M8 5.2v.1"/></svg></a>
      <a class="btn btn-sun" href="../../?view=contribute" id="contribute-link" aria-label="Add a study">Add<span class="hide-narrow">a study</span></a>
    </div>
  </header>

  <main id="main">
    <header class="hero hero--trial"><div class="hero-in">
      <div class="trial-head">
        <nav class="crumb" aria-label="Breadcrumb"><a href="../../?view=trials">Trials</a><span aria-hidden="true">/</span><span>{escape(project["name"])}</span></nav>
        <p class="detail-kicker"><i class="dot {cat_cls}"></i><span class="kicker">{escape(project["design"])}</span><span class="badge">{escape(span_text)}</span></p>
        <h1>{escape(project["name"])}</h1>
        <p class="trial-lead">{escape(tagline)}</p>
        <div class="detail-actions">
          <a class="btn btn-primary" href="{escape(compare_href)}">Compare with other trials</a>
          <a class="btn" href="../../?trial={escape(pid)}">Open on the map</a>
          {ext_link(official_url, "Official trial site", "btn ext")}
        </div>
      </div>
      <div class="stats">{stats_html}</div>
    </div></header>

    <div class="page">
    <nav class="subnav" aria-label="On this page">{subnav_html}</nav>

    <div class="trial-layout">
      <div class="trial-main">
        <section class="block block-flush" id="design">
          <div class="block-head"><div><h2>Design</h2></div></div>
          {design_html}
          {treatments_html}
          {measured_html}
        </section>

        {milestones_section}

        {graph_section}

        {results_section}

        {findings_section}

        {publications_section}

        <section class="block" id="people">
          <div class="block-head"><div><h2>People</h2></div></div>
          <div class="cols-2">
            <div><h3 class="h-sub">Credited at this trial</h3><ul class="people-list">{team_html}</ul></div>
            {bridges_block}
          </div>
        </section>

        <section class="block" id="stewardship">
          <div class="block-head"><div><h2>Data and stewardship</h2></div></div>
          <div class="cols-2">
            {datasets_block}
            <div>
              {samples_block}
              <h3 class="h-sub">Query this trial's papers</h3>
              <pre class="code"><code>{escape(sql_snippet)}</code></pre>
              <p class="note-line">Run it against <a href="../../data/atlas.sqlite" download>atlas.sqlite</a>, or see <a href="../../?view=data">all downloads</a>.</p>
            </div>
          </div>
          <div class="steward panel">
            <div>
              <h3 class="h-sub">Who maintains this page</h3>
              <p>{steward_status} Trial staff can take it over, correct it or add papers. Every change is reviewed in the open on GitHub.</p>
              {steward_person}
            </div>
            <div class="btn-row">
              {ext_link(gh_claim_url, "Claim institutional stewardship", "btn btn-primary ext")}
              {ext_link(gh_add_pub_url, "Submit papers", "btn ext")}
              {ext_link(gh_edit_url, "View the record on GitHub", "btn ext")}
            </div>
          </div>
        </section>
      </div>

      <aside class="trial-aside" aria-label="At a glance">
        <div class="trial-map" id="trial-map" role="img" aria-label="Map showing the approximate location of the trial in {escape(place_str)}"></div>
        <dl class="facts">{facts_html}</dl>
        <p class="note-line">Sources reviewed {escape(reviewed_on)}. Schema version {catalog["schema_version"]}.</p>
      </aside>
    </div>
    </div>
  </main>

  <footer class="app-foot">
    <span>{foot_left}</span>
    <span><a href="../../">Map</a><a href="../../?view=trials">All trials</a><a href="../../?view=data">Download the data</a><a href="../../?view=about">About and contact</a>
      <a class="ext" href="https://github.com/{GITHUB_REPO}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">What changed</a></span>
  </footer>

  <nav class="tabbar" aria-label="Sections">{tabbar_html}</nav>
  <div class="tooltip" id="tooltip" role="tooltip" hidden></div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <script id="trial-data" type="application/json">{safe_json_script(client_payload)}</script>
  <script src="../../vendor/leaflet/leaflet.js"></script>
  <script src="../../js/config.js"></script>
  <script type="module" src="../../js/trial-page.js"></script>
</body>
</html>
"""


def build_trial_pages(catalog, output_root):
    """Render static HTML for all projects defining a dedicated `profile` block.

    Returns a dict mapping relative path (e.g. 'trials/rodale-fst/index.html') to HTML text.
    """
    import build_graph  # imported here: build_graph uses this module's direction()

    graphs = {
        rel.split("/")[-1][:-5]: json.loads(text)
        for rel, text in build_graph.build_graph_files(catalog).items() if rel.startswith("data/graph/")
    }
    rendered = {}
    for project in catalog["projects"]:
        if not project.get("profile"):
            continue
        rel = f"trials/{project['id']}/index.html"
        rendered[rel] = build_trial_html(project, catalog, graphs.get(project["id"]))
    return rendered

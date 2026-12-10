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


def format_coords(lat, lng):
    ns = "N" if lat >= 0 else "S"
    ew = "E" if lng >= 0 else "W"
    return f"{abs(lat):.2f}° {ns}, {abs(lng):.2f}° {ew}"


def build_trial_html(project, catalog):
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

    cataloged_pubs = [p for p in pub_list if p["status"] != "pending"]
    pending_pubs = [p for p in pub_list if p["status"] == "pending"]
    journal_cnt = sum(1 for p in pub_list if p["doc_type"] in ("Journal article", "Preprint"))
    report_cnt = sum(1 for p in pub_list if p["doc_type"] == "Report / synthesis")
    chapter_cnt = sum(1 for p in pub_list if p["doc_type"] == "Chapter / thesis")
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

    # Build HTML fragments
    steward_pill_cls = "steward-pill verified" if is_verified_steward else "steward-pill"
    steward_label = (
        f"Institution-stewarded · {host_inst}"
        if is_verified_steward
        else f"Atlas-indexed · Open for {host_inst} stewardship"
    )

    # Metrics strip (color-coded elevated editorial KPI cards)
    treatments = profile.get("treatments") or []
    metrics_html = (
        f'<div class="trial-metric"><strong>{age} yrs</strong><span>{escape(project["period"])} – {reviewed_year}</span></div>'
        if age is not None
        else f'<div class="trial-metric"><strong>{escape(project["period"])}</strong><span>Study timeframe</span></div>'
    )
    metrics_html += (
        f'<div class="trial-metric m-teal"><strong>{escape(profile.get("plot_count") or "Field scale")}</strong>'
        f'<span>{escape(profile.get("site_area") or project["design"])}</span></div>'
        f'<div class="trial-metric m-warm"><strong>{len(cataloged_pubs)}</strong>'
        f'<span>Indexed papers{f" (+{len(pending_pubs)} pending)" if pending_pubs else ""}</span></div>'
        f'<div class="trial-metric m-indigo"><strong>{len(treatments) or len(ev_list)}</strong>'
        f'<span>{"Core cropping systems" if treatments else "Structured findings"}</span></div>'
    )

    # Treatments cards (color-differentiated per cropping system)
    treatments_html = ""
    for tr in treatments:
        is_conv = tr.get("tone") == "conventional"
        is_legume = (not is_conv) and ("legume" in (tr.get("name") or "").lower() or (tr.get("code") or "").upper() == "OL")
        tone_cls = " conventional" if is_conv else (" legume" if is_legume else "")
        treatments_html += (
            f'<article class="treatment-card{tone_cls}">'
            f'<div class="treatment-top"><h3>{escape(tr["name"])}</h3>'
            f'<span class="treatment-code">{escape(tr["code"])}</span></div>'
            f'<dl class="treatment-dl">'
            f'<dt>Fertility &amp; nutrient inputs</dt><dd>{escape(tr["fertility"])}</dd>'
            f'<dt>Crop rotation</dt><dd>{escape(tr["rotation"])}</dd>'
            f'<dt>Tillage regime</dt><dd>{escape(tr["tillage"])}</dd>'
            f'<dt>Weed &amp; pest control</dt><dd>{escape(tr["weed_control"])}</dd>'
            f'</dl></article>'
        )

    # Milestones
    milestones = profile.get("milestones") or []
    milestones_html = "".join(
        f'<div class="milestone-card"><span class="milestone-yr">{escape(str(m["year"]))}</span>'
        f'<strong>{escape(m["title"])}</strong><p>{escape(m["detail"])}</p></div>'
        for m in milestones
    )

    # Structured Atlas-curated Evidence cards
    ev_cards_html = ""
    for ev in ev_list:
        src = sources_by_id.get(ev["source_id"], {})
        pills = []
        if ev.get("sampling_depth_cm"):
            pills.append(f'<span class="method-pill">Depth: {escape(ev["sampling_depth_cm"])}</span>')
        if ev.get("esm_standardized") is True:
            pills.append('<span class="method-pill esm-yes">ESM standardized</span>')
        elif ev.get("esm_standardized") is False:
            pills.append('<span class="method-pill">Fixed depth (non-ESM)</span>')
        if ev.get("transition_status") and ev["transition_status"] != "Not applicable":
            pills.append(f'<span class="method-pill">{escape(ev["transition_status"])}</span>')
        pills_html = f'<div class="method-strip">{"".join(pills)}</div>' if pills else ""
        dom_low = ev["outcome_domain"].lower()
        tone = "warm" if ("yield" in dom_low or "health" in dom_low) else ("indigo" if "economic" in dom_low else "")
        card_tone_cls = " tone-warm" if tone == "warm" else (" tone-indigo" if tone == "indigo" else "")
        est_val = ev.get("estimate")
        pull_metric_html = ""
        if est_val is not None:
            unit = ev.get("unit") or ""
            if unit == "%":
                est_txt = f"{'+' if est_val > 0 else ''}{est_val:g}%"
            elif unit == "HR":
                est_txt = f"HR {est_val:g}"
            else:
                est_txt = f"{est_val:g}{(' ' + unit) if unit else ''}"
            m_cls = " neg" if est_val < 0 else (" indigo" if tone == "indigo" else "")
            ev_yr_lbl = f" · {ev['year']}" if ev.get("year") else ""
            m_meta = f"{ev.get('measure') or ev['outcome']}{ev_yr_lbl}"
            pull_metric_html = (
                f'<div class="finding-metric-hero{m_cls}">'
                f'<strong class="finding-metric-val">{escape(est_txt)}</strong>'
                f'<span class="finding-metric-meta">{escape(m_meta)}</span></div>'
            )
        doi_html = f'<span class="doi-tag">doi:{escape(src["doi"])}</span>' if src.get("doi") else ""
        ev_yr_suffix = f" · {ev['year']}" if ev.get("year") else ""
        src_link = (
            f'<a href="{escape(src["url"])}" target="_blank" rel="noopener">Primary study{ev_yr_suffix} ↗</a>'
            if src.get("url") else ""
        )
        ev_cards_html += (
            f'<article class="compare-card{card_tone_cls}">'
            f'<div class="compare-card-top"><div>'
            f'<h3 style="font-size:1.38rem">{escape(ev["outcome"])}</h3>'
            f'<div class="meta">{escape(src.get("title") or project["name"])}</div></div>'
            f'<span class="domain-pill {tone}">{escape(ev["outcome_domain"])}</span></div>'
            f'{pull_metric_html}'
            f'{pills_html}'
            f'<dl><dt>Exposure</dt><dd>{escape(ev["exposure"])}</dd>'
            f'<dt>Comparator</dt><dd>{escape(ev["comparator"])}</dd></dl>'
            f'<p class="finding-prose">{escape(ev["finding"])}</p>'
            f'<p class="limits"><strong>Limits.</strong> {escape(ev["limitation"])}</p>'
            f'<div class="evidence-foot">{src_link}{doi_html}'
            f'<div class="foot-right">'
            f'<button type="button" class="copy-btn" data-copy-ev-apa="{escape(ev["id"])}">Copy APA</button>'
            f'<button type="button" class="copy-btn" data-copy-ev-bib="{escape(ev["id"])}">Copy BibTeX</button>'
            f'</div></div></article>'
        )

    # Initial SSR HTML for publications (seo-friendly fallback before JS hydrates)
    ssr_parts = []
    for pub in sorted(cataloged_pubs, key=lambda x: -(x.get("year") or 0))[:12]:
        auth_html = (
            f'<div class="trial-pub-authors">{escape("; ".join(pub["authors"]))}</div>'
            if pub.get("authors") else ""
        )
        venue_html = f'<div class="trial-pub-venue">{escape(pub["venue"])}</div>' if pub.get("venue") else ""
        find_html = f'<p class="trial-pub-finding">{escape(pub["finding"])}</p>' if pub.get("finding") else ""
        ssr_parts.append(
            f'<article class="trial-pub-card">'
            f'<div class="trial-pub-card-top"><span class="pub-year-badge">{escape(str(pub.get("year") or "—"))}</span>'
            f'<span class="pub-type-badge">{escape(pub["doc_type"])}</span></div>'
            f'<div class="trial-pub-title">{escape(pub["title"])}</div>'
            f'{auth_html}{venue_html}{find_html}</article>'
        )
    ssr_pubs_html = "".join(ssr_parts)

    # Team & Cross-Trial Bridges HTML
    team_items_html = ""
    for c in team:
        person = people_by_id[c["researcher_id"]]
        src = sources_by_id.get(c["source_id"], {})
        orcid_html = (
            f'<a class="orcid-badge" href="https://orcid.org/{escape(person["orcid"])}" target="_blank" rel="noopener">ORCID {escape(person["orcid"])} ↗</a>'
            if person.get("orcid") else ""
        )
        role_src = f' · <a href="{escape(src["url"])}" target="_blank" rel="noopener">Source ↗</a>' if src.get("url") else ""
        team_items_html += (
            f'<div class="team-item"><div><strong>{escape(person["name"])}</strong>'
            f'<small>{escape(c["role"])} · {escape(c["institution"])}{role_src}</small></div>'
            f'{orcid_html}</div>'
        )

    bridges_html = ""
    for b in bridges:
        person = b["person"]
        other_names = ", ".join(projects_by_id[c["project_id"]]["name"] for c in b["credits"])
        other_insts = ", ".join(sorted({c["institution"] for c in b["credits"]}))
        yr_span = f"{min(b['years'])}–{max(b['years'])}" if len(set(b["years"])) > 1 else (str(b["years"][0]) if b["years"] else "")
        orcid_html = (
            f'<a class="orcid-badge" href="https://orcid.org/{escape(person["orcid"])}" target="_blank" rel="noopener">ORCID ↗</a>'
            if person.get("orcid") else ""
        )
        bridges_html += (
            f'<div class="team-item"><div><strong>{escape(person["name"])}</strong>'
            f'<small>{escape(other_insts)} · Credited on <strong>{escape(other_names)}</strong></small>'
            f'<small>Co-authored {b["pub_count"]} indexed {project["name"]} {"paper" if b["pub_count"] == 1 else "papers"}{f" ({yr_span})" if yr_span else ""}.</small></div>'
            f'{orcid_html}</div>'
        )

    coauthors_html = "".join(
        f'<button type="button" class="coauthor-chip" data-tp-author="{escape(name)}">'
        f'{escape(name)}<span>{cnt}</span></button>'
        for name, cnt in top_coauthors
    )

    # Open Datasets & SQL snippet
    datasets = profile.get("datasets") or []
    datasets_html = "".join(
        f'<div class="dataset-row"><div class="dataset-row-top">'
        f'<a href="{escape(ds["url"])}" target="_blank" rel="noopener">{escape(ds["title"])} ↗</a>'
        f'<span class="method-pill">{escape(ds["kind"])}</span></div>'
        f'<p>{escape(ds["note"])}</p></div>'
        for ds in datasets
    )

    sql_snippet = (
        f"SELECT year, doc_type, authors, title, doi\n"
        f"FROM publications\n"
        f"WHERE project_id = '{pid}' AND status = 'verified'\n"
        f"ORDER BY year DESC;"
    )

    # Embedded client payload (only sources needed by this trial)
    trial_source_ids = set(project["sources"]) | {c["source_id"] for c in team} | {e["source_id"] for e in ev_list}
    client_payload = {
        "project": {
            "id": pid,
            "name": project["name"],
            "city": project["city"],
            "country": project["country"],
            "lat": project["lat"],
            "lng": project["lng"],
            "period": project["period"],
        },
        "evidence": ev_list,
        "publications": pub_list,
        "sources": [sources_by_id[sid] for sid in sorted(trial_source_ids) if sid in sources_by_id],
    }

    measured_li = "".join(f"<li>{escape(item)}</li>" for item in (profile.get("measured_domains") or []))
    sample_archive = stewardship.get("sample_archive") or ""

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#ffffff">
  <title>{escape(page_title)}</title>
  <meta name="description" content="{escape(meta_desc)}">
  <link rel="canonical" href="{escape(canonical_url)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="{escape(page_title)}">
  <meta property="og:description" content="{escape(meta_desc)}">
  <meta property="og:url" content="{escape(canonical_url)}">
  <link rel="icon" href="../../assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../../vendor/leaflet/leaflet.css">
  <link rel="stylesheet" href="../../css/style.css">
  <link rel="stylesheet" href="../../css/trial-page.css">
  <script type="application/ld+json">{safe_json_script(json_ld)}</script>
</head>
<body id="top">
  <a class="skip" href="#trial-main">Skip to trial profile</a>

  <header class="app-header">
    <div class="header-left">
      <a class="brand" href="../../">
        <svg class="brand-mark" viewBox="0 0 28 28" aria-hidden="true">
          <rect width="28" height="28" rx="7" fill="#1d4ed8"/>
          <circle cx="14" cy="14" r="8.5" fill="none" stroke="#ffffff" stroke-width="1.5" opacity="0.9"/>
          <ellipse cx="14" cy="14" rx="4.2" ry="8.5" fill="none" stroke="#ffffff" stroke-width="1.25" opacity="0.72"/>
          <line x1="5.5" y1="14" x2="22.5" y2="14" stroke="#ffffff" stroke-width="1.25" opacity="0.72"/>
          <circle cx="14" cy="14" r="2.1" fill="#fb923c"/>
        </svg>
        <span>Organic Research Atlas</span>
      </a>
      <span class="header-counts">Long-Term Trial Profile</span>
    </div>

    <nav class="trial-header-links" aria-label="Atlas workspace views">
      <a href="../../">Atlas</a>
      <a href="../../?view=evidence">Evidence</a>
      <a href="../../?view=trials" class="active">Trials &amp; Timeline</a>
      <a href="../../?view=network">Network</a>
      <a href="../../?view=data">Data &amp; Submit</a>
    </nav>

    <div class="header-right">
      <button type="button" id="tp-cmd-trigger" class="cmd-trigger-btn" title="Jump to publication archive search (press /)" aria-label="Search trial archive">
        <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.5 10.5 3.3 3.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        <span class="cmd-trigger-lbl">Search archive</span>
        <kbd>/</kbd>
      </button>
      <a class="compare-tray-btn" href="{escape(compare_href)}" style="text-decoration:none">Compare</a>
      <a class="contribute-btn" href="#stewardship">Manage trial</a>
    </div>
  </header>

  <main id="trial-main" class="trial-shell">
    <div class="trial-hero-band">
      <div class="trial-wrap">
        <div class="trial-topbar">
          <nav class="trial-crumb" aria-label="Breadcrumb">
            <a href="../../">Atlas</a>
            <span aria-hidden="true">/</span>
            <a href="../../?view=trials">Long-term trials</a>
            <span aria-hidden="true">/</span>
            <span>{escape(project["name"])}</span>
          </nav>
          <div class="steward-badge-row">
            <span class="{steward_pill_cls}"><i class="steward-dot" aria-hidden="true"></i>{escape(steward_label)}</span>
            <a class="steward-link" href="#stewardship">Claim or update →</a>
          </div>
        </div>

        <section class="trial-hero" aria-label="Trial summary">
          <div>
            <p class="trial-eyebrow">{escape(project["design"])} · {escape(project["period"])}{f" · {age} years running" if age is not None else ""}</p>
            <h1>{escape(project["name"])}</h1>
            <p class="trial-loc">
              <span>{escape(place_str)}</span>
              <span>·</span>
              <span>Host: <strong>{escape(host_inst)}</strong></span>
              <code>{escape(format_coords(project["lat"], project["lng"]))}</code>
            </p>
            <p class="trial-tagline">{escape(tagline)}</p>

            <div class="trial-metrics" aria-label="Key trial specifications">
              {metrics_html}
            </div>

            <div class="trial-hero-actions">
              <a class="solid-link" href="../../?view=network&amp;trial={escape(pid)}">Explore in Knowledge Graph ↗</a>
              <a class="ghost-link" href="{escape(compare_href)}">Compare with DOK &amp; WICST</a>
              <button type="button" id="tp-hero-csv" class="ghost-link">Download publications CSV ↓</button>
              <a class="ghost-link" href="../../#trial={escape(pid)}">View on World Map</a>
            </div>
          </div>

          <aside class="site-map-card" aria-label="Trial site map and pedoclimate profile">
            <div class="site-map-head">
              <span class="site-map-title">Site location &amp; pedoclimate</span>
              <div class="mini-bm-switch" role="group" aria-label="Mini map basemap">
                <button type="button" data-mini-bm="clean" aria-pressed="true">Clean</button>
                <button type="button" data-mini-bm="satellite" aria-pressed="false">Satellite</button>
              </div>
            </div>
            <div id="trial-mini-map" class="trial-mini-map" role="region" aria-label="Map of {escape(project['name'])}"></div>
            <dl class="site-facts">
              <dt>Soil</dt><dd>{escape(project.get("soil") or project.get("soil_group") or "Not documented")}</dd>
              <dt>Climate</dt><dd>{escape(project.get("climate") or project.get("climate_zone") or "Not documented")}</dd>
              <dt>Plot design</dt><dd>{escape(f"{profile.get('plot_count', '')} · {profile.get('replications', '')}".strip(" ·") or project["design"])}</dd>
              <dt>Crops</dt><dd>{escape(", ".join(project.get("crops") or []))}</dd>
              <dt>Practices</dt><dd>{escape(", ".join(project.get("practices") or []))}</dd>
            </dl>
          </aside>
        </section>

        <div class="guide-steps trial-guide-strip" aria-label="Quick guide to this trial profile">
          <div class="guide-step"><span class="guide-num">01</span><div><strong>Inspect the 3 cropping systems</strong><span>Compare manure, legume, and conventional protocols plus the 2008 split-plot expansion.</span></div></div>
          <div class="guide-step"><span class="guide-num warm">02</span><div><strong>Play {age or 45} years of studies</strong><span>Step through {len(cataloged_pubs)} cataloged papers, explore the theme heatmap, and track custom terms.</span></div></div>
          <div class="guide-step"><span class="guide-num indigo">03</span><div><strong>Follow cross-trial bridges</strong><span>Trace researchers linking {escape(project["name"])} to Cornell OCS &amp; USDA-ARS Beltsville.</span></div></div>
        </div>
      </div>
    </div>

    <nav class="trial-subnav" aria-label="Trial profile sections">
      <div class="trial-subnav-inner">
        <a href="#design" class="active"><span class="subnav-idx">01</span>Design &amp; treatments <span class="nav-num">{len(treatments)}</span></a>
        <a href="#evidence"><span class="subnav-idx">02</span>Atlas evidence <span class="nav-num">{len(ev_list)}</span></a>
        <a href="#publications"><span class="subnav-idx">03</span>Publication archive <span class="nav-num">{len(cataloged_pubs)}</span></a>
        <a href="#team"><span class="subnav-idx">04</span>Team &amp; bridges <span class="nav-num">{len(team) + len(bridges)}</span></a>
        <a href="#stewardship"><span class="subnav-idx">05</span>Data &amp; stewardship</a>
      </div>
    </nav>

    <section id="design" class="trial-sec band-white">
      <div class="trial-wrap">
        <div class="trial-sec-head">
          <div>
            <p class="chapter-kicker"><span class="chapter-num">01</span>Experimental architecture</p>
            <h2>Experimental Design &amp; <span class="hl-cobalt">Cropping Systems</span></h2>
            <p class="trial-sec-sub">{escape(profile.get("experimental_design") or project["focus"])}</p>
          </div>
        </div>

        <div class="design-overview">
          <div class="design-prose">
            <p>{escape(profile.get("established_context") or project["focus"])}</p>
            <p><strong>Nutrient strategy:</strong> {escape(project.get("nutrient_source") or "Documented per system arm")}. <strong>Control arm:</strong> {escape(project.get("control_arm") or "Conventional reference rotation")}.</p>
          </div>
          <div class="design-box">
            <h3>Core measured domains</h3>
            <ul class="domain-checklist">{measured_li}</ul>
          </div>
        </div>

        <div class="treatment-grid">
          {treatments_html}
        </div>

        {f'<div class="milestone-strip" aria-label="Trial evolution milestones">{milestones_html}</div>' if milestones_html else ''}
      </div>
    </section>

    <section id="evidence" class="trial-sec band-cool">
      <div class="trial-wrap">
        <div class="trial-sec-head">
          <div>
            <p class="chapter-kicker teal"><span class="chapter-num">02</span>Central comparative synthesis</p>
            <h2>Atlas-Curated <span class="hl-teal">Comparative Evidence</span></h2>
            <p class="trial-sec-sub">Standardized findings feeding the cross-trial Evidence workbench, retaining native measurement scales, sampling depth, equivalent soil mass (ESM) status, and explicit limitations.</p>
          </div>
          <a class="ghost-link" href="../../?view=evidence">Open global Evidence workbench ↗</a>
        </div>

        <div class="provenance-note">
          <span><strong>Governance boundary:</strong> Comparative findings below are centrally reviewed by Organic Research Atlas editors (reviewed {escape(reviewed_on)}) and kept distinct from the trial bibliography archive.</span>
        </div>

        <div class="trial-evidence-grid">
          {ev_cards_html}
        </div>
      </div>
    </section>

    <section id="publications" class="trial-sec band-warm">
      <div class="trial-wrap">
        <div class="trial-sec-head">
          <div>
            <p class="chapter-kicker warm"><span class="chapter-num">03</span>Longitudinal bibliography · {min((p["year"] for p in cataloged_pubs if p.get("year")), default=1981)}–{max((p["year"] for p in cataloged_pubs if p.get("year")), default=reviewed_year)}</p>
            <h2>Publication Archive <span class="hl-warm">({len(cataloged_pubs)} cataloged{f" · {len(pending_pubs)} pending" if pending_pubs else ""})</span></h2>
            <p class="trial-sec-sub">Watch {age or 45} years of published studies accumulate across themes, inspect the theme × year heatmap, track custom agronomy terms over time, or filter the archive with synonym-aware search.</p>
          </div>
          <span id="trial-pub-count" class="count-chip">{len(pub_list)} records</span>
        </div>

        <!-- Playable 45-Year Publication Corpus Threads Scrubber -->
        <div id="tp-threads-card" class="threads-card" aria-label="Playable chronological publication threads">
          <div class="threads-head">
            <h3>Every cataloged study, chronologically ({len(cataloged_pubs)} studies)</h3>
            <div class="term-mode-switch" role="group" aria-label="Color threads by">
              <button type="button" class="term-mode-btn" data-tp-color="theme" aria-pressed="true">Color by theme</button>
              <button type="button" class="term-mode-btn" data-tp-color="status" aria-pressed="false">Color by verification</button>
            </div>
          </div>
          <div id="tp-threads-grid" class="threads-grid" role="group" aria-label="Cataloged study blocks"></div>
          <div id="tp-threads-preview" class="threads-preview">Hover or click any block above to preview that paper, or press Play to step through 1981–{reviewed_year}.</div>
          <div id="tp-threads-hist" class="threads-hist" aria-hidden="true"></div>
          <div class="threads-scrubber">
            <button type="button" id="tp-threads-play" class="threads-play-btn" aria-pressed="false">▶ Play {age or 45} years</button>
            <strong id="tp-threads-year" class="threads-year-readout">{reviewed_year}</strong>
            <input type="range" id="tp-threads-slider" class="threads-slider" min="{project.get('start_year') or 1981}" max="{reviewed_year}" value="{reviewed_year}" aria-label="Filter corpus threads through year">
            <span id="tp-threads-summary" class="threads-summary"></span>
          </div>
          <div id="tp-threads-legend" class="threads-legend"></div>
        </div>

        <!-- Theme x Year Heatmap + Track Terms Over Time -->
        <div class="trends-grid" style="margin-bottom:18px">
          <div class="trend-card">
            <div class="trend-card-head">
              <h3>Theme × year activity heatmap</h3>
              <span class="meta">Click any row or cell to filter</span>
            </div>
            <div id="tp-heatmap" class="hm-wrap"></div>
          </div>
          <div class="trend-card">
            <div class="trend-card-head">
              <h3>Track terms over time</h3>
              <div class="term-mode-switch" role="group" aria-label="Term chart scale">
                <button type="button" class="term-mode-btn" data-tp-term-mode="cumulative" aria-pressed="true">Cumulative</button>
                <button type="button" class="term-mode-btn" data-tp-term-mode="annual" aria-pressed="false">Per year</button>
              </div>
            </div>
            <div class="term-controls">
              <form id="tp-term-form" class="term-add-form">
                <label class="sr" for="tp-term-input">Add a term to track in this archive</label>
                <input type="search" id="tp-term-input" placeholder="Track term (e.g. AMF, drought, nitrate, oats)…">
                <button type="submit" class="copy-btn">+ Track</button>
              </form>
              <div id="tp-term-chips" class="term-chips"></div>
            </div>
            <div id="tp-term-chart" class="term-chart-wrap"></div>
          </div>
        </div>

        <div class="trial-pub-toolbar">
          <div class="ev-search-row">
            <label class="ev-search-input-wrap">
              <span class="sr">Search {escape(project["name"])} publications</span>
              <input type="search" id="tp-search" placeholder="Search titles, authors, DOIs, crops or findings — e.g. AMF, microbes, SOC, tillage, weeds, drought, oats…">
            </label>
            <button type="button" id="tp-search-clear" class="text-btn" hidden>Clear</button>
            <button type="button" id="tp-download-csv" class="ghost-link" style="padding:7px 12px;font-size:.8rem">Export CSV ↓</button>
          </div>

          <div class="ev-quick-chips" role="group" aria-label="Quick topic searches">
            <span class="ev-chips-lbl">Quick search:</span>
            <button type="button" class="ev-qchip" data-tp-qchip="AMF">AMF / mycorrhizae</button>
            <button type="button" class="ev-qchip" data-tp-qchip="microbes">Microbes &amp; microbiome</button>
            <button type="button" class="ev-qchip" data-tp-qchip="soil carbon">Soil carbon (SOC)</button>
            <button type="button" class="ev-qchip" data-tp-qchip="nitrogen">Nitrogen &amp; leaching</button>
            <button type="button" class="ev-qchip" data-tp-qchip="tillage">Tillage &amp; roller-crimper</button>
            <button type="button" class="ev-qchip" data-tp-qchip="weeds">Weeds</button>
            <button type="button" class="ev-qchip" data-tp-qchip="drought">Drought &amp; water</button>
            <button type="button" class="ev-qchip" data-tp-qchip="grain quality">Grain nutrition</button>
            <button type="button" class="ev-qchip" data-tp-qchip="economics">Economics &amp; energy</button>
          </div>

          <div class="trial-pub-filters-row">
            <div class="pub-filter-pills" role="group" aria-label="Filter by document type">
              <button type="button" class="pub-pill" data-tp-type="all" aria-pressed="true">All ({len(pub_list)})</button>
              <button type="button" class="pub-pill" data-tp-type="journal" aria-pressed="false">Journal &amp; preprint ({journal_cnt})</button>
              <button type="button" class="pub-pill" data-tp-type="report" aria-pressed="false">Reports ({report_cnt})</button>
              <button type="button" class="pub-pill" data-tp-type="chapter" aria-pressed="false">Chapters &amp; theses ({chapter_cnt})</button>
              {f'<button type="button" class="pub-pill" data-tp-type="pending" aria-pressed="false">Pending ({len(pending_pubs)})</button>' if pending_pubs else ''}
            </div>
            <label>
              <span class="sr">Verification status</span>
              <select id="tp-status-filter" class="trial-pub-status-select">
                <option value="all">All verification statuses ({len(pub_list)})</option>
                <option value="verified">Verified findings only ({verified_cnt})</option>
                <option value="review">Needs verification / pending ({review_cnt})</option>
              </select>
            </label>
          </div>

          <div id="tp-search-note" class="ev-search-note" hidden aria-live="polite"></div>
          <div id="tp-active-banner" class="active-filter-banner" hidden>
            <span id="tp-active-banner-text"></span>
            <button type="button" id="tp-clear-facets" class="text-btn">Clear facet filter</button>
          </div>
        </div>

        <div id="trial-pub-list" class="trial-pub-list" aria-live="polite">
          {ssr_pubs_html}
        </div>
      </div>
    </section>

    <section id="team" class="trial-sec band-cool">
      <div class="trial-wrap">
        <div class="trial-sec-head">
          <div>
            <p class="chapter-kicker indigo"><span class="chapter-num">04</span>People &amp; network connections</p>
            <h2>Trial Leadership, Co-Authors &amp; <span class="hl-indigo">Cross-Trial Bridges</span></h2>
            <p class="trial-sec-sub">Indexed researchers credited on {escape(project["name"])} alongside documented co-authorship bridges connecting this trial to other long-term experiments in the Atlas.</p>
          </div>
          <a class="ghost-link" href="../../?view=network&amp;trial={escape(pid)}">Inspect in Knowledge Graph ↗</a>
        </div>

        <div class="team-grid">
          <div class="team-panel">
            <h3>Credited leadership &amp; investigators</h3>
            {team_items_html}
          </div>
          <div class="team-panel">
            <h3>Cross-trial publication bridges</h3>
            {bridges_html or '<p class="meta">No cross-trial publication bridges indexed yet.</p>'}
          </div>
        </div>

        <div class="coauthor-bar">
          <div class="coauthor-bar-head">
            <h3>Most frequent archive authors ({len(top_coauthors)} shown)</h3>
            <span class="meta">Click any author to filter the publication archive above</span>
          </div>
          <div class="coauthor-chips">
            {coauthors_html}
          </div>
        </div>
      </div>
    </section>

    <section id="stewardship" class="trial-sec band-white">
      <div class="trial-wrap">
        <div class="trial-sec-head">
          <div>
            <p class="chapter-kicker slate"><span class="chapter-num">05</span>Open science &amp; institutional stewardship</p>
            <h2>Datasets, Soil Archives &amp; Institutional Access</h2>
            <p class="trial-sec-sub">Every long-term trial in Organic Research Atlas lives in its own version-controlled source file (<code>{escape(repo_file)}</code>) so host institutions can review, maintain, and expand their page cleanly.</p>
          </div>
        </div>

        <div class="steward-grid">
          <article class="steward-card">
            <h3>Open resources &amp; sample archive</h3>
            <div class="dataset-list">{datasets_html}</div>
            {f'<div class="sample-archive-box"><strong>Soil &amp; plant sample archive</strong>{escape(sample_archive)}</div>' if sample_archive else ''}
            <div>
              <div class="card-head-inline">
                <span class="meta" style="font-weight:700;text-transform:uppercase;letter-spacing:.06em;font-size:.7rem">Query this trial in SQLite</span>
                <button type="button" class="copy-btn" data-copy-sql="tp-sql">Copy SQL</button>
              </div>
              <pre id="tp-sql" class="code-block">{escape(sql_snippet)}</pre>
            </div>
          </article>

          <article class="steward-card featured">
            <div>
              <span class="{steward_pill_cls}" style="margin-bottom:10px"><i class="steward-dot" aria-hidden="true"></i>{escape(steward_label)}</span>
              <h3>Manage &amp; maintain this trial page</h3>
            </div>
            <p class="steward-lead">
              Are you part of the <strong>{escape(host_inst)}</strong> research team or trial leadership? Claim institutional stewardship to receive direct <code>CODEOWNERS</code> review authority over <code>{escape(repo_file)}</code>, submit new DOIs or bibliography sheets, and publish dataset or soil-archive links — automatically validated by CI on every update.
            </p>

            <div class="governance-split">
              <div class="gov-col">
                <strong>Institution-stewarded</strong>
                <ul>
                  <li>Experimental design &amp; treatments</li>
                  <li>Leadership, staff &amp; ORCIDs</li>
                  <li>Full publication bibliography</li>
                  <li>Open datasets &amp; sample archives</li>
                </ul>
              </div>
              <div class="gov-col atlas">
                <strong>Atlas-curated synthesis</strong>
                <ul>
                  <li>Cross-trial quantitative effect sizes</li>
                  <li>Sampling depth &amp; ESM flags</li>
                  <li>Standardized study limitations</li>
                  <li>Global Evidence workbench parity</li>
                </ul>
              </div>
            </div>

            <div class="steward-actions">
              <a class="solid-link" href="{escape(gh_claim_url)}" target="_blank" rel="noopener">Claim institutional stewardship ↗</a>
              <a class="ghost-link" href="{escape(gh_add_pub_url)}" target="_blank" rel="noopener">Submit papers / spreadsheet ↗</a>
              <a class="ghost-link" href="{escape(gh_edit_url)}" target="_blank" rel="noopener">Edit JSON on GitHub ↗</a>
            </div>
            <p class="meta" style="color:#94a3b8">Source file: <code style="color:#cbd5e1">{escape(repo_file)}</code> · Last Atlas verification: {escape(stewardship.get("last_verified") or reviewed_on)}. Roadmap: ORCID-authenticated web portal for zero-Git institutional updates.</p>
          </article>
        </div>

        <footer class="data-footer">
          <div>
            <strong>Organic Research Atlas</strong>
            <span> · Canonical trial profile · Schema v{catalog["schema_version"]} · Reviewed {escape(reviewed_on)}</span>
          </div>
          <div>
            <a href="../../">Back to World Atlas</a> ·
            <a href="../../data/atlas.json">atlas.json</a> ·
            <a href="../../data/publications.csv">publications.csv</a>
          </div>
        </footer>
      </div>
    </section>
  </main>

  <script id="trial-data" type="application/json">{safe_json_script(client_payload)}</script>
  <script src="../../vendor/leaflet/leaflet.js"></script>
  <script src="../../js/trial-page.js"></script>
</body>
</html>
"""


def build_trial_pages(catalog, output_root):
    """Render static HTML for all projects defining a dedicated `profile` block.

    Returns a dict mapping relative path (e.g. 'trials/rodale-fst/index.html') to HTML text.
    """
    rendered = {}
    for project in catalog["projects"]:
        if not project.get("profile"):
            continue
        rel = f"trials/{project['id']}/index.html"
        rendered[rel] = build_trial_html(project, catalog)
    return rendered

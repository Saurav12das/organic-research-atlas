# Organic Research Atlas

A map-first scientific atlas, longitudinal trial timeline, collaboration network, and comparative evidence workbench for organic agriculture and human health research. Open the [world atlas](https://saurav12das.github.io/organic-research-atlas/), jump to the [Evidence workbench](https://saurav12das.github.io/organic-research-atlas/?view=evidence), compare landmark soil-carbon trials [side by side](https://saurav12das.github.io/organic-research-atlas/?view=trials&compare=dok,rodale-fst,russell-ranch,wicst), or explore the [Researcher network](https://saurav12das.github.io/organic-research-atlas/?view=network).

## Workspace views

- **Atlas:** Full-bleed interactive world map with collapsible left explorer drawer (`[` shortcut), **Global Command Search Palette** (`/` or `Ctrl+K`/`⌘K`) spanning trials, researchers, findings, and archived papers with agronomy synonym matching, double-click pin/cluster zoom + Dossier `⌖ Zoom`, guided cartographic layers (`Clean`, `Terrain`, `Satellite` basemaps + persistent graticule & climate boundary lines across all zooms, trial longevity rings, and multi-site research network arcs), and slide-over Trial Dossiers showing site protocol (`nutrient_source`, `control_arm`), multi-decade findings, searchable **Publication Archives** (e.g., Rodale FST 1983–2026), credited teams, verified ORCIDs, and dual `Copy APA` / `Copy BibTeX` citations.
- **Evidence:** Agronomy synonym-aware full-text search (e.g., `AMF` ↔ `VAM` / arbuscular mycorrhizal fungi, `microbes` ↔ soil microbiome / biota, `SOC`, `tillage`, `drought`) with quick-topic chips, `<mark>` match highlights, interactive **Bipartite Practice → Outcome Flow Diagram** paired with a synchronized scrollable evidence reader (distinguishing Atlas-curated structured findings from archived trial bibliography coverage), **Theme × Year Heatmap** with marginal totals and **"Track Terms Over Time"** multi-term sparkline comparator (Cumulative vs. Per year), question-first research briefs (*Soil carbon at depth*, *Transition vs. mature yields*, *Organic diets & health*), box-shaped domain-annotated SVG diverging bar charts and square-marker 95% CI forest plots (never pooled across scales), source-linked finding cards with methodological strips (`sampling_depth_cm`, `ESM standardized`, `transition_status`), and an interactive practice × context Evidence & Gap Map.
- **Trials & Timeline:** Protocol-level side-by-side Trial Comparator (up to 4 trials with presets and shareable `?compare=...` URLs) above a **Phase-Segmented Trial Lifespan Matrix** (*Transition* → *Mature* → *Documented Protocol Expansion*, 1978–2026) with inline search, 8 protocol/evidence filter pills, numeric summary columns (`Yrs | Fnd | Pubs | ESM`), indexed finding milestones, and archived publication-year ticks.
- **Network:** Obsidian-style 60fps HTML5 Canvas **Knowledge Graph** linking trials, primary findings, archived trial bibliographies (including Rodale Institute FST's 1983–2026 publication index), researchers, recurring co-authors, cross-trial author bridges, institutions, and `#concept` tags—with guided one-click **Start from** recipes (`20-trial overview`, `Cross-trial bridges`, `Microbes & AMF`, `Soil carbon`, `Rodale FST 45-yr`), era filtering, precision agronomy search, floating **Hover Preview Cards**, **BFS Shortest Connection Path Tracer**, live Velocity-Verlet force physics, elastic node dragging, floating **Forces & groups** controls, **Local Graph (`1-hop` / `2-hop`)** isolation, **1978–2026 chronological timelapse**, optional **Dark canvas**, docked **Backlinks & Note Inspector**, synchronized Institutions/Researchers directory, and Gephi-ready **Edges CSV** / **Graph JSON** exports.
- **Dedicated Trial Pages (`/trials/<id>/`):** Canonical, SEO-indexed long-term trial profile pages compiled automatically from `content/projects/<id>.json` by `scripts/build_trial_pages.py` (starting with [Rodale Institute Farming Systems Trial](https://saurav12das.github.io/organic-research-atlas/trials/rodale-fst/)), featuring an interactive Clean/Satellite site map, experimental treatment matrix, chronological milestones, Atlas-curated comparative evidence, a **Playable 45-Year Publication Threads Scrubber** (`▶ Play 45 years`, Color by theme vs. verification, yearly histogram & interactive year cap), a **Theme × Year Heatmap** and **Track Terms Over Time** sparkline explorer, agronomy synonym search (`/` quick jump) & CSV export, cross-trial researcher bridges, and an **Institutional Stewardship** workflow (`.github/CODEOWNERS` + `trial-stewardship.yml`) separating institution-maintained profiles from central comparative synthesis.
- **Data & Submit:** In-browser **DOI-assisted Study & Evidence Builder** (queries Crossref & OpenAlex for bibliographic metadata, affiliations, ORCIDs, and open abstracts, paired with explicit human-verified Evidence & Protocol inputs, live Schema v3 JSON preview, and pre-filled GitHub submissions), plus SQLite/JSON/CSV downloads and SQL/CLI snippets.

## Working with the data

- [Modular source files](content/) (`content/metadata.json`, `content/sources.json`, `content/researchers.json`, and one file per trial under `content/projects/`) are the editable source of truth (currently **20 global trials**, **33 researchers**, **24 structured evidence findings**, **71 Rodale FST archived publication records** [69 cataloged 1983–2026 + 2 pending 2026], and **54 primary sources**).
- [SQLite database](data/atlas.sqlite) contains the complete index, protocol-level evidence, trial publication archives (`publications`, `publication_tags`, `publication_researchers`), and `shared_projects` relationship view.
- [Compiled JSON](data/atlas.json) is generated for the static web app and downstream tools.
- [Directory CSV](data/researchers.csv) contains one row per researcher and project credit (and the app exports filtered CSVs directly), while [Publications CSV](data/publications.csv) exports trial bibliographic archives with verification provenance.
- The review date describes the indexed source check. A role or affiliation refers to the cited project or publication and may have changed. Points represent approximate trial towns, regions, or research institutions.

Inclusion reflects public documentation, and `shared_projects` identifies a documented research connection. Researchers named in public sources have not thereby joined a network; collaboration signals are strictly opt-in. Submit additions, opt-in profiles, or corrections using the in-app DOI Study Builder or the [review form](https://github.com/Saurav12das/organic-research-atlas/issues/new?template=add-researcher.yml).

### Database structure (Schema v3)

| Table or view | Row grain |
|---|---|
| `researchers` | One named person with a stable ID, optional verified `orcid` / `profile_url`, and opt-in `collaboration_signals` |
| `projects` | One trial or study with design, category, coordinates, period, verbatim & normalized soil/climate context, `nutrient_source`, and `control_arm` |
| `contributions` | One person–project relationship with affiliation, role, and role source |
| `sources` | One HTTPS source URL, title, and DOI when recorded |
| `project_sources` | One project–source link |
| `project_tags` | One topic, crop, or practice per project |
| `evidence` | One published contrast or observation, including `outcome_domain`, exposure, comparator, outcome, measurement scale, `estimate`, `unit`, 95% CI, `sampling_depth_cm`, `esm_standardized`, `transition_status`, finding, limitation, and source |
| `publications` | One archived trial publication (journal article, preprint, chapter/thesis, report/synthesis, or pending record) with year, authors, venue, DOI/URL, outcome, reported finding, `evidence_basis`, verification `status`, and optional `evidence_id` link |
| `publication_tags` | One research topic or studied crop per archived publication |
| `publication_researchers` | Verified link between an archived trial publication and an indexed researcher (capturing cross-trial bridges such as Rodale FST ↔ Cornell OCS and Rodale FST ↔ USDA-ARS Beltsville FSP) |
| `shared_projects` | One pair of indexed researchers on the same project, with a source for each person's role |
| `metadata` | Dataset schema version (`3`) and review date |

A researcher can have several projects, and a trial can hold multiple longitudinal findings (e.g., DOK 2002 & 2022, Rodale FST 2005 & 2025, Beltsville FSP 2008 & 2009, NutriNet-Santé 2018 & 2020). Estimates retain their native measurement scale—a hazard ratio, urinary biomarker ratio, and percentage change answer different questions and are never pooled.

Example SQL query for protocol-standardized soil carbon findings:

```sql
SELECT p.name, e.year, e.sampling_depth_cm, e.esm_standardized,
       e.transition_status, p.nutrient_source, e.finding, s.doi
FROM evidence e
JOIN projects p ON p.id = e.project_id
JOIN sources s ON s.id = e.source_id
WHERE e.outcome_domain = 'Soil carbon & quality'
ORDER BY p.start_year, e.year;
```

Example SQL query for documented `shared_projects` teams:

```sql
SELECT a.name, b.name, p.name AS project, sa.url AS source_a, sb.url AS source_b
FROM shared_projects x
JOIN researchers a ON a.id = x.researcher_a
JOIN researchers b ON b.id = x.researcher_b
JOIN projects p ON p.id = x.project_id
JOIN sources sa ON sa.id = x.source_a
JOIN sources sb ON sb.id = x.source_b
ORDER BY project, a.name, b.name;
```

## Updating, curating, literature watching & serving

Scaffold a new project from a DOI/ORCID via CLI (or use the in-browser DOI builder in **Data & Submit**):

```bash
python3 scripts/add_record.py --id my-trial --name "Trial Name" --country "Germany" --doi 10.xxxx/xxxxx
```

Compile and validate all exports:

```bash
python3 scripts/build_data.py
python3 scripts/build_data.py --check
python3 -m unittest discover -s scripts -p "test_*.py" -v
```

Watch OpenAlex for new peer-reviewed papers citing indexed trial DOIs or long-term trial cohorts:

```bash
python3 scripts/watch_literature.py --since-year 2024
```

GitHub Actions workflows automatically run:
- `validate.yml` (`build_data.py --check` + unit tests on every push & PR)
- `check-links.yml` (monthly HTTPS link-rot check via `scripts/check_links.py`)
- `watch-literature.yml` (monthly OpenAlex candidate paper report via `scripts/watch_literature.py`)

Serve locally with `python3 -m http.server 3000`. GitHub Pages serves `main` from the repository root using static HTML, CSS, and vanilla JavaScript with vendored Leaflet 1.9.4, bundled Natural Earth GeoJSON, and WOFF2 typography.

## Credits

- Mapping uses [Leaflet](https://leafletjs.com/), public-domain [Natural Earth 1:110m country geometry](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), [Natural Earth U.S. state boundaries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_1_states_provinces.geojson), and Esri canvas/terrain/imagery tiles for optional detail layers.
- Display headings and editorial prose use self-hosted [Tiro](https://fonts.google.com/) (WOFF2, SIL OFL 1.1), and interface chrome, tables, charts, and Knowledge Graph labels use self-hosted [Anek Latin](https://fonts.google.com/specimen/Anek+Latin) (variable WOFF2, SIL OFL 1.1); attribution and license files live in `assets/fonts/`.

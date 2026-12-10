# Organic Research Atlas

A source-linked atlas of long-term organic farming trials and diet studies: where they are, how they were designed, what they found, and who runs them. Open the [map](https://saurav12das.github.io/organic-research-atlas/), read the [evidence](https://saurav12das.github.io/organic-research-atlas/?view=evidence), compare landmark soil-carbon trials [side by side](https://saurav12das.github.io/organic-research-atlas/?view=trials&compare=dok,rodale-fst,russell-ranch,wicst), or browse the [people](https://saurav12das.github.io/organic-research-atlas/?view=network) behind them.

## What is on the site

Five views share one top bar, one search (`/` or `Ctrl+K` / `⌘K`) and one visual language. Every view keeps its state in the URL, so any filter, comparison or selected study can be shared as a link.

- **Map** (`/`): an index of every study beside a world map. Filter by name, study type, region, topic or years running. Selecting a study swaps the index for its full record (findings, design, people and sources) without leaving the map. `?trial=<id>` links straight to a study.
- **Evidence** (`?view=evidence`): every published comparison with its effect size where one is reported, its sampling protocol and its main caveat. Percent differences and ratios are charted on separate scales and never pooled. A coverage table shows which outcomes have been measured under which practices, crops, climates and designs. Search understands agronomy shorthand (`AMF`, `SOC`, `tillage`, `drought`).
- **Trials** (`?view=trials`): all studies on one time axis, and up to four compared side by side. `?compare=a,b,c` and `?like=<id>` are shareable.
- **People** (`?view=network`): a sortable, searchable directory of credited researchers, plus the cross-study links the data can actually document.
- **Data** (`?view=data`): SQLite, JSON and CSV downloads, what each table holds, example queries and how to cite.
- **Add a study** (`?view=contribute`): paste a DOI to fill in the citation from Crossref and OpenAlex, describe the study and one finding, and open a pre-filled GitHub issue for review.
- **Trial pages** (`/trials/<id>/`): a full profile for studies with a `profile` block in `content/projects/<id>.json` (currently the [Rodale Institute Farming Systems Trial](https://saurav12das.github.io/organic-research-atlas/trials/rodale-fst/)): design and treatments, milestones, findings, a filterable publication archive, people, datasets and stewardship. These pages are generated as complete HTML by `scripts/build_trial_pages.py`, so they are readable and indexable without JavaScript.

## How the front end is organised

There is no build step and no framework. The site is static HTML, one stylesheet and native ES modules.

| Path | Role |
|---|---|
| `index.html` | The shell: top bar, the six view containers, search dialog |
| `css/atlas.css` | All styles, including design tokens, the phone layout and print rules |
| `js/app.js` | Loads the data, routes between views, owns the global search |
| `js/views/*.js` | One module per view (`map`, `evidence`, `trials`, `people`, `data`, `contribute`), loaded on first use |
| `js/lib/store.js` | Loads `data/atlas.json` and derives the lookups the views share |
| `js/lib/present.js`, `charts.js`, `search.js`, `util.js` | Shared rendering of findings and citations, chart builders, synonym search, small helpers |
| `js/trial-page.js` | Enhances the generated trial pages (site map, archive filters, citation copying) |
| `js/config.js` | Repository name and optional external submission form URL |

Study-type colours (field `#076941`, diet `#c32e85`, observational `#ac7d1b`) were checked for separation under the common colour-vision deficiencies; text never relies on colour alone.

## Working with the data

- [Modular source files](content/) (`content/metadata.json`, `content/sources.json`, `content/researchers.json`, and one file per trial under `content/projects/`) are the editable source of truth (currently **20 global trials**, **33 researchers**, **24 structured evidence findings**, **71 Rodale FST archived publication records** [69 cataloged 1983–2026 + 2 pending 2026], and **54 primary sources**).
- [SQLite database](data/atlas.sqlite) contains the complete index, protocol-level evidence, trial publication archives (`publications`, `publication_tags`, `publication_researchers`), and `shared_projects` relationship view.
- [Compiled JSON](data/atlas.json) is generated for the static web app and downstream tools.
- [Directory CSV](data/researchers.csv) contains one row per researcher and project credit (and the app exports filtered CSVs directly), while [Publications CSV](data/publications.csv) exports trial bibliographic archives with verification provenance.
- The review date describes the indexed source check. A role or affiliation refers to the cited project or publication and may have changed. Points represent approximate trial towns, regions, or research institutions.

Inclusion reflects public documentation, and `shared_projects` identifies a documented research connection. Researchers named in public sources have not thereby joined a network; collaboration signals are strictly opt-in. Submit additions, opt-in profiles, or corrections using the [Add a study](https://saurav12das.github.io/organic-research-atlas/?view=contribute) form or the [review form](https://github.com/Saurav12das/organic-research-atlas/issues/new?template=add-researcher.yml).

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

Scaffold a new project from a DOI/ORCID via CLI (or use the **Add a study** form on the site):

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
- `validate.yml` (`build_data.py --check`, unit tests, and a syntax check of every JavaScript module on every push & PR)
- `check-links.yml` (monthly HTTPS link-rot check via `scripts/check_links.py`)
- `watch-literature.yml` (monthly OpenAlex candidate paper report via `scripts/watch_literature.py`)

Serve locally with `python3 -m http.server 3000` (the site uses ES modules, so it needs a web server rather than `file://`). GitHub Pages serves `main` from the repository root using static HTML, CSS, and vanilla JavaScript with vendored Leaflet 1.9.4, bundled Natural Earth GeoJSON, and WOFF2 typography.

## Credits

- Mapping uses [Leaflet](https://leafletjs.com/), public-domain [Natural Earth 1:110m country geometry](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), [Natural Earth U.S. state boundaries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_1_states_provinces.geojson), and Esri light-gray and imagery tiles for the zoomed-in and satellite layers.
- Headings use self-hosted [Besley](https://fonts.google.com/specimen/Besley) and the interface uses self-hosted [Libre Franklin](https://fonts.google.com/specimen/Libre+Franklin) (variable WOFF2, SIL OFL 1.1); licence files live in `assets/fonts/`.

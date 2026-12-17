# Organic Research Atlas

A source-linked atlas of long-term organic farming trials and diet studies: where they are, how they were designed, what they found, and who runs them. Open the [map](https://saurav12das.github.io/organic-research-atlas/), read the [evidence](https://saurav12das.github.io/organic-research-atlas/?view=evidence), compare landmark soil-carbon trials [side by side](https://saurav12das.github.io/organic-research-atlas/?view=trials&compare=dok,rodale-fst,russell-ranch,wicst), or browse the [people](https://saurav12das.github.io/organic-research-atlas/?view=network) behind them.

## What is on the site

The views share one top bar, one search (`/` or `Ctrl+K` / `⌘K`) and one visual language. Every view keeps its state in the URL, so any filter, comparison or selected study can be shared as a link.

- **Map** (`/`): an index of every study beside a world map. Filter by name, study type, region, topic or years running. Selecting a study swaps the index for its full record (findings, results by system, design, people and sources) without leaving the map. `?trial=<id>` links straight to a study.
- **Evidence** (`?view=evidence`): every published comparison with its effect size where one is reported, its sampling protocol and its main caveat. Charts show the findings by outcome, when each was published, percent differences (coloured by direction, tagged by conversion phase, with a reported range drawn as a span) and ratios with their 95% intervals against a marked "no difference" line. Scales are kept apart and nothing is pooled. **Results by system** shows the numbers behind a result for each management system, as measured values or as the difference from the reference system (`?series=diff`). Selecting any chart mark opens the finding in place. A coverage table shows which outcomes have been measured under which practices, crops, climates and designs. Search understands agronomy shorthand (`AMF`, `SOC`, `tillage`, `drought`).
- **Connections** (`?view=connections`): a flow diagram with one strand per finding, running from where it was measured, through the study, to the outcome and the result. The first column can be the region, country, climate, study type, practice, crop, researcher or decade (`?from=`); the study column can be hidden (`?studies=0`). Selecting a box keeps everything connected to it lit and narrows the table beneath (`?pick=<column>:<key>`); selecting a strand opens the finding.
- **Trials** (`?view=trials`): how many studies were under way in each year, all studies on one time axis (filter by region with `?region=`), and up to four compared side by side, including their results by system. `?compare=a,b,c` and `?like=<id>` are shareable.
- **People** (`?view=network`): a sortable, searchable directory of credited researchers with a filter by country (`?country=`), a chart of how each researcher is documented, and the cross-study links the data can actually document.
- **Programs** (`?view=programs`): where the people who run a study share their work. A program's lead (PI) claims it, invites their team (postdocs, students, technicians) with a link, and everyone shares papers, findings, datasets, methods and news, each linked into the study's knowledge graph. Team items stay in the team; public ones appear on the trial page once a lead approves them, under an open licence, with the author's credit and an explicit opt-in for use in training open models. Off until a Supabase project is configured: see [`supabase/README.md`](supabase/README.md). `?program=<id>`, `&tab=shared|share|team`, `&invite=<token>`.
- **Knowledge graph** (`?view=graph&study=<id>`): one study's systems, findings, results, papers, people, crops and topics as a network, with every link naming its source. Opened from a study's panel on the map, its trial page or its program; `&node=<id>` selects a node.
- **Data** (`?view=data`): SQLite, JSON and CSV downloads, the licence, how complete the records are (by field and by study), what each table holds, example queries and how to cite in plain text or BibTeX.
- **Add a study** (`?view=contribute`): paste a DOI to fill in the citation from Crossref and OpenAlex, describe the study and one finding, and send it with a site account. An atlas admin checks it against the paper and publishes it as a community submission, credited to the sender and kept apart from the curated dataset (see `supabase/README.md`).
- **About and contact** (`?view=about`): why the atlas exists and what it is for (connection, communication and networking), how its findings divide between food, environment and society (counted live from the data), how to join the network, and who to write to.
- **Trial pages** (`/trials/<id>/`): a full profile for studies with a `profile` block in `content/projects/<id>.json` (currently the [Rodale Institute Farming Systems Trial](https://saurav12das.github.io/organic-research-atlas/trials/rodale-fst/)): design and treatments, milestones, an interactive knowledge graph, what the trial team has shared, results by system with the years each value covers, findings, a filterable publication archive with a topic-by-decade chart, people, datasets and stewardship. These pages are generated as complete HTML by `scripts/build_trial_pages.py`, so they are readable and indexable without JavaScript.

## How the front end is organised

There is no build step and no framework. The site is static HTML, one stylesheet and native ES modules.

| Path | Role |
|---|---|
| `index.html` | The shell: top bar, the view containers, search dialog |
| `css/atlas.css` | All styles, including design tokens, the phone layout and print rules |
| `js/app.js` | Loads the data, routes between views, owns the global search |
| `js/views/*.js` | One module per view (`map`, `evidence`, `connections`, `trials`, `people`, `programs`, `graph`, `data`, `contribute`, `about`, `admin`), loaded on first use |
| `js/lib/store.js` | Loads `data/atlas.json` and derives the lookups the views share |
| `js/lib/present.js`, `charts.js`, `search.js`, `util.js` | Shared rendering of findings, header bands, callouts and citations; chart builders; synonym search; small helpers |
| `js/lib/series.js` | Results by system: shapes a series and draws it (bars for one period, lines for several), with its table view and readouts |
| `js/lib/flow.js` | The layered flow diagram behind Connections: orders the boxes to limit crossings, draws one strand per item, and lights a path on hover, focus or selection |
| `js/lib/popup.js` | The in-place dialog (a finding or a series opened from a chart) and the glossary popovers |
| `js/lib/graph.js` | The knowledge-graph viewer used by the Graph view and the trial pages: force layout, type legend, search, focus by hops, a table mode and a details panel |
| `js/lib/community.js`, `items.js` | Program workspaces: sign-in, teams, invites and shared items through Supabase (the library in `vendor/supabase/` loads only when needed), and how a shared item is shown |
| `js/lib/analytics.js` | Optional, cookie-free visitor counting. Loads nothing unless switched on in `js/config.js` |
| `js/trial-page.js` | Enhances the generated trial pages (site map, result charts, archive filters, citation copying) |
| `js/config.js` | Repository name, optional external submission form URL, optional visitor counting, optional Supabase project |

### Colour

Colour is used for meaning, and each set was checked with a colour-vision-deficiency validator (colour difference ΔE in OKLab under protan, deutan and tritan simulations).

| Job | Colours | Check |
|---|---|---|
| Study type | field `#076941`, diet `#c32e85`, observational `#ac7d1b` | all pairs pass |
| Management systems in a result series (at most four) | `#076941`, `#2b6cb0`, `#ac7d1b`, `#c32e85`; organic systems take green then blue, the conventional arm straw, anything else magenta | all pairs pass (worst pair ΔE 8.2 under protanopia, 18.1 in normal vision) |
| Direction of a difference | above the comparator `#0f73a8`, below `#c2571a` | pass (ΔE 19.7 under simulation, 27.3 in normal vision) |
| Strands in the Connections diagram | the direction pair above, plus a neutral green-grey `#7f958a` for findings with no single direction (in words only, a range spanning both ways, or no clear difference) | pass (worst pair ΔE 12.3 under simulation, 16.5 in normal vision; all at least 3:1 against white) |
| Counts in tables | one green ramp, light to dark | single hue |

The ground is white (`#ffffff`), with a pale green wash (`#f1f6f3`) for hover rows and table heads. Boxes, buttons, inputs and popups have square corners; only point marks (map markers, chart dots, legend dots) are round.

Blue and orange mark direction only; neither means "better". Text is always in ink, never in a series colour, and every chart has a table view or a labelled value so nothing relies on colour alone.

## Working with the data

- [Modular source files](content/) (`content/metadata.json`, `content/sources.json`, `content/researchers.json`, and one file per trial under `content/projects/`) are the editable source of truth (currently **24 studies** [20 trials and cohorts plus 3 systematic reviews and 1 cohort added for balance on food and health], **37 researchers**, **53 structured evidence findings**, **16 result series holding 59 values**, **71 Rodale FST archived publication records**, and **79 primary sources**).
- [SQLite database](data/atlas.sqlite) contains the complete index, protocol-level evidence, trial publication archives (`publications`, `publication_tags`, `publication_researchers`), and `shared_projects` relationship view.
- [Compiled JSON](data/atlas.json) is generated for the static web app and downstream tools.
- [Directory CSV](data/researchers.csv) contains one row per researcher and project credit (and the app exports filtered CSVs directly), while [Publications CSV](data/publications.csv) exports trial bibliographic archives with verification provenance.
- [Series CSV](data/series.csv) contains one row per value in a result series, with its system, period, unit, reference system and source.
- The review date describes the indexed source check. A role or affiliation refers to the cited project or publication and may have changed. Points represent approximate trial towns, regions, or research institutions.

Inclusion reflects public documentation, and `shared_projects` identifies a documented research connection. Researchers named in public sources have not thereby joined a network; collaboration signals are strictly opt-in. Submit additions, opt-in profiles, or corrections using the [Add a study](https://saurav12das.github.io/organic-research-atlas/?view=contribute) form or the [review form](https://github.com/Saurav12das/organic-research-atlas/issues/new?template=add-researcher.yml). To join the network without GitHub, write to the address on the [About and contact](https://saurav12das.github.io/organic-research-atlas/?view=about) page.

### Database structure (Schema v4)

| Table or view | Row grain |
|---|---|
| `researchers` | One named person with a stable ID, optional verified `orcid` / `profile_url`, and opt-in `collaboration_signals` |
| `projects` | One trial or study with design, category, coordinates (with `location_type` and an optional `location_note` saying what the point stands for), period, verbatim & normalized soil/climate context, `nutrient_source`, and `control_arm` |
| `contributions` | One person–project relationship with affiliation, role, and role source |
| `sources` | One HTTPS source URL, title, and DOI when recorded |
| `project_sources` | One project–source link |
| `project_tags` | One topic, crop, or practice per project |
| `evidence` | One published contrast or observation, including `outcome_domain`, exposure, comparator, outcome, measurement scale, `estimate`, `unit`, 95% CI, `sampling_depth_cm`, `esm_standardized`, `transition_status`, finding, limitation, and source. A number is either one `estimate` or a reported range (`estimate_low`, `estimate_high`), always named by `estimate_label`; `estimate_qualifier` marks `about`, `at least` or `more than`, and `estimate_note` says how the atlas computed a number or why a finding that quotes figures has none |
| `publications` | One archived trial publication (journal article, preprint, chapter/thesis, report/synthesis, or pending record) with year, authors, venue, DOI/URL, outcome, reported finding, `evidence_basis`, verification `status`, and optional `evidence_id` link |
| `publication_tags` | One research topic or studied crop per archived publication |
| `publication_researchers` | Verified link between an archived trial publication and an indexed researcher (capturing cross-trial bridges such as Rodale FST ↔ Cornell OCS and Rodale FST ↔ USDA-ARS Beltsville FSP) |
| `series` | One measure reported for each management system in a study: `unit`, `kind` (`value` or `relative`), `reference_system`, `depth_cm`, `basis` (read from the text, a table or a figure) and exactly one of `source_id` / `publication_id` |
| `series_systems` | One management system within a series, with its label, display `position` and `tone` (`organic`, `conventional`, `other`) |
| `series_points` | One value for one system over one period (`year_start`, `year_end`), with `time_basis`: `measured` years, or `reported` when the source gives no years and the value sits at its publication year |
| `shared_projects` | One pair of indexed researchers on the same project, with a source for each person's role |
| `metadata` | `schema_version` (`4`), dataset `version`, `released_on`, `reviewed_on`, `data_license` and `code_license` |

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

Example SQL query for results by system, with each value's difference from the reference system:

```sql
SELECT p.name, s.measure, s.unit, y.label AS system, v.year_start, v.year_end,
       v.time_basis, v.value,
       ROUND(100.0 * (v.value - r.value) / r.value, 1) AS pct_vs_reference
FROM series s
JOIN projects p ON p.id = s.project_id
JOIN series_points v ON v.series_id = s.id
JOIN series_systems y ON y.series_id = s.id AND y.system_key = v.system_key
LEFT JOIN series_points r ON r.series_id = s.id AND r.system_key = s.reference_system
     AND r.year_start = v.year_start AND r.year_end = v.year_end
WHERE s.kind = 'value'
ORDER BY p.name, s.measure, v.year_start, y.position;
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

### How a finding's number is chosen

The same rule applies whichever way a result points. When the source gives a number for the finding's main outcome, the finding shows it in its number box: one value (`estimate`, with its 95% interval when reported) or the range the source gives across crops, systems or fractions (`estimate_low`, `estimate_high`, drawn as a span). Each number carries an `estimate_label` saying what it measures. A number the atlas computed from the paper's own figures, such as a percentage from two reported yields, says so in `estimate_note`. A finding that quotes figures but has no single number either links the values behind it (a series with its `evidence_id`) or says why in `estimate_note`. A 95% interval that includes no difference is shown as "No clear difference", whatever the point estimate. `python3 -m unittest` checks all of this (`test_numbers_are_shown_whichever_way_they_point`). A paper in a study's archive backs at most one finding, so no paper is counted twice in the charts or the Connections view (`test_findings_linked_from_the_archive_cite_the_same_paper`); when one paper reports several results, the finding's text and `estimate_note` carry the others.

### Adding results by system

A finding says what a paper concluded. A **series** records the numbers behind it: one measure, for each management system, over one or more periods. Add a `series` list to the study's file in `content/projects/`:

```json
{
  "id": "beltsville-s1",
  "measure": "Soybean yield, nine-year average",
  "unit": "Mg per hectare",
  "outcome_domain": "Crop yield",
  "kind": "value",
  "reference": "CNV",
  "basis": "text",
  "source_id": "md-yields-2008",
  "evidence_id": "beltsville-e2",
  "note": "What the reader must know to read the numbers correctly.",
  "systems": [
    { "key": "ORG", "label": "Organic rotations", "tone": "organic" },
    { "key": "CNV", "label": "Conventional systems", "tone": "conventional" }
  ],
  "points": [
    { "system": "ORG", "year_start": 2008, "year_end": 2008, "time_basis": "reported", "value": 2.88 },
    { "system": "CNV", "year_start": 2008, "year_end": 2008, "time_basis": "reported", "value": 3.57 }
  ]
}
```

The build refuses a series that breaks any of these rules:

- two to four systems, one of which is the `reference`;
- exactly one of `source_id` (a cited source) or `publication_id` (a paper in the study's archive), and an optional `evidence_id` linking it to a finding;
- `kind: "value"` for measurements; `kind: "relative"` when the paper only gives a percent difference from the reference system, in which case the reference system has no points;
- every other system has a value in every period, years are whole numbers with `year_start` ≤ `year_end`, and no point is repeated;
- `time_basis` is `measured` when the paper states the years, and `reported` when it does not (use the publication year; the site draws these hollow and says so).

Copy numbers from the paper's text or tables. Use `basis: "figure"` only when a value had to be read off a chart, and say so in `note`. One period draws as bars; two or more draw as lines over time, so adding the period-by-period values from a trial's papers is what turns a comparison into a trajectory. The example above uses `time_basis: "reported"` because the atlas record does not yet carry the measurement years. In version 1.0.0, four of the 16 series hold two measured periods (the SysCom India trial, crop cycles 2007–2008 and 2009–2010, read from Forster et al. 2013, Tables 3 and 4); the other twelve hold a single period.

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

Serve locally with `python3 -m http.server 3000` (the site uses ES modules, so it needs a web server rather than `file://`).

**After editing anything in `js/`, `css/atlas.css` or `js/config.js`, run `python3 scripts/build_data.py`.** GitHub Pages lets browsers reuse a file for up to ten minutes without asking, so a visitor could get a new page with yesterday's scripts. The build stamps each stylesheet and script with a hash of its contents (`?v=…`, plus an import map in `index.html` and the trial pages that covers every module), so a changed file always arrives under a new address. `build_data.py --check`, which CI runs, fails if a stamp is out of date. The build also records the true size of each download in `data/files.json` for the Data page.

Browser checks for layouts and interactions live in `scripts/browser/` (`node scripts/browser/<name>.js` with Playwright installed and the site served on port 3000). They are not part of CI. GitHub Pages serves `main` from the repository root using static HTML, CSS, and vanilla JavaScript with vendored Leaflet 1.9.4, bundled Natural Earth GeoJSON, and WOFF2 typography.

## Licence and citation

- **Data** (`content/`, `data/`, `trials/`): [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Reuse it for any purpose with credit. See [`LICENSE-DATA.md`](LICENSE-DATA.md) for the credit line and for what is not covered (the cited papers, map tiles, fonts).
- **Code**: [MIT](LICENSE).
- **How to cite**: see [`CITATION.cff`](CITATION.cff) (GitHub shows a "Cite this repository" button from it) or the Data page, which gives plain text and BibTeX for the current version. For a single result, cite the original paper.

The licence holder is recorded as "Organic Research Atlas contributors". To name people or an institution, edit `LICENSE`, `CITATION.cff` (add `given-names`, `family-names` and `orcid` under `authors`) and `.zenodo.json`.

## Knowledge graph

`scripts/build_graph.py` (run by `build_data.py`) turns the curated records into one graph per study, `data/graph/<id>.json`, and one file for all studies, `data/knowledge-graph.jsonl`, with a line per link: subject, relation, object, a plain-English sentence, the source it rests on and the licence. Node ids (`study:rodale-fst`, `system:rodale-fst/MNR`, `finding:…`, `paper:…`, `crop:maize`) are stable between releases because items shared in program workspaces link to them. Nothing in the graph is inferred: every edge comes from a field in `content/`.

Items that program teams publish join the graphs in the browser. `scripts/export_community.py` writes them in the same JSON Lines shape (`--training-only` keeps the items whose authors opted in to training use), for merging into a larger dataset such as OpenAgData.

## Program workspaces (optional)

Sign-in, teams and sharing run on a free Supabase project: Postgres with row-level security, so the rules for who may see, share, approve and invite live in the database and are tested case by case (`supabase/tests/`, run in CI). Setting it up takes about ten minutes in the Supabase dashboard; [`supabase/README.md`](supabase/README.md) walks through it and explains the rules. The project URL and public key go in `js/config.js`.

## Releasing a version

The dataset version follows semantic versioning and is recorded once, in `content/metadata.json`. A test fails if the other files disagree with it.

1. Set `version` and `released_on` in `content/metadata.json`, and match them in `CITATION.cff` (`version`, `date-released`) and `.zenodo.json`.
2. Add a section to `CHANGELOG.md` headed `## <version> (<date>)`.
3. Run `python3 scripts/build_data.py` and the tests, then commit.
4. Tag the commit (`git tag v1.0.0 && git push origin v1.0.0`) and publish a GitHub release from the tag.
5. Optional, for a DOI: sign in to [Zenodo](https://zenodo.org/) with GitHub and switch the repository on before publishing the release. Zenodo then archives each release and mints a DOI, using `.zenodo.json` for the record. Add the DOI to `CITATION.cff` (`doi:`) and to the Data page citation afterwards.

Version 1.0.0 is prepared in the files but has not been tagged or deposited.

## Visitor counting (optional)

The site loads no analytics by default. To learn which views and trials are used, set `analytics` in `js/config.js` to a cookie-free service:

```js
analytics: { provider: "goatcounter", code: "your-code" }
// or
analytics: { provider: "plausible", domain: "your-site.example" }
```

Only a page path and title are sent, once per view. Nothing is sent from `localhost`, or from a browser that sends "Do Not Track" or "Global Privacy Control".

## Credits

- Mapping uses [Leaflet](https://leafletjs.com/), public-domain [Natural Earth 1:110m country geometry](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), [Natural Earth U.S. state boundaries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_1_states_provinces.geojson), and Esri light-gray and imagery tiles for the zoomed-in and satellite layers.
- Headings use self-hosted [Besley](https://fonts.google.com/specimen/Besley) and the interface uses self-hosted [Libre Franklin](https://fonts.google.com/specimen/Libre+Franklin) (variable WOFF2, SIL OFL 1.1); licence files live in `assets/fonts/`.

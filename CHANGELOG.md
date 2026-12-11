# Changelog

Every released version of the dataset and the site is listed here, newest first.
Version numbers follow [semantic versioning](https://semver.org/): the first
number changes when existing tables or columns change meaning, the second when
records or tables are added, the third for corrections.

The current version is recorded in `content/metadata.json` and copied into
`data/atlas.json` and the `metadata` table of `data/atlas.sqlite`.

## 1.0.0 (2026-12-10)

The first versioned release. Schema version 4.

### Dataset

- 20 studies, 40 findings, 33 researchers, 71 sources and 71 archived papers,
  with sources last reviewed on 2026-12-07.
- The Rodale Farming Systems Trial design is corrected. The trial has four
  replications in a split-split plot design: tillage is the main plot,
  cropping system the sub-plot and three rotation entry points the
  sub-sub-plots, 72 plots in all. It had eight replications of each system
  until 2008, when four of the eight blocks were placed under reduced
  tillage. The record previously gave eight replications as current. Each
  system's rotation and tillage operations now follow the same source,
  Supplementary Files S4 and S2 of Das et al. 2026
  (doi:10.1016/j.jafr.2026.102661), which the trial page names under the
  design. That paper's archive record, until now a pending placeholder, is
  complete.
- The Rodale Farming Systems Trial carries 18 findings from 18 papers, up
  from 2. The 16 additions are papers already in the trial's archive. Each
  finding was written after re-reading the paper's published abstract, except
  Drinkwater et al. 1998 and Harris et al. 1994, which rest on the archive
  record because no abstract could be retrieved. They cover crop yield, soil,
  nutrient cycling, weeds, economics, food composition and soil biota, and
  include results that do not favour the organic systems. A paper in a
  study's archive that backs a finding now links to it.
- **New: results by system.** A `series` block on a study records one measure
  for each management system over one or more periods, with the paper it was
  read from. Fifteen series (57 values) across five trials are included.
  Eight come from records already checked in this atlas, one from the abstract
  of Lorenz et al. 2025 (Rodale FST soil carbon stocks), and six were read from
  the tables of two open-access papers (Forster et al. 2013 for SysCom India,
  Reganold et al. 2010 for the Watsonville strawberry farms). The four SysCom
  India series each cover two crop cycles, so they draw as lines over time.
  They are exported to
  `data/series.csv` and to three new SQLite tables: `series`, `series_systems`
  and `series_points`.
- The dataset now states its licence: CC BY 4.0 for the data, MIT for the code
  (`LICENSE`, `LICENSE-DATA.md`).
- `CITATION.cff` and `.zenodo.json` describe how to cite the atlas.
- `metadata` gains `version`, `released_on`, `data_license` and `code_license`.

### Site

- A new look: a dark-green top bar, a coloured header band on every view with
  its headline numbers, charts and records in boxes, and colour used for
  meaning (study type, management system, direction of a difference). The
  ground is white and every box, button and popup has square corners.
- **Connections**, a new view: a flow diagram with one strand per finding,
  from region (or country, climate, practice, crop, researcher, decade) through
  the study to the outcome and the result. Selecting a box lights everything
  connected to it and narrows the table beneath; selecting a strand opens the
  finding. The map's study panel and the Evidence view link into it.
- The map moves in whole zoom steps wherever image tiles show (the plain map
  from zoom 5, and satellite everywhere). Half steps scaled the tiles and left
  hairlines between them. Opening a study now lands on zoom 6.
- The map's study panel opens with a study's three most recent findings and a
  button for the rest, so a trial with many findings stays readable.
- The Trials and Add a study headers use the pale blue and pale green bands of
  the other views.
- A trial page names the document its design statement was checked against,
  directly under that statement (`profile.design_source`, which must be one of
  the study's sources).
- Evidence: charts redrawn. Findings by outcome split into "with an effect
  size" and "described in words"; one dot per finding on a publication-year
  axis; percent differences coloured by direction and tagged by conversion
  phase; ratios with 95% intervals against a marked "no difference" line.
- Evidence, trial pages and the map's study panel show **results by system**,
  with a switch between measured values and the difference from the reference
  system. One period draws as bars, several as lines over time.
- A finding or a result series opens in place from any chart, timeline ring or
  comparison table. Terms such as "confidence interval" and "equivalent soil
  mass" explain themselves when selected.
- Trials: a chart of how many studies were under way in each year, a filter by
  region, and results by system in the side-by-side comparison.
- People: researchers by country (select to filter) and a chart of how each
  researcher is documented.
- Trial pages: headline numbers, which years each result covers, and a
  topic-by-decade view of the publication archive that filters it.
- Data page: licence, version, citation in plain text and BibTeX, how complete
  the records are by field and by study, and the new tables documented.
- Every page footer states the version and licences.
- Visitor counting is off unless a site owner switches it on in
  `js/config.js`. It uses no cookies and respects "Do Not Track".

### Before 1.0.0

Earlier work was not versioned. It built the study index, the Rodale Institute
Farming Systems Trial archive, the monthly link check and literature watch, and
the first version of this front end.

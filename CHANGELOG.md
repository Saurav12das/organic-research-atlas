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

- 24 studies, 53 findings, 37 researchers, 79 sources and 71 archived papers,
  with sources last reviewed on 2026-12-07.
- **Numbers are shown whichever way a result points.** Until now a finding
  could carry only one value, so results reported as a range stayed in the
  text. On the Rodale FST page that left only two numbers, both lower for the
  organic systems (maize yield −25% in 1981–84, and a −7.6% profit gap the
  atlas computed), while +16 to +132% soil carbon was in words. A finding
  can now hold a reported range (`estimate_low`, `estimate_high`), a label
  saying what its number measures (`estimate_label`, required), a qualifier
  (`about`, `at least`, `more than`) and a note on how a number was computed
  or why there is none (`estimate_note`). A range that spans no difference
  is shown as both higher and lower, and a 95% interval that includes no
  difference as "No clear difference". Findings with a number box rise from
  11 to 24 (FST: from 2 to 10). A test now fails if a finding quotes a
  percentage without a number, linked values or a note.
- Every finding was re-read against its paper's abstract (46 of 53 have
  one; see below). Corrections:
  - Rodale FST 1999 drought: the soybean results are assigned to their
    systems (legume-based 196%, manure-based 152% of conventional), the four
    results show as a −62 to +96% range, a soybean series joins the maize one,
    and the abstract's statement that organic maize out-yielded conventional
    in four of the five drought years 1984–1998 is added.
  - Rodale FST soil carbon 2025: total nitrogen, higher in both organic
    systems, is added, with the authors' caveat on manure brought in from
    outside the manure-based system. The same caveat is added to the 2021
    soil carbon finding (+16 to +132%).
  - Rodale FST 2005 (Pimentel et al.): "~30% less fossil energy" is removed
    because the abstract gives no figure and the full text was not checked.
  - Rodale FST nitrogen-15 study (Harris et al. 1994): now checked against
    its abstract. It adds that both sources lost 39% of input, the
    year-by-year losses, the study years (1987–88) and the larger microbial
    biomass in the legume-based system.
  - Weed biomass (more than 4–6×) and weed seed bank (more than +40%) in the
    organic systems now show as numbers, as lower bounds.
  - Beltsville: maize −41% to −24% by rotation and soybean −19% shown as one
    range; no consistent difference in wheat added.
  - DOK 2022: rewritten to say which systems gained and lost carbon; the
    conventional system with manure held steady.
  - SysCom Kenya: replaced a single +12% for maize at one site with the
    abstract's full result, −13% to +12% for maize and baby corn and −50% to
    −30% for cabbage, French beans and potato.
  - SysCom India: the second crop cycle, soybean and the gross margin
    reversal (+29% conventional, then +25% organic) are added.
  - Watsonville: lower phosphorus and potassium in organic berries added.
  - Nafferton: "increased" corrected to "higher than conventional"; the
    organic rotation's carbon was stable only in the subsoil.
  - NutriNet-Santé cancer: absolute risk reduction (0.6%) added.
  - Depth and soil-mass labels removed from findings about yield, grain or
    fruit, where they did not apply.
  - Wording: the FST conventional system is "Conventional", not
    "Conventional (Control)"; Glenlea's comparison is "Conventional rotations
    with synthetic inputs, and restored native prairie", not "chemical-
    intensive".
  - Not checkable from an abstract: Foulum, WICST, SysCom Bolivia, Drinkwater
    et al. 1998, Beltsville 2009, CEFS and Neely-Kinyon have none online, and
    Glenlea's source is a general review. They are unchanged.
- **New studies on food and health**, so that the evidence on organic food is
  not drawn from two French and Cypriot studies alone: the Million Women Study
  (Bradbury et al. 2014; 623,080 UK women; all cancer RR 1.03, 95% CI
  0.99–1.07), and three reviews, Dangour et al. 2009 (no difference in
  nutrient quality), Smith-Spangler et al. 2012 (no strong evidence organic
  food is more nutritious; detectable pesticide residues 30 percentage points
  less likely) and Barański et al. 2014 (polyphenols +19% to +69%; protein,
  amino acids and fibre lower; residues 11% against 46% of samples). Figures
  come from the abstracts, and for Bradbury and Barański also from the
  open-access full text. Differences in percentage points have their own
  scale (`unit` `pp`).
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
- The Rodale Farming Systems Trial carries 23 findings from 23 papers, up
  from 2. The 21 additions are papers already in the trial's archive. Each
  finding was written after re-reading the paper's published abstract, except
  Drinkwater et al. 1998, which rests on the archive record because no
  abstract could be retrieved. They cover crop yield, soil,
  nutrient cycling, weeds, economics, food composition and soil biota, and
  include results that do not favour the organic systems. A paper in a
  study's archive that backs a finding now links to it. A finding that has
  results by system links to them ("Values for each system").
- Five more Rodale FST papers with numbers, each read from its abstract:
  - Graham et al. 2025, carbon footprint (modelled): emissions per hectare
    25–37% lower in the manure-based and 52–74% lower in the legume-based
    system than conventional (1.25–1.72 t CO₂-eq per hectare per year).
    Shown next to the number: counting CO₂ from composting the manure
    raised the manure-based system's emissions by 103–122%.
  - Pearsons et al. 2022: maize and wheat yields 10–13% lower under reduced
    tillage, with no significant effect on grain quality; quality differed
    by system in both directions (maize protein highest in the manure-based
    system, soybean protein in the legume-based, wheat protein, ash and
    sulfur in the conventional).
  - Mukherjee et al. 2020: tomato vitamin C 40% higher in the manure-based
    system than conventional in 2005, one crop in one year.
  - Ryan et al. 2010: four to seven times the weed biomass in organic maize
    with equivalent yields; mechanical weed control worked poorly. Its DOI is
    added to the archive record.
  - Das et al. 2026: grain ergothioneine highest in the conventional
    reduced-tillage system; organic soils held more microbial biomass and
    soil ergothioneine. No number: the abstract gives none.
  By direction: two numbers are lower than the comparator (emissions per
  hectare, reduced-tillage yield), two are higher (tomato vitamin C, weed
  biomass) and one finding is in words, with grain ergothioneine highest in
  the conventional system.
- A new outcome domain, **Greenhouse gases**, for the carbon-footprint result.
- **New: results by system.** A `series` block on a study records one measure
  for each management system over one or more periods, with the paper it was
  read from. Sixteen series (59 values) across five trials are included.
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
- **About and contact**, a new page (`?view=about`): why the atlas exists,
  its goal of connection, communication and networking, how its findings
  divide between food, environment and society (counted from the data:
  27, 21 and 5 of 53), how to join the network, and contact details for
  Saurav Das, Director, Farming Systems Trial, Rodale Institute. Linked from
  the top bar, every footer, and an icon in the phone top bar.
- The top bar fits at every width. Between 861 and 1280 pixels the search box
  shrinks to its icon, and below 1040 the wordmark and button text are
  hidden; the bar previously overflowed by up to 229 pixels at 861.
- Visitor counting is off unless a site owner switches it on in
  `js/config.js`. It uses no cookies and respects "Do Not Track".

### Before 1.0.0

Earlier work was not versioned. It built the study index, the Rodale Institute
Farming Systems Trial archive, the monthly link check and literature watch, and
the first version of this front end.

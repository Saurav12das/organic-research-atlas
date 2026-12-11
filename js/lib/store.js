// Loads data/atlas.json once and derives the indexes every view shares.
import { fold, uniq } from "./util.js";
import { shapeSeries } from "./series.js";
import { scaleOf } from "./present.js";

export const CATEGORIES = {
  field: { label: "Field trial", plural: "Field trials", short: "Field", cls: "cat-field" },
  diet: { label: "Diet trial", plural: "Diet trials", short: "Diet", cls: "cat-diet" },
  cohort: { label: "Observational study", plural: "Observational studies", short: "Observational", cls: "cat-cohort" },
};

const CONTINENTS = {
  "United States": "North America", Canada: "North America", Mexico: "North America",
  Switzerland: "Europe", Denmark: "Europe", "United Kingdom": "Europe", France: "Europe", Cyprus: "Europe",
  Germany: "Europe", Netherlands: "Europe", Sweden: "Europe", Norway: "Europe", Italy: "Europe", Spain: "Europe",
  Austria: "Europe", Poland: "Europe", Finland: "Europe", Belgium: "Europe",
  Bolivia: "South America", Brazil: "South America", Argentina: "South America", Peru: "South America",
  India: "Asia", China: "Asia", Japan: "Asia", Nepal: "Asia", Bangladesh: "Asia",
  Kenya: "Africa", Uganda: "Africa", Ghana: "Africa", Ethiopia: "Africa", Tanzania: "Africa",
  Australia: "Oceania", "New Zealand": "Oceania",
};

const SHORT_NAMES = {
  "baranski-review": "Barański 2014 review",
  beltsville: "Beltsville FSP",
  "cal-core": "CAL-CORE",
  cefs: "CEFS",
  "cornell-grain": "Cornell Organic Grain",
  "dangour-review": "Dangour 2009 review",
  dok: "DOK",
  foulum: "Foulum",
  glenlea: "Glenlea",
  "million-women": "Million Women Study",
  nafferton: "Nafferton NFSC",
  "neely-kinyon": "Neely-Kinyon",
  nutrinet: "NutriNet-Santé",
  organiko: "ORGANIKO",
  "rodale-fst": "Rodale FST",
  "russell-ranch": "Russell Ranch",
  "smith-spangler-review": "Stanford 2012 review",
  "upper-marlboro": "Maryland squash study",
  watsonville: "California strawberry study",
  wicst: "WICST",
  wiesengut: "Wiesengut",
};

function shortName(p) {
  if (SHORT_NAMES[p.id]) return SHORT_NAMES[p.id];
  const acronym = /\(([A-Z][A-Za-z-]{2,})\)/.exec(p.name);
  if (acronym) return acronym[1];
  const trimmed = p.name.replace(/\s+(long-term|farming systems|trial|study|experiment|project).*$/i, "").trim();
  return trimmed.length >= 3 ? trimmed : p.name;
}

function spanFor(p, findings, reviewedYear) {
  const start = p.start_year;
  if (p.design === "Long-term field trial") {
    return { start, end: reviewedYear, ongoing: true, label: `${reviewedYear - start} yrs`, long: `Running since ${start} (${reviewedYear - start} years)` };
  }
  const range = /(\d{4})\s*[–-]\s*(\d{2,4})/.exec(p.period || "");
  if (range) {
    let end = Number(range[2]);
    if (end < 100) end += Math.floor(Number(range[1]) / 100) * 100;
    return { start: Number(range[1]), end, ongoing: false, label: `${range[1]}–${String(end).slice(2)}`, long: p.period };
  }
  const lastFinding = Math.max(start, ...findings.map((f) => f.year || start));
  return { start, end: lastFinding, ongoing: false, open: true, label: `from ${start}`, long: p.period };
}

let cache;

export async function loadAtlas(base = "") {
  if (cache) return cache;
  const response = await fetch(base + "data/atlas.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Could not load the atlas data (HTTP " + response.status + ").");
  cache = derive(await response.json());
  return cache;
}

export function derive(data) {
  const reviewedYear = Number(String(data.reviewed_on).slice(0, 4));
  const sources = new Map(data.sources.map((s) => [s.id, s]));
  const people = new Map(data.researchers.map((r) => [r.id, { ...r, credits: [], bridges: [] }]));
  const projects = new Map();

  for (const p of data.projects) {
    projects.set(p.id, {
      ...p,
      cat: CATEGORIES[p.category] ? p.category : "field",
      short: shortName(p),
      continent: CONTINENTS[p.country] || "Other",
      place: uniq([p.city, p.city.includes(p.country) ? null : p.country]).join(", "),
      findings: [],
      team: [],
      pubs: [],
      series: [],
      sourceList: p.sources.map((id) => sources.get(id)).filter(Boolean),
    });
  }

  const evidence = data.evidence.map((e) => {
    const project = projects.get(e.project_id);
    const item = { ...e, project, source: sources.get(e.source_id) || null };
    item.scale = scaleOf(e);
    item.series = [];
    item.text = fold([
      project.name, project.country, e.outcome_domain, e.outcome, e.exposure, e.comparator, e.finding, e.limitation,
      e.measure, e.sampling_depth_cm, e.transition_status, item.source?.title, ...project.crops, ...project.practices,
    ].join(" "));
    project.findings.push(item);
    return item;
  });

  for (const c of data.contributions) {
    const person = people.get(c.researcher_id);
    const project = projects.get(c.project_id);
    if (!person || !project) continue;
    const credit = { person, project, role: c.role, institution: c.institution, source: sources.get(c.source_id) || null };
    person.credits.push(credit);
    project.team.push(credit);
  }

  const publications = (data.publications || []).map((pub) => {
    const project = projects.get(pub.project_id);
    const item = { ...pub, project };
    item.text = fold([
      pub.title, (pub.authors || []).join(" "), pub.venue, pub.outcome, pub.finding, pub.doc_type,
      ...(pub.topics || []), ...(pub.crops || []), pub.year,
    ].join(" "));
    project?.pubs.push(item);
    return item;
  });

  // Results by system: one measure for each management system over one or more periods.
  const series = (data.series || []).map((raw) => {
    const project = projects.get(raw.project_id);
    const item = { ...shapeSeries(raw), project };
    project?.series.push(item);
    // A finding stated in words can point at the values behind it.
    if (raw.evidence_id) evidence.find((e) => e.id === raw.evidence_id)?.series.push(item);
    return item;
  });

  // Cross-trial links: an indexed researcher who co-authored papers in another trial's archive.
  for (const pub of publications) {
    for (const rid of pub.researcher_ids || []) {
      const person = people.get(rid);
      if (!person || person.credits.some((c) => c.project.id === pub.project_id)) continue;
      let bridge = person.bridges.find((b) => b.project.id === pub.project_id);
      if (!bridge) person.bridges.push(bridge = { project: pub.project, pubs: [] });
      bridge.pubs.push(pub);
    }
  }

  for (const project of projects.values()) {
    project.findings.sort((a, b) => (b.year || 0) - (a.year || 0));
    project.span = spanFor(project, project.findings, reviewedYear);
    project.years = project.span.ongoing ? reviewedYear - project.span.start : null;
    project.text = fold([
      project.name, project.short, project.design, project.city, project.region, project.country, project.continent,
      project.focus, project.soil, project.soil_group, project.climate, project.climate_zone, project.nutrient_source,
      project.control_arm, ...project.topics, ...project.practices, ...project.crops,
      ...project.team.map((t) => t.person.name + " " + t.institution),
      ...project.findings.map((f) => f.outcome_domain + " " + f.outcome),
    ].join(" "));
  }
  for (const person of people.values()) {
    person.institutions = uniq(person.credits.map((c) => c.institution));
    person.text = fold([person.name, ...person.institutions, ...person.credits.map((c) => c.project.name + " " + c.role)].join(" "));
  }

  const projectList = [...projects.values()].sort((a, b) => a.span.start - b.span.start || a.name.localeCompare(b.name));
  const peopleList = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const starts = projectList.map((p) => p.span.start);

  return {
    schemaVersion: data.schema_version,
    version: data.version || "",
    releasedOn: data.released_on || "",
    license: data.license || {},
    series,
    reviewedOn: data.reviewed_on,
    reviewedYear,
    sources,
    projects,
    projectList,
    people,
    peopleList,
    evidence,
    publications,
    contributions: data.contributions,
    axis: { min: Math.min(...starts), max: reviewedYear },
    countries: uniq(projectList.map((p) => p.country)),
    institutions: uniq(data.contributions.map((c) => c.institution)),
  };
}

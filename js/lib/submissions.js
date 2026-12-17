// Studies sent in through Add a study and published by an atlas admin (supabase/migrations/
// 20261219000000_study_submissions.sql). They are shown next to the curated findings, in the
// same shape, and always marked as community submissions: they are not in data/atlas.json, so
// the atlas's charts, counts and downloads leave them out until a curator adds them to content/.
import { fold, uniq, slugify } from "./util.js";
import { scaleOf } from "./present.js";

export const LICENSE_LABELS = { "CC-BY-4.0": "CC BY 4.0", "CC0-1.0": "CC0 1.0" };

const day = (value) => (value ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

/** A published study (a row of public.published_studies()) as a finding the atlas can draw. */
export function asFinding(row, atlas) {
  const project = (row.atlas_project_id && atlas.projects.get(row.atlas_project_id)) || null;
  const item = {
    id: "s-" + row.id,
    submissionId: row.id,
    community: true,
    project,
    study_name: project ? project.name : row.study_name,
    place: uniq([row.city, row.country]).join(", "),
    lat: row.lat,
    lng: row.lng,
    design: row.design,
    year: row.year,
    outcome_domain: row.outcome_domain,
    outcome: row.outcome || row.outcome_domain,
    exposure: row.exposure,
    comparator: row.comparator,
    finding: row.finding,
    limitation: row.limitation,
    measure: row.measure,
    estimate: row.estimate,
    unit: row.unit,
    ci95_low: row.ci95_low,
    ci95_high: row.ci95_high,
    sampling_depth_cm: row.sampling_depth,
    esm_standardized: row.esm_standardized,
    transition_status: row.transition_status,
    researchers: row.researchers || [],
    source: { title: row.citation || "doi:" + row.doi, url: row.doi ? "https://doi.org/" + row.doi : null, doi: row.doi },
    credit: row.submitter_name,
    creditAffiliation: row.submitter_affiliation,
    publishedAt: row.published_at,
    publishedOn: day(row.published_at),
    licenseLabel: LICENSE_LABELS[row.license] || row.license,
    series: [],
  };
  item.scale = scaleOf(item);
  item.text = fold([
    item.study_name, item.place, item.outcome_domain, item.outcome, item.exposure, item.comparator, item.finding,
    item.limitation, item.measure, item.source.title, row.doi, ...item.researchers, row.institution, item.credit,
  ].join(" "));
  return item;
}

/**
 * A study (a row of public.study_submissions) in the shape of content/projects/<id>.json, for a
 * curator who folds it into the curated dataset. Ids are suggestions to check, not final.
 */
export function atlasRecord(row, schemaVersion) {
  const projectId = row.atlas_project_id || slugify(row.study_name) || "new-study";
  const sourceId = projectId + "-" + (row.year || "paper");
  return {
    schema_version: schemaVersion,
    origin: { table: "study_submissions", id: row.id, sent_by: row.submitter_name || null, license: row.license, training_consent: Boolean(row.training_consent) },
    source: { id: sourceId, title: row.citation || null, url: row.doi ? "https://doi.org/" + row.doi : null, doi: row.doi || null },
    project: {
      id: projectId, existing: Boolean(row.atlas_project_id), name: row.study_name, design: row.design || null, city: row.city || null,
      country: row.country || null, lat: row.lat ?? null, lng: row.lng ?? null, nutrient_source: row.nutrient_source || null,
      control_arm: row.comparator || null, sources: [sourceId],
    },
    researchers: (row.researchers || []).map((name, i) => ({
      id: slugify(name), name, orcid: i === 0 ? row.orcid || null : null, institution: row.institution || null,
    })),
    evidence: [{
      id: projectId + "-e?", project_id: projectId, source_id: sourceId, year: row.year ?? null,
      outcome_domain: row.outcome_domain, exposure: row.exposure, comparator: row.comparator, outcome: row.outcome || null,
      measure: row.measure || null, estimate: row.estimate ?? null, unit: row.unit || null,
      ci95_low: row.ci95_low ?? null, ci95_high: row.ci95_high ?? null, sampling_depth_cm: row.sampling_depth || null,
      esm_standardized: row.esm_standardized ?? null, transition_status: row.transition_status || null,
      finding: row.finding, limitation: row.limitation || null,
    }],
  };
}

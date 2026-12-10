// Agronomy-aware text search: typing "AMF" also finds "VAM" and "mycorrhizal", and so on.
import { esc, fold, raw } from "./util.js";

const SYNONYMS = [
  { triggers: ["amf", "vam", "mycorrhiza", "mycorrhizae", "mycorrhizal", "arbuscular"],
    terms: ["amf", "vam", "mycorrhiz", "arbuscular", "am fungi"], label: "arbuscular mycorrhizal fungi (AMF, VAM)" },
  { triggers: ["microbe", "microbes", "microbial", "microbiome", "microbiomes", "microbiota", "biota"],
    terms: ["microb", "biota", "mycorrhiz", "fungi", "fungus", "fungal", "nematode", "earthworm", "rhizosphere", "bacteria", "soil biology"],
    label: "soil microbes, fungi and fauna" },
  { triggers: ["soc", "carbon"], terms: ["soc", "soil organic carbon", "soil carbon", "carbon"], label: "soil organic carbon" },
  { triggers: ["som"], terms: ["som", "soil organic matter", "organic matter"], label: "soil organic matter" },
  { triggers: ["ghg", "emissions", "climate"], terms: ["ghg", "greenhouse", "emission", "carbon footprint", "global warming", "climate"], label: "greenhouse gases and climate" },
  { triggers: ["nitrate", "nitrogen"], terms: ["nitrogen", "nitrate", "n-15", "leaching"], label: "nitrogen and nitrate" },
  { triggers: ["tillage", "no-till", "notill", "plough", "plow"], terms: ["tillage", "no-till", "tilled", "plough", "plow"], label: "tillage and no-till" },
  { triggers: ["drought", "water", "infiltration"], terms: ["drought", "water", "infiltration", "hydraulic", "extreme climate"], label: "water and drought" },
  { triggers: ["profit", "profitability", "economic", "economics"], terms: ["profit", "economic", "cost", "income", "return", "premium"], label: "costs and profitability" },
  { triggers: ["corn", "maize"], terms: ["corn", "maize"], label: "maize (corn)" },
  { triggers: ["weed", "weeds"], terms: ["weed"], label: "weeds" },
  { triggers: ["pesticide", "pesticides", "pyrethroid"], terms: ["pesticide", "pyrethroid", "biomarker", "herbicide"], label: "pesticides and exposure biomarkers" },
];

/** Parse a query into AND-groups of OR-alternatives. Returns null for an empty query. */
export function parseQuery(text) {
  const words = fold(text).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const groups = [];
  const notes = [];
  const marks = new Set();
  for (const word of words) {
    const hit = SYNONYMS.find((g) => g.triggers.includes(word));
    if (hit) {
      groups.push(hit.terms);
      if (!notes.includes(hit.label)) notes.push(hit.label);
      hit.terms.forEach((t) => t.length >= 3 && marks.add(t));
    } else {
      groups.push([word]);
      if (word.length >= 2) marks.add(word);
    }
  }
  return { groups, notes, marks: [...marks].sort((a, b) => b.length - a.length) };
}

export const matches = (foldedText, query) =>
  !query || query.groups.every((alts) => alts.some((term) => foldedText.includes(term)));

/** Escape `text` and wrap query matches in <mark>. */
export function mark(text, query) {
  const safe = esc(text);
  if (!query || !query.marks.length || !safe) return raw(safe);
  const pattern = query.marks.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return raw(safe.replace(new RegExp("(" + pattern + ")", "gi"), "<mark>$1</mark>"));
}

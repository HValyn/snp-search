// Turns database answers into what the page shows. No network and no page code here, so it is easy to test.

export const MAX_IDS = 50;

/** Find rsIDs in pasted text. Returns unique IDs and the words that were not IDs. */
export function readIds(text) {
  const words = text.split(/[\s,;]+/).filter(Boolean);
  const ids = new Set();
  const bad = [];
  for (const word of words) {
    if (/^rs[1-9]\d{0,11}$/i.test(word)) ids.add(word.toLowerCase());
    else bad.push(word);
  }
  return { ids: [...ids], bad };
}

/** Open Targets search also returns IDs that merely start the same, so keep exact matches only. */
export function exactMatches(hits, rsId) {
  return hits.map((hit) => hit.object).filter((v) => v?.rsIds?.some((id) => id.toLowerCase() === rsId));
}

export const plainLabel = (label) => (label ?? "").replaceAll("_", " ");

const OUTSIDE = new Set(["upstream_gene_variant", "downstream_gene_variant", "intergenic_variant"]);

/** The gene the variant sits in, or else the nearest protein-coding gene. */
export function location(consequences) {
  const inside = consequences
    .map((c) => ({ ...c, labels: c.variantConsequences.map((v) => v.label) }))
    .filter((c) => c.target && c.labels.some((label) => !OUTSIDE.has(label)));
  if (inside.length) {
    const coding = (c) => (c.target.biotype === "protein_coding" ? 1 : 0);
    inside.sort((a, b) => coding(b) - coding(a) || (b.consequenceScore ?? 0) - (a.consequenceScore ?? 0));
    const best = inside[0];
    return {
      inside: true,
      gene: best.target.approvedSymbol,
      geneId: best.target.id,
      effect: plainLabel(best.labels.find((label) => !OUTSIDE.has(label))),
      change: best.aminoAcidChange ?? null,
      others: [...new Set(inside.slice(1).map((c) => c.target.approvedSymbol))].filter((g) => g !== best.target.approvedSymbol),
    };
  }
  const near = consequences
    .filter((c) => c.target?.biotype === "protein_coding" && c.distanceFromFootprint != null)
    .sort((a, b) => a.distanceFromFootprint - b.distanceFromFootprint)[0];
  if (!near) return null;
  return { inside: false, gene: near.target.approvedSymbol, geneId: near.target.id, distance: near.distanceFromFootprint, others: [] };
}

const ANCESTRY = {
  afr: "African / African American", ami: "Amish", amr: "Admixed American", asj: "Ashkenazi Jewish", eas: "East Asian",
  fin: "Finnish", mid: "Middle Eastern", nfe: "European (non-Finnish)", sas: "South Asian", remaining: "Other",
};

/** gnomAD frequencies of the alternate allele, highest first. */
export function frequencies(rows) {
  return (rows ?? [])
    .map((row) => ({ name: ANCESTRY[row.populationName.replace(/_adj$/, "")] ?? row.populationName, value: row.alleleFrequency }))
    .sort((a, b) => b.value - a.value);
}

export function percent(value) {
  if (value === 0) return "0%";
  const p = value * 100;
  if (p < 0.01) return "under 0.01%";
  if (p > 99 && p < 100) return "over 99%";
  return `${p >= 10 ? Math.round(p) : Number(p.toPrecision(2))}%`;
}

/** Compare p-values by exponent first, because many are too small for a normal number. */
const comparePValue = (a, b) => a.exponent - b.exponent || a.mantissa - b.mantissa;

export function pValueText(p) {
  return `${Number(p.mantissa.toPrecision(2))} × 10${[...String(p.exponent)].map((c) => (c === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[c])).join("")}`;
}

const posterior = (row) => row.locus?.rows?.[0]?.posteriorProbability ?? null;

/** One line per trait: how many signals, the strongest one, and how likely this variant is the cause. */
export function traits(rows) {
  const found = new Map();
  for (const row of rows) {
    const names = row.study?.diseases?.map((d) => d.name) ?? [];
    if (!names.length) names.push(row.study?.traitFromSource || "Trait not named");
    for (const name of new Set(names)) {
      const p = { mantissa: row.pValueMantissa, exponent: row.pValueExponent };
      const entry = found.get(name) ?? { name, signals: 0, p: null, study: null, posterior: null };
      entry.signals += 1;
      if (p.mantissa != null && p.exponent != null && (!entry.p || comparePValue(p, entry.p) < 0)) {
        entry.p = p;
        entry.study = row.study?.id ?? null;
      }
      if (posterior(row) != null) entry.posterior = Math.max(entry.posterior ?? 0, posterior(row));
      found.set(name, entry);
    }
  }
  const strength = (a, b) => (a.p && b.p ? comparePValue(a.p, b.p) : Number(!a.p) - Number(!b.p));
  return [...found.values()].sort((a, b) => strength(a, b) || b.signals - a.signals);
}

/** For each signal, count the gene that Open Targets ranks first. */
export function likelyGenes(rows) {
  const genes = new Map();
  let scored = 0;
  for (const row of rows) {
    const best = [...(row.l2GPredictions?.rows ?? [])].sort((a, b) => b.score - a.score)[0];
    if (!best?.target) continue;
    scored += 1;
    const entry = genes.get(best.target.id) ?? { id: best.target.id, name: best.target.approvedSymbol, signals: 0, scores: [] };
    entry.signals += 1;
    entry.scores.push(best.score);
    genes.set(best.target.id, entry);
  }
  const list = [...genes.values()].map(({ scores, ...gene }) => {
    scores.sort((a, b) => a - b);
    const middle = scores.length >> 1;
    return { ...gene, score: scores.length % 2 ? scores[middle] : (scores[middle - 1] + scores[middle]) / 2 };
  });
  return { scored, genes: list.sort((a, b) => b.signals - a.signals || b.score - a.score) };
}

/** Open Targets scores run from 0 to 1. Under 0.5 the model itself thinks the gene is probably not the cause. */
export const WEAK_SCORE = 0.5;

const REVIEW = [
  "practice guideline", "reviewed by expert panel", "criteria provided, multiple submitters, no conflicts",
  "criteria provided, conflicting classifications", "criteria provided, conflicting interpretations", "criteria provided, single submitter",
];
const reviewRank = (text) => (REVIEW.indexOf(text) + 1 || REVIEW.length + 1);

/** ClinVar records, best reviewed first, joined when disease and meaning are the same. */
export function clinical(rows) {
  const found = new Map();
  for (const row of rows ?? []) {
    const meaning = (row.clinicalSignificances ?? []).join(", ") || "not provided";
    const disease = row.disease?.name ?? row.diseaseFromSource ?? "Condition not named";
    const key = `${disease}|${meaning}`;
    const old = found.get(key);
    if (!old || reviewRank(row.confidence) < reviewRank(old.review)) {
      found.set(key, { disease, meaning, review: row.confidence ?? "no review status", record: row.studyId ?? null });
    }
  }
  return [...found.values()].sort((a, b) => reviewRank(a.review) - reviewRank(b.review) || a.disease.localeCompare(b.disease));
}

const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** A few plain sentences. Each one only repeats what a database says. */
export function summary(variant, rows, total) {
  const lines = [];
  const place = location(variant.transcriptConsequences ?? []);
  if (place?.inside) lines.push(`It lies in ${place.gene}. Type of change: ${place.effect}${place.change ? ` (${place.change})` : ""}.`);
  else if (place) lines.push(`It lies outside genes. The nearest protein-coding gene is ${place.gene}, ${distanceText(place.distance)} away.`);

  const freq = frequencies(variant.alleleFrequencies);
  if (freq.length) {
    const [high, low] = [percent(freq[0].value), percent(freq.at(-1).value)];
    lines.push(`Frequency of the ${shortAllele(variant.alternateAllele)} allele: ${high === low ? high : `${low} to ${high}`}, depending on ancestry.`);
  }
  if (total) {
    const { scored, genes } = likelyGenes(rows);
    const top = traits(rows).slice(0, 3).map((t) => t.name);
    lines.push(`It is a candidate in ${total.toLocaleString("en")} GWAS ${total === 1 ? "signal" : "signals"}. The strongest are for ${list(top)}.`);
    if (genes.length) lines.push(`${genes[0].name} is the top-ranked gene in ${genes[0].signals.toLocaleString("en")} of ${scored.toLocaleString("en")} scored signals${genes[0].score < WEAK_SCORE ? ", but its typical score is low, so treat this as weak evidence" : ""}.`);
  } else lines.push("No GWAS signal in Open Targets includes it.");

  const records = clinical(variant.evidences?.rows);
  if (records.length) {
    const meanings = [...new Set(records.map((r) => r.meaning))];
    lines.push(`ClinVar classifications: ${list(meanings.slice(0, 3))}${meanings.length > 3 ? ", and others" : ""}.`);
  }
  return lines;
}

export const shortAllele = (allele) => (allele.length > 12 ? `${allele.slice(0, 10)}… (${allele.length} bases)` : allele);

export function distanceText(bases) {
  return bases < 1000 ? `${bases} bases` : `${Math.round(bases / 1000).toLocaleString("en")} kb`;
}

/** When an rsID has several alleles, start with the one that has the most evidence. */
export function mostEvidence(variants) {
  const weight = (v) => (v.gwas?.count ?? 0) + (v.evidences?.count ?? 0);
  return [...variants].sort((a, b) => weight(b) - weight(a))[0];
}

const PREDICTORS = { SIFT: "SIFT", AlphaMissense: "AlphaMissense", LOFTEE: "LOFTEE" };

/** Predictions that come with a verdict in words. */
export function predictions(rows) {
  return (rows ?? [])
    .filter((row) => PREDICTORS[row.method] && row.assessment)
    .map((row) => ({ method: PREDICTORS[row.method], verdict: row.assessment === "HC" ? "high-confidence loss of function" : row.assessment === "LC" ? "low-confidence loss of function" : row.assessment.replaceAll("_", " "), score: row.score }));
}

/** Cells that start with = + - @ can run as formulas in a spreadsheet, so they get a leading quote. */
export function csv(rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

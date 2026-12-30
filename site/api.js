// Talks to the public databases. Requests go straight from the browser to them.
import { exactMatches } from "./logic.js";

const OPEN_TARGETS = "https://api.platform.opentargets.org/api/v4/graphql";
const ENSEMBL = "https://rest.ensembl.org/variation/human/";
const GWAS_CATALOG = "https://www.ebi.ac.uk/gwas/rest/api/v2/";
const PAGE = 500;
const MAX_PAGES = 6;

async function fetchJson(url, options = {}, signal) {
  const limit = AbortSignal.timeout(45000);
  const response = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, limit]) : limit });
  if (!response.ok) {
    const error = new Error(`The database answered with error ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function ask(query, variables, signal) {
  const answer = await fetchJson(
    OPEN_TARGETS,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }) },
    signal,
  );
  if (answer.errors?.length || !answer.data) throw new Error("Open Targets could not answer this question.");
  return answer.data;
}

const VARIANT = `fragment V on Variant {
  id rsIds chromosome position referenceAllele alternateAllele
  alleleFrequencies { populationName alleleFrequency }
  variantEffect { method assessment score }
  transcriptConsequences { aminoAcidChange distanceFromFootprint consequenceScore target { id approvedSymbol biotype } variantConsequences { label } }
  evidences(datasourceIds: ["eva"], size: 200) { count rows { studyId disease { name } diseaseFromSource clinicalSignificances confidence } }
  gwas: credibleSets(studyTypes: [gwas], page: { index: 0, size: 1 }) { count }
}`;

/** Full records for every allele of each rsID, asked for in groups. Returns a map from rsID to variants. */
export async function findVariants(ids, signal, onProgress = () => {}) {
  const found = new Map();
  for (let start = 0; start < ids.length; start += 10) {
    const part = ids.slice(start, start + 10);
    const search = part
      .map((id, i) => `s${i}: search(queryString: ${JSON.stringify(id)}, entityNames: ["variant"], page: { index: 0, size: 50 }) { hits { object { ... on Variant { id rsIds } } } }`)
      .join("\n");
    const hits = await ask(`{ ${search} }`, {}, signal);
    const wanted = part.map((id, i) => [id, exactMatches(hits[`s${i}`].hits, id).map((v) => v.id)]);
    const variantIds = [...new Set(wanted.flatMap(([, list]) => list))];
    const records = new Map();
    for (let i = 0; i < variantIds.length; i += 5) {
      const group = variantIds.slice(i, i + 5);
      const fields = group.map((id, n) => `v${n}: variant(variantId: ${JSON.stringify(id)}) { ...V }`).join("\n");
      for (const variant of Object.values(await ask(`${VARIANT} { ${fields} }`, {}, signal))) if (variant) records.set(variant.id, variant);
    }
    for (const [id, list] of wanted) found.set(id, list.map((v) => records.get(v)).filter(Boolean));
    onProgress(Math.min(start + 10, ids.length));
  }
  return found;
}

/** GWAS signals whose list of possible causes includes this variant. */
export async function gwasSignals(variantId, total, signal) {
  const query = `query ($id: String!, $index: Int!) { variant(variantId: $id) {
    credibleSets(studyTypes: [gwas], page: { index: $index, size: ${PAGE} }) { rows {
      pValueMantissa pValueExponent
      study { id traitFromSource diseases { name } }
      locus(variantIds: [$id]) { rows { posteriorProbability } }
      l2GPredictions(page: { index: 0, size: 1 }) { rows { score target { id approvedSymbol } } }
    } } } }`;
  const pages = Math.min(Math.ceil(total / PAGE), MAX_PAGES);
  const answers = await Promise.all(Array.from({ length: pages }, (_, index) => ask(query, { id: variantId, index }, signal)));
  return answers.flatMap((answer) => answer.variant?.credibleSets?.rows ?? []);
}

/** Published associations from GWAS Catalog, for variants Open Targets leaves out. Null means it has none. */
export async function askGwasCatalog(id, size, signal) {
  const associations = await fetchJson(`${GWAS_CATALOG}associations?rs_id=${encodeURIComponent(id)}&size=${size}&sort=p_value&direction=asc`, {}, signal);
  const total = associations.page?.totalElements ?? 0;
  if (!total) return null;
  const variant = await fetchJson(`${GWAS_CATALOG}single-nucleotide-polymorphisms/${encodeURIComponent(id)}`, {}, signal);
  const spot = variant.locations?.[0];
  return {
    total,
    location: spot ? `${spot.chromosome_name}:${spot.chromosome_position}` : null,
    alleles: variant.alleles?.replace(/ \(.*\)$/, "") ?? null,
    effect: variant.most_severe_consequence,
    genes: variant.mapped_genes ?? [],
    rows: associations._embedded?.associations ?? [],
  };
}

/** The same for many IDs, four at a time to go easy on the server. Failed IDs are listed apart. */
export async function askGwasCatalogMany(ids, signal) {
  const found = new Map();
  const failed = [];
  const queue = [...ids];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const answer = await askGwasCatalog(id, 1, signal);
        if (answer) found.set(id, answer);
      } catch {
        signal?.throwIfAborted();
        failed.push(id);
      }
    }
  }));
  return { found, failed };
}

/** Last resort: checks that an ID exists. Also finds the new name of a merged rsID. Null means unknown. */
export async function askEnsembl(id, signal) {
  try {
    const answer = await fetchJson(`${ENSEMBL}${encodeURIComponent(id)}?content-type=application/json`, {}, signal);
    const place = answer.mappings?.find((m) => m.assembly_name === "GRCh38" && /^(\d+|X|Y|MT)$/.test(m.seq_region_name));
    return { name: answer.name, effect: answer.most_severe_consequence, alleles: place?.allele_string, location: place?.location };
  } catch (error) {
    if (error.status === 400 || error.status === 404) return null;
    throw error;
  }
}

export async function dataVersion() {
  const { meta } = await ask("{ meta { dataVersion { year month } } }", {});
  return `20${meta.dataVersion.year}.${meta.dataVersion.month}`;
}

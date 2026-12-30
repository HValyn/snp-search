import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clinical, csv, exactMatches, frequencies, likelyGenes, location, mostEvidence, pValueText, percent, predictions, readIds, summary, traits,
} from "../site/logic.js";

const gene = (symbol, labels, more = {}) => ({
  target: { id: `ENSG_${symbol}`, approvedSymbol: symbol, biotype: "protein_coding" },
  variantConsequences: labels.map((label) => ({ label })), consequenceScore: 0.1, distanceFromFootprint: 0, aminoAcidChange: null, ...more,
});
const signal = (names, mantissa, exponent, chance, genes = []) => ({
  pValueMantissa: mantissa, pValueExponent: exponent, study: { id: `S${exponent}`, traitFromSource: "raw", diseases: names.map((name) => ({ name })) },
  locus: { rows: chance == null ? [] : [{ posteriorProbability: chance }] },
  l2GPredictions: { rows: genes.map(([name, score]) => ({ score, target: { id: name, approvedSymbol: name } })) },
});

test("IDs are read from messy lists, without repeats", () => {
  assert.deepEqual(readIds(" rs1, RS22;rs1\n\trs3 "), { ids: ["rs1", "rs22", "rs3"], bad: [] });
  assert.deepEqual(readIds("rs0 rsx 7:123 rs12<script>").ids, []);
  assert.deepEqual(readIds(""), { ids: [], bad: [] });
});

test("search results that only start with the same number are dropped", () => {
  const hits = [{ object: { id: "a", rsIds: ["rs334"] } }, { object: { id: "b", rsIds: ["rs334782"] } }, { object: {} }, {}];
  assert.deepEqual(exactMatches(hits, "rs334").map((v) => v.id), ["a"]);
});

test("a gene the variant sits in beats a nearby one", () => {
  const found = location([gene("NEAR", ["downstream_gene_variant"], { distanceFromFootprint: 10, consequenceScore: 0.9 }), gene("IN", ["intron_variant"])]);
  assert.equal(found.gene, "IN");
  assert.equal(found.effect, "intron variant");
});

test("outside genes, the nearest protein-coding gene is named", () => {
  const rna = gene("RNA", ["upstream_gene_variant"], { distanceFromFootprint: 5 });
  rna.target.biotype = "lncRNA";
  const found = location([gene("FAR", ["upstream_gene_variant"], { distanceFromFootprint: 9000 }), rna, gene("CLOSE", ["downstream_gene_variant"], { distanceFromFootprint: 700 })]);
  assert.deepEqual([found.inside, found.gene, found.distance], [false, "CLOSE", 700]);
  assert.equal(location([]), null);
});

test("percentages never round a rare allele to zero or a near-certain one to 100%", () => {
  assert.deepEqual([0, 0.00001, 0.0021, 0.071, 0.4, 0.9999, 1].map(percent), ["0%", "under 0.01%", "0.21%", "7.1%", "40%", "over 99%", "100%"]);
  assert.equal(frequencies([{ populationName: "eas_adj", alleleFrequency: 0.1 }, { populationName: "nfe_adj", alleleFrequency: 0.3 }])[0].name, "European (non-Finnish)");
});

test("traits are ranked by p-values far too small for normal numbers", () => {
  const found = traits([signal(["A"], 9, -400, 0.2), signal(["B"], 2, -1315, 0.1), signal(["A"], 1, -500, 0.9), signal([], null, null, null)]);
  assert.deepEqual(found.map((t) => t.name), ["B", "A", "raw"]);
  assert.deepEqual([found[1].signals, found[1].p.exponent, found[1].posterior, found[1].study], [2, -500, 0.9, "S-500"]);
  assert.equal(pValueText(found[0].p), "2 × 10⁻¹³¹⁵");
});

test("only the first-ranked gene of each signal counts", () => {
  const { scored, genes } = likelyGenes([signal(["A"], 1, -9, 1, [["Y", 0.2], ["X", 0.9]]), signal(["A"], 1, -9, 1, [["X", 0.7]]), signal(["A"], 1, -9, 1)]);
  assert.equal(scored, 2);
  assert.deepEqual(genes.map((g) => [g.name, g.signals, g.score]), [["X", 2, 0.8]].map(([n, s, v]) => [n, s, v]));
});

test("the best-reviewed clinical record is kept and shown first", () => {
  const row = (name, meaning, confidence) => ({ disease: { name }, clinicalSignificances: [meaning], confidence, studyId: confidence });
  const found = clinical([
    row("B", "pathogenic", "criteria provided, single submitter"), row("A", "benign", "no assertion criteria provided"), row("B", "pathogenic", "reviewed by expert panel"),
  ]);
  assert.deepEqual(found.map((r) => [r.disease, r.review]), [["B", "reviewed by expert panel"], ["A", "no assertion criteria provided"]]);
});

const variant = { alternateAllele: "T", transcriptConsequences: [gene("G", ["missense_variant"], { aminoAcidChange: "C282Y" })], alleleFrequencies: [], evidences: { rows: [] } };

test("the summary warns when the gene score is weak", () => {
  const weak = summary(variant, [signal(["A"], 1, -9, 1, [["HFE", 0.12]])], 1).join(" ");
  assert.match(weak, /missense variant \(C282Y\)/);
  assert.match(weak, /weak evidence/);
  assert.doesNotMatch(summary(variant, [signal(["A"], 1, -9, 1, [["HFE", 0.9]])], 1).join(" "), /weak/);
  assert.match(summary(variant, [], 0).join(" "), /No GWAS signal in Open Targets/);
});

test("the allele with the most evidence comes first", () => {
  assert.equal(mostEvidence([{ id: "a", gwas: { count: 0 }, evidences: { count: 1 } }, { id: "b", gwas: { count: 5 } }]).id, "b");
});

test("only predictions with a verdict are shown", () => {
  const found = predictions([{ method: "SIFT", assessment: "deleterious_low_confidence", score: 0 }, { method: "VEP", assessment: "x" }, { method: "LOFTEE", assessment: "HC" }, { method: "AlphaMissense", assessment: null }]);
  assert.deepEqual(found.map((p) => p.verdict), ["deleterious low confidence", "high-confidence loss of function"]);
});

test("CSV cells are quoted and cannot run as formulas", () => {
  assert.equal(csv([["a,b", 'say "hi"', "=1+1", "-2", 5, null]]), `"a,b","say ""hi""",'=1+1,'-2,5,\r\n`);
});

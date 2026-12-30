import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { askEnsembl, askGwasCatalog, askGwasCatalogMany, findVariants, gwasSignals } from "../site/api.js";

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test("variants are looked up in groups and matched to the right ID", async () => {
  let calls = 0;
  globalThis.fetch = async (url, { body }) => {
    calls += 1;
    const { query } = JSON.parse(body);
    const data = {};
    for (const [, key, id] of query.matchAll(/(s\d+): search\(queryString: "(rs\d+)"/g)) data[key] = { hits: id === "rs5" ? [] : [{ object: { id: `1_${id}`, rsIds: [id] } }] };
    for (const [, key, id] of query.matchAll(/(v\d+): variant\(variantId: "([^"]+)"/g)) data[key] = { id };
    return reply({ data });
  };
  const ids = Array.from({ length: 12 }, (_, i) => `rs${i + 1}`);
  const found = await findVariants(ids);
  assert.deepEqual(found.get("rs12"), [{ id: "1_rs12" }]);
  assert.deepEqual(found.get("rs5"), []);
  assert.equal(calls, 5); // Two searches, then 9 and 2 variants in groups of five.
});

test("signals are read page by page, up to a limit", async () => {
  const pages = [];
  globalThis.fetch = async (url, { body }) => {
    const { index } = JSON.parse(body).variables;
    pages.push(index);
    return reply({ data: { variant: { credibleSets: { rows: [index] } } } });
  };
  assert.deepEqual(await gwasSignals("v", 1200), [0, 1, 2]);
  pages.length = 0;
  await gwasSignals("v", 99999);
  assert.equal(pages.length, 6);
});

test("an error from the database is never read as an empty answer", async () => {
  globalThis.fetch = async () => reply({ errors: [{ message: "too expensive" }], data: null });
  await assert.rejects(findVariants(["rs1"]));
  globalThis.fetch = async () => reply({}, 500);
  await assert.rejects(gwasSignals("v", 1));
  await assert.rejects(askGwasCatalog("rs1", 1));
  await assert.rejects(askEnsembl("rs1"));
});

test("Ensembl's not-found answer means unknown", async () => {
  globalThis.fetch = async () => reply({ error: "not found" }, 400);
  assert.equal(await askEnsembl("rs1"), null);
});

test("one failed GWAS Catalog lookup does not lose the others", async () => {
  globalThis.fetch = async (url) => {
    if (url.includes("rs2")) return reply({}, 503);
    if (url.includes("rs3")) return reply({ page: { totalElements: 0 } });
    if (url.includes("associations")) return reply({ page: { totalElements: 4 }, _embedded: { associations: [] } });
    return reply({ alleles: "T/C (forward)", most_severe_consequence: "intron_variant", mapped_genes: ["G"], locations: [] });
  };
  const { found, failed } = await askGwasCatalogMany(["rs1", "rs2", "rs3"]);
  assert.deepEqual([...found.keys()], ["rs1"]);
  assert.equal(found.get("rs1").alleles, "T/C");
  assert.deepEqual(failed, ["rs2"]);
});

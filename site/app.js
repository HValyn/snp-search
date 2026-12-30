import { askEnsembl, askGwasCatalog, askGwasCatalogMany, dataVersion, findVariants, gwasSignals } from "./api.js";
import {
  MAX_IDS, WEAK_SCORE, clinical, csv, distanceText, frequencies, likelyGenes, location as place, mostEvidence, pValueText, percent,
  plainLabel, predictions, readIds, shortAllele, summary, traits,
} from "./logic.js";

const box = document.getElementById("ids");
const status = document.getElementById("status");
const results = document.getElementById("results");
let current = new AbortController();

/** Build an element. Text is always added as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child != null));
  return node;
}
const link = (text, href) => el("a", { href }, text);
const say = (text) => {
  status.textContent = text;
  status.hidden = !text;
};

function table(heads, rows) {
  const cell = (tag, value, i) => el(tag, { className: heads[i].number ? "number" : "", ...(tag === "th" ? { scope: "col" } : {}) }, value ?? "");
  return el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...heads.map((head, i) => cell("th", head.name, i)))),
    el("tbody", {}, ...rows.map((row) => el("tr", {}, ...row.map((value, i) => cell("td", value, i))))),
  ));
}

/** Show the first rows, with a button for the rest. */
function longTable(heads, rows, first = 10) {
  if (rows.length <= first) return table(heads, rows);
  const holder = el("div", {}, table(heads, rows.slice(0, first)));
  const more = el("button", { type: "button", className: "second" }, `Show all ${rows.length.toLocaleString("en")}`);
  more.addEventListener("click", () => holder.replaceChildren(table(heads, rows)));
  holder.append(more);
  return holder;
}

const section = (title, note, ...body) => el("section", {}, el("h3", {}, title), note && el("p", { className: "quiet" }, note), ...body);

function gwasSections(variant, rows) {
  const total = variant.gwas.count;
  if (!total) return [];
  const { scored, genes } = likelyGenes(rows);
  const part = rows.length < total ? ` Based on ${rows.length.toLocaleString("en")} of ${total.toLocaleString("en")} signals.` : "";
  return [
    section("Linked traits",
      `GWAS signals where this variant is one of the possible causes, strongest first. The p-value belongs to the signal's lead variant, which may be a different one. "Chance" is the highest fine-mapping probability that this variant is the cause.${part}`,
      longTable(
        [{ name: "Trait" }, { name: "Signals", number: true }, { name: "Strongest p-value", number: true }, { name: "Chance", number: true }, { name: "Study" }],
        traits(rows).map((t) => [
          t.name, t.signals.toLocaleString("en"), t.p ? pValueText(t.p) : "not given", t.posterior == null ? "not given" : percent(t.posterior),
          t.study && link(t.study, `https://platform.opentargets.org/study/${encodeURIComponent(t.study)}`),
        ]),
      )),
    genes.length ? section("Which gene do the signals point to?",
      `The gene Open Targets ranks first for each of ${scored.toLocaleString("en")} scored signals. The score runs from 0 to 1, and under ${WEAK_SCORE} is weak. It is a prediction from a model, not proof, and many signals can come from the same people.`,
      longTable(
        [{ name: "Gene" }, { name: "Ranked first in", number: true }, { name: "Typical score", number: true }],
        genes.map((g) => [link(g.name, `https://platform.opentargets.org/target/${encodeURIComponent(g.id)}`), g.signals.toLocaleString("en"), g.score.toFixed(2)]),
        5,
      )) : null,
  ];
}

function details(id, variant, rows) {
  const where = place(variant.transcriptConsequences ?? []);
  const freq = frequencies(variant.alleleFrequencies);
  const records = clinical(variant.evidences?.rows);
  const verdicts = predictions(variant.variantEffect);
  const url = (text) => encodeURIComponent(text);
  return el("div", {},
    el("ul", { className: "summary" }, ...summary(variant, rows, variant.gwas.count).map((line) => el("li", {}, line))),
    where?.others.length ? el("p", { className: "quiet" }, `Also overlaps: ${where.others.slice(0, 8).join(", ")}${where.others.length > 8 ? " and others" : ""}.`) : null,
    ...gwasSections(variant, rows),
    records.length ? section("Clinical records",
      "From ClinVar, best-reviewed first. Records are sent in by laboratories and can disagree.",
      longTable([{ name: "Condition" }, { name: "Classification" }, { name: "Review" }, { name: "Record" }],
        records.map((r) => [r.disease, r.meaning, r.review, r.record && link(r.record, `https://www.ncbi.nlm.nih.gov/clinvar/${url(r.record)}/`)]))) : null,
    freq.length ? section("How common is it?", `Share of chromosomes carrying the ${shortAllele(variant.alternateAllele)} allele, by genetic ancestry group (gnomAD).`,
      el("div", { className: "bars" }, ...freq.flatMap((f) => [
        el("span", {}, f.name), el("progress", { max: 1, value: f.value, "aria-label": `${f.name}: ${percent(f.value)}` }), el("span", { className: "number" }, percent(f.value)),
      ]))) : null,
    verdicts.length ? section("Predicted effect on the protein", "Computer predictions. They can disagree with each other and with clinical evidence.",
      table([{ name: "Method" }, { name: "Verdict" }, { name: "Score", number: true }], verdicts.map((v) => [v.method, v.verdict, v.score == null ? "" : v.score.toFixed(2)]))) : null,
    section("Look further", null, el("p", {},
      link("Open Targets", `https://platform.opentargets.org/variant/${url(variant.id)}`), " · ",
      link("dbSNP", `https://www.ncbi.nlm.nih.gov/snp/${url(id)}`), " · ",
      link("GWAS Catalog", `https://www.ebi.ac.uk/gwas/variants/${url(id)}`), " · ",
      link("ClinVar", `https://www.ncbi.nlm.nih.gov/clinvar/?term=${url(id)}`), " · ",
      variant.id.length < 60 ? link("gnomAD", `https://gnomad.broadinstitute.org/variant/${url(variant.id.replaceAll("_", "-"))}?dataset=gnomad_r4`) : null)),
  );
}

const catalogLink = (id) => link("GWAS Catalog", `https://www.ebi.ac.uk/gwas/variants/${encodeURIComponent(id)}`);

function catalogOnly(id, known) {
  const count = known.total.toLocaleString("en");
  return [
    el("h2", {}, id),
    el("p", { className: "quiet" }, [known.location && `Position ${known.location}`, known.alleles && `alleles ${known.alleles}`].filter(Boolean).join(", ")),
    el("ul", { className: "summary" },
      el("li", {}, `Type of change: ${plainLabel(known.effect) || "not given"}.`),
      known.genes.length ? el("li", {}, `Nearest or overlapping ${known.genes.length === 1 ? "gene" : "genes"}: ${known.genes.slice(0, 6).join(", ")}.`) : null,
      el("li", {}, `GWAS Catalog lists ${count} published ${known.total === 1 ? "association" : "associations"}.`)),
    el("p", { className: "message" }, "Open Targets does not hold this variant, so likely genes, ancestry frequencies and clinical records are not shown here. That does not mean there are none."),
    section("Published associations", known.total > known.rows.length ? `The strongest ${known.rows.length} of ${count}.` : "Strongest first.",
      longTable([{ name: "Trait" }, { name: "Effect allele" }, { name: "p-value", number: true }, { name: "Study" }],
        known.rows.map((a) => [
          a.efo_traits?.map((t) => t.efo_trait).join(", ") || a.reported_trait?.join(", ") || "not given",
          a.snp_allele?.find((s) => s.rs_id === id)?.effect_allele || "not given",
          a.pvalue_mantissa == null ? "not given" : pValueText({ mantissa: a.pvalue_mantissa, exponent: a.pvalue_exponent }),
          a.accession_id && link(a.accession_id, `https://www.ebi.ac.uk/gwas/studies/${encodeURIComponent(a.accession_id)}`),
        ]))),
    section("Look further", null, el("p", {}, catalogLink(id), " · ", link("dbSNP", `https://www.ncbi.nlm.nih.gov/snp/${encodeURIComponent(id)}`))),
  ];
}

async function showOne(id, signal, renamedFrom = "") {
  say(`Looking up ${id}…`);
  const variants = (await findVariants([id], signal)).get(id);
  if (!variants.length) {
    say(`${id} is not in Open Targets. Asking GWAS Catalog…`);
    const published = await askGwasCatalog(id, 20, signal);
    signal.throwIfAborted();
    if (published) {
      say("");
      results.replaceChildren(...catalogOnly(id, published));
      return;
    }
    say(`${id} is not in GWAS Catalog either. Asking Ensembl, which can take up to half a minute…`);
    const known = await askEnsembl(id, signal);
    signal.throwIfAborted();
    if (known?.name && known.name.toLowerCase() !== id && !renamedFrom && readIds(known.name).ids.length) return showOne(known.name.toLowerCase(), signal, id);
    say("");
    results.replaceChildren(el("h2", {}, id), known
      ? el("p", {}, `This variant exists${known.location ? ` at ${known.location} (alleles ${known.alleles})` : ""}. Type of change: ${plainLabel(known.effect)}. Open Targets and GWAS Catalog do not hold it, so there is nothing more to show.`)
      : el("p", {}, "Open Targets, GWAS Catalog and Ensembl do not know this ID. Check it for typing mistakes."));
    return;
  }

  const holder = el("div");
  const note = el("div");
  const buttons = new Map();
  const choose = async (variant) => {
    for (const [other, button] of buttons) button.setAttribute("aria-pressed", String(other === variant.id));
    holder.replaceChildren(el("p", { className: "quiet" }, "Loading GWAS signals…"));
    let rows = [];
    let failed = false;
    if (variant.gwas.count) {
      try {
        rows = await gwasSignals(variant.id, variant.gwas.count, signal);
      } catch {
        signal.throwIfAborted();
        failed = true;
      }
    }
    if (buttons.size && buttons.get(variant.id).getAttribute("aria-pressed") !== "true") return; // Another allele was chosen meanwhile.
    // Without its signals the variant would wrongly look unlinked, so say what is missing.
    if (failed) variant = { ...variant, gwas: { count: 0 } };
    const view = details(id, variant, rows);
    if (failed) {
      [...view.querySelectorAll(".summary li")].find((li) => li.textContent.startsWith("No GWAS signal"))?.remove();
      view.prepend(el("p", { className: "message" }, "The GWAS signals could not be loaded, so traits and likely genes are missing. Search again to retry."));
    }
    holder.replaceChildren(view);
  };
  const start = mostEvidence(variants);
  if (variants.length > 1) {
    for (const v of variants) {
      const button = el("button", { type: "button" }, `${shortAllele(v.referenceAllele)} → ${shortAllele(v.alternateAllele)}`);
      button.addEventListener("click", () => choose(v).catch(showError));
      buttons.set(v.id, button);
    }
    note.append(el("p", { className: "quiet" }, "This ID covers several changes. The one with the most evidence is shown first."), el("div", { className: "buttons", role: "group", "aria-label": "Choose a change" }, ...buttons.values()));
  }
  say("");
  results.replaceChildren(
    el("h2", {}, id),
    renamedFrom ? el("p", {}, `${renamedFrom} was merged into ${id}.`) : "",
    el("p", { className: "quiet" }, `Chromosome ${start.chromosome}, position ${start.position.toLocaleString("en")}${variants.length > 1 ? "" : `, ${shortAllele(start.referenceAllele)} → ${shortAllele(start.alternateAllele)}`}`),
    note, holder,
  );
  await choose(start);
}

const HEADS = ["rsID", "Change", "Gene", "Effect", "Highest frequency", "Most common in", "GWAS signals", "ClinVar", "Source"];

function listRow(id, variant) {
  const where = place(variant.transcriptConsequences ?? []);
  const top = frequencies(variant.alleleFrequencies)[0];
  const meanings = [...new Set(clinical(variant.evidences?.rows).map((r) => r.meaning))];
  return [
    id, `${variant.referenceAllele} → ${variant.alternateAllele}`, where?.gene ?? "",
    where ? (where.inside ? where.effect : `outside genes, ${distanceText(where.distance)} away`) : "",
    top ? percent(top.value) : "not given", top?.name ?? "", variant.gwas.count, meanings.join("; "), "Open Targets",
  ];
}

async function showList(ids, signal) {
  const progress = (done) => say(`Looked up ${done} of ${ids.length}…`);
  progress(0);
  const found = await findVariants(ids, signal, progress);
  signal.throwIfAborted();
  const others = ids.filter((id) => !found.get(id).length);
  if (others.length) say(`Asking GWAS Catalog about ${others.length} more…`);
  const catalog = await askGwasCatalogMany(others, signal);
  signal.throwIfAborted();
  const rows = ids.flatMap((id) => {
    const known = catalog.found.get(id);
    if (known) return [[id, known.alleles ?? "", known.genes.join("; "), plainLabel(known.effect), "not given", "", known.total, "not checked", "GWAS Catalog"]];
    return found.get(id).map((variant) => listRow(id, variant));
  });
  const failed = new Set(catalog.failed);
  const missing = others.filter((id) => !catalog.found.has(id) && !failed.has(id));
  const names = (title, list, end) => (list.length ? el("p", { className: "message" }, title, ...list.flatMap((id, i) => [i ? ", " : "", link(id, `#${id}`)]), end) : "");
  const save = el("button", { type: "button", className: "second" }, "Download CSV");
  save.addEventListener("click", () => {
    const blanks = missing.map((id) => [id, "not found"]).concat([...failed].map((id) => [id, "could not be checked"]));
    const url = URL.createObjectURL(new Blob(["\ufeff", csv([HEADS, ...rows, ...blanks])], { type: "text/csv" }));
    el("a", { href: url, download: "snp-search.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  say("");
  results.replaceChildren(
    el("h2", {}, `${ids.length} variants`),
    el("p", { className: "quiet" }, "One line per change, because some IDs cover several. Choose an ID for traits and likely genes. The gene is the one the variant sits in or nearest to, which is not always the gene it affects. Rows from GWAS Catalog count published associations, which are not the same as Open Targets signals."),
    names("Not found: ", missing, ". The ID may be old, mistyped or never linked to a trait. Choose one to check it in Ensembl."),
    names("Could not be checked: ", [...failed], ". Search again to retry."),
    rows.length ? table(HEADS.map((name) => ({ name, number: name === "GWAS signals" || name === "Highest frequency" })),
      rows.map(([id, change, ...rest]) => [link(id, `#${id}`), change.split(" → ").map(shortAllele).join(" → "), ...rest.map((v) => (typeof v === "number" ? v.toLocaleString("en") : v))])) : "",
    rows.length ? save : "",
  );
}

function showError(error) {
  if (error.name === "AbortError") return;
  const slow = error.name === "TimeoutError" || error instanceof TypeError;
  say(slow ? "The database did not answer. Check your connection and search again in a minute." : `${error.message} Please search again in a minute.`);
}

async function search() {
  current.abort();
  current = new AbortController();
  const { signal } = current;
  let text = location.hash.slice(1);
  try {
    text = decodeURIComponent(text);
  } catch { /* Keep the text as it is. */ }
  results.replaceChildren();
  document.title = "SNP Search";
  box.value = text.replaceAll(",", " ");
  if (!text.trim()) return say("");
  const { ids, bad } = readIds(text);
  if (!ids.length) return say(`"${bad[0].slice(0, 40)}" is not an rsID. An rsID looks like rs7903146.`);
  if (ids.length > MAX_IDS) return say(`That is ${ids.length} IDs. Please search for ${MAX_IDS} or fewer at a time.`);
  document.title = `${ids.length === 1 ? ids[0] : `${ids.length} variants`} · SNP Search`;
  try {
    await (ids.length === 1 ? showOne(ids[0], signal) : showList(ids, signal));
    if (bad.length) say(`Skipped ${bad.length} ${bad.length === 1 ? "word that is" : "words that are"} not an rsID: ${bad.slice(0, 5).join(", ").slice(0, 120)}`);
    results.focus({ preventScroll: true });
  } catch (error) {
    if (!signal.aborted) showError(error);
  }
}

document.getElementById("form").addEventListener("submit", (event) => {
  event.preventDefault();
  const { ids, bad } = readIds(box.value);
  const next = `#${[...ids, ...bad].map(encodeURIComponent).join(",")}`;
  if (next === location.hash || (next === "#" && !location.hash)) search();
  else location.hash = next;
});
box.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    document.getElementById("form").requestSubmit();
  }
});
window.addEventListener("hashchange", search);
search();
dataVersion().then((version) => (document.getElementById("version").textContent = `(release ${version})`), () => {});

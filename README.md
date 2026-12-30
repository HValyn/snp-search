# SNP Search

[![Test and publish](https://github.com/HValyn/snp-search/actions/workflows/pages.yml/badge.svg)](https://github.com/HValyn/snp-search/actions/workflows/pages.yml)

Type an rsID and see what public databases know about that human genetic variant, on one page. Free, with no sign-up and nothing to install.

**[Open SNP Search](https://hvalyn.github.io/snp-search/)** or go straight to an example: [rs7903146](https://hvalyn.github.io/snp-search/#rs7903146), [rs429358](https://hvalyn.github.io/snp-search/#rs429358), [rs4988235](https://hvalyn.github.io/snp-search/#rs4988235).

![Results for rs4988235: it lies in MCM6, but most GWAS signals point to LCT](docs/screenshot.png)

> **For research and learning only.** Not medical advice, and not for diagnosis or treatment decisions.

## What it answers

- **Where is it, and what does it change?** Gene, type of change and protein effect.
- **What is it linked to?** GWAS traits, the strongest p-value for each, and the chance that this variant is the cause.
- **Which gene does it probably affect?** Often not the one it sits in. rs4988235 lies in *MCM6*, but most signals point to *LCT*, the lactase gene.
- **How common is it?** Frequency in each gnomAD ancestry group.
- **What do clinical labs say?** ClinVar records, best-reviewed first.

Paste up to 50 rsIDs to get one table, which you can download as CSV. Every search has its own link, so you can share a result.

Need thousands of variants, or data that must stay on your computer? See [SNP Explorer](https://github.com/HValyn/snp-explorer).

## Where the answers come from

| Source | Used for |
|---|---|
| [Open Targets Platform](https://platform.opentargets.org) | Main source. It combines GWAS Catalog, FinnGen, ClinVar, gnomAD and others, with fine-mapping and gene scores |
| [GWAS Catalog](https://www.ebi.ac.uk/gwas/) | Published associations for variants that Open Targets does not hold |
| [Ensembl](https://www.ensembl.org) | Checks IDs the other two do not know, and follows IDs that were merged into new ones |

Your browser asks these databases directly. There is no server in between, and this site stores nothing.

## How to read the results

- **The p-value belongs to the signal**, so it may come from a neighbouring variant. The "Chance" column is about this variant.
- **Gene scores are predictions.** Open Targets' locus-to-gene model scores each gene from 0 to 1. The page warns when the typical score is under 0.5. Even a high score is not proof.
- **Signals are not independent.** Many come from the same large cohorts, so 800 signals are not 800 separate confirmations.
- **Missing is not the same as harmless.** The databases do not cover everything, and most GWAS participants have European ancestry.
- Very well-studied variants are cut off at 3,000 signals. The page says so when that happens.

## Checks

On 30 December 2026, 50 variants drawn from random pages of GWAS Catalog were looked up. Open Targets held 36, and GWAS Catalog supplied the other 14. For a subset, the results were compared with Ensembl:

| Compared with Ensembl | Agreement |
|---|---|
| Position | 25 of 25 changes |
| European frequency, within 1 percentage point | 22 of 23 (the other differed by 1.1 points) |
| Gene the variant sits in (separate sample) | 27 of 27 |

This checks that the page reports the databases correctly. It does not check the databases themselves.

## Run it yourself

It is plain HTML, CSS and JavaScript, with no build step.

```bash
npm start      # needs Python 3, opens on http://localhost:8000
npm test       # needs Node.js 22
```

- [`site/api.js`](site/api.js) asks the databases.
- [`site/logic.js`](site/logic.js) turns answers into results, and has no network code.
- [`site/app.js`](site/app.js) draws the page.

## Credit and licence

The code is under the [MIT licence](LICENSE). The data belongs to its sources and follows their terms, so please cite them, not this page, in research. This project is not affiliated with any of them.

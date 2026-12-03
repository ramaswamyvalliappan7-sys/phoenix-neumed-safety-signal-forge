# Screening method

This document explains how PNSSF compares pairs of stored cases and how it turns the comparison into a score. Every rule is fixed and documented here, and it is not a machine-learning model.

What the method is not:

- A similarity score is a deterministic demonstration heuristic built from unvalidated weights, credits and penalties. It is not a probability that two records describe the same case or patient.
- It uses no external medical coding dictionary, no alternative-name lists, and no mapping between brand names and ingredient names. Two names that mean the same thing can receive No_Match.
- It makes no conclusion about cause, seriousness, reportability, or any medical matter. It is not aggregate safety signal detection.
- A pair listed for review is a pair to look at. It is not a duplicate classification.

Source code: `src/core/screening/` (comparison, scoring, pairs, ranking, explanation), `src/core/text/` (normalization and string matching), and `src/config/screening-config.json` (the defaults below). Worked examples are in `public/samples/README.md` and `tests/unit/screening/worked-examples.test.ts`.

## 1. Which pairs are compared

- **Import:** after an Import_Batch is stored, the screener compares every pair of records within that batch, and every pair of one new record with one earlier record.
- **Full run:** a full Screening_Run compares every pair of distinct stored records.
- **Record limit:** a run is refused when the number of stored records exceeds the configured limit of 500. The limit is checked before a run starts.
- **No pre-filtering:** every pair in scope is compared. No pair is skipped because of a shared or different Case_Reference, a different patient, or a different product.

Screening runs in a browser worker so that the page stays responsive. Its results are stored as Screening_Runs with the configuration version used.

## 2. Normalization

Text is compared after a documented normalization, which is kept apart from the source value. The steps run in this order, repeated until the output no longer changes, with at most four passes:

1. Unicode NFKC normalization.
2. Lower-case conversion (locale-independent).
3. Each Unicode punctuation or symbol character becomes one space.
4. Each run of white-space characters becomes one space.
5. Leading and trailing spaces are removed.

Source_Data is not changed. Intake normalizations, such as an ISO date or a decimal number, are stored separately.

## 3. Missing, unknown and unusable values

Each field is first classified. These states take precedence over any comparison:

| State          | Meaning                                                                                                               | Signal outcome |
| -------------- | --------------------------------------------------------------------------------------------------------------------- | -------------- |
| Redacted       | The value is the Redacted_Placeholder.                                                                                | Not_Comparable |
| Blank          | No content.                                                                                                           | Missing        |
| Stated unknown | An Explicit_Unknown_Value, such as "unknown".                                                                         | Unknown_Stated |
| Not comparable | A date or age that cannot be read, an age unit outside the four documented units, or text with no comparable content. | Not_Comparable |

Missing or unknown information neither proves nor disproves that two records are duplicates. It adds nothing to the score and is listed as information that could not be compared.

## 4. The nine signals and their matching rules

Each signal gives one Signal_Outcome: Exact_Match, Approximate_Match, Conflict, No_Match, Missing, Unknown_Stated, or Not_Comparable. The credit is 1 for an exact match, a fraction for an approximate match, and 0 otherwise.

| Signal           | Rule                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Case reference   | Exact comparison of the normalized Case_Reference. An exact match contributes its full weight. A shared reference lists the pair for review even when both scores are below 40.                                                                                                                                                            |
| Age group        | Patient age and unit are converted to years (months ÷ 12, weeks ÷ 52.1775, days ÷ 365.25) and placed in one of six age groups (0 to under 2, 2 to under 12, 12 to under 18, 18 to under 45, 45 to under 65, 65 and over). Same group: exact match. Adjacent groups: approximate match with credit 0.5. Two or more groups apart: Conflict. |
| Sex              | Same stated value: exact match. Different stated values: Conflict.                                                                                                                                                                                                                                                                         |
| Suspect products | Each product name is normalized. Identical names match exactly. Names with Levenshtein similarity of 0.85 or more are approximate matches. Other names are No_Match. Items are paired one to one, and the credit is the list credit defined in the design.                                                                                 |
| Event terms      | Same rule as suspect products, with the same threshold of 0.85.                                                                                                                                                                                                                                                                            |
| Onset date       | The earliest readable onset date of each record. Dates within 3 days of each other are approximate matches with credit 0.6. Dates more than 180 days apart are a Conflict. Dates in between are No_Match. Partial dates are compared over every day of their stated period.                                                                |
| Other dates      | Receipt date and the other stated dates, such as suspect product start dates. Within 3 days: approximate match with credit 0.6. No Conflict outcome is defined for these dates.                                                                                                                                                            |
| Reporter context | Reporter qualification and reporter country. Exact comparison of each stated sub-value.                                                                                                                                                                                                                                                    |
| Narrative        | Identical normalized text: exact match. Otherwise, word-set overlap (Jaccard) at or above 0.5: approximate match with credit 0.6. Otherwise No_Match.                                                                                                                                                                                      |

Levenshtein similarity is 1 minus the edit distance divided by the longer length, counted in Unicode code points. Jaccard overlap is shared words divided by all words.

## 5. Scoring

Each signal contributes "field contribution" in tenths of a point, using its weight (W) and credit (c):

| Outcome                                           | Contribution                   |
| ------------------------------------------------- | ------------------------------ |
| Exact match                                       | W                              |
| Approximate match                                 | W × c                          |
| Conflict                                          | minus the conflict penalty (P) |
| No_Match, Missing, Unknown_Stated, Not_Comparable | 0                              |

- **Pre-penalty score:** the sum of the positive contributions, limited to 0 to 100.
- **Similarity score:** the sum of all contributions, including negative ones, limited to 0 to 100. This is the score shown as the similarity.
- **Evidence coverage:** the sum of weights for signals with an outcome of exact, approximate, conflict or No_Match. It is compared with the minimum evidence coverage of 50. Below 50, the pair is flagged as limited information.

Scores are rounded to one decimal place. A score of 100, or an evidence coverage of 100, does not show that the underlying information is identical or complete.

### Similarity bands

| Band                | Lower limit of the similarity score |
| ------------------- | ----------------------------------- |
| Lower similarity    | 0                                   |
| Moderate similarity | 40                                  |
| Higher similarity   | 65                                  |

The band uses the similarity score after penalties. A critical conflict lowers the band to the cap set for that rule. The sex conflict and the age-group conflict each cap the band at Moderate similarity. A cap only limits the band. It never changes whether a pair is listed.

### Which pairs are listed

A pair is listed for review when its pre-penalty score is 40 or more, or its similarity score is 40 or more, or its case references match. A pair whose pre-penalty score is 40 or more, but whose similarity score falls below 40 because of conflicts, is still listed. The list shows it as conflict retention, with the score and the penalties that applied. Conflicts never remove a pair from the list.

## 6. Demonstration defaults

These values are the contents of `src/config/screening-config.json`, labelled "Demonstration defaults 1 (unvalidated)". They are invented demonstration settings for scientific-lead review. They have no validation record, they are not calibrated against any reference dataset, and they are not a regulatory or clinical standard.

| Signal           | Weight |    Approximate credit | Approximate threshold or tolerance | Conflict penalty |
| ---------------- | -----: | --------------------: | ---------------------------------- | ---------------: |
| Case reference   |     10 |                  none | none                               |             none |
| Age group        |     10 | 0.5 (adjacent groups) | none                               |               10 |
| Sex              |     10 |                  none | none                               |               15 |
| Suspect products |     20 |                   0.6 | Similarity 0.85                    |             none |
| Event terms      |     20 |                   0.6 | Similarity 0.85                    |             none |
| Onset date       |     12 |                   0.6 | ±3 days; conflict above 180 days   |                5 |
| Other dates      |      6 |                   0.6 | ±3 days                            |             none |
| Reporter context |      6 |                  none | none                               |             none |
| Narrative        |      6 |                   0.6 | Word overlap 0.5                   |             none |

Other settings: reporting threshold 40, minimum evidence coverage 50, record limit 500, age groups as listed in section 4, and critical conflict caps for sex and age group at Moderate similarity.

## 7. Explanations

For each pair, the Comparison View shows every signal with its outcome, its contribution in points, the supporting evidence, the conflicting evidence, and the items that could not be compared. Explanations are generated by fixed rules and are labelled "Rule output". They contain no AI-generated text.

## 8. Limits

- The weights, credits, penalties and thresholds were chosen for demonstration and are awaiting scientific-lead review.
- Lexical similarity measures the text, not its meaning.
- Partial onset-date information can hide an earlier onset date that is redacted, unknown or unusable. Those dates stay visible in the source fields.
- The method has not been checked against real case data. Do not use it on real data.

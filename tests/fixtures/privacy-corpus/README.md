# Synthetic privacy test corpus

Every item in this folder is invented. No item describes, names, or contacts a
real person, reporter, organisation, or product-use record. Email-like strings,
telephone-like numbers, identifiers, addresses, and names are obviously fake
(for example `example.invalid`, `000-00-0000`, and "Mrs Example").

The corpus tests the demonstration privacy screener in `src/core/privacy/`
(design section 2.1). It has two purposes:

- to stop legitimate fictional clinical text from being redacted or rejected
  without notice (false positives);
- to show which identifier-like text the patterns miss (false negatives).

## Files

Each JSON file is one group. All ten groups below are mandatory: a missing
group file, an unexpected extra file, or a group with no items is reported as
an integrity problem and fails both `npm test` and `npm run test:privacy-corpus`.
Every item has an `id`, the `field` it is placed
in, the `text`, the expected screener outcome (`no-match`, `weak`, or
`strong`), the exact expected pattern categories, and a `reason`.

| File                              | Purpose              | Expected outcome                                |
| --------------------------------- | -------------------- | ----------------------------------------------- |
| `benign-case-references.json`     | False-positive check | No match                                        |
| `benign-product-names.json`       | False-positive check | No match                                        |
| `benign-event-terms.json`         | False-positive check | No match                                        |
| `benign-narratives.json`          | False-positive check | No match                                        |
| `benign-reviewer-identities.json` | False-positive check | No match                                        |
| `benign-dates-and-doses.json`     | False-positive check | No match                                        |
| `known-false-positives.json`      | Known false positive | Weak or strong, although the text is legitimate |
| `planted-strong-patterns.json`    | True positive        | Strong: the case is rejected                    |
| `planted-weak-patterns.json`      | True positive        | Weak: the value is replaced with `[REDACTED]`   |
| `known-false-negatives.json`      | Known false negative | No match, although the text is identifier-like  |

Known false positives and known false negatives are asserted exactly as they
behave today, so that any change in behaviour is noticed. They are documented
limitations of a heuristic screener, not evidence of real-world performance.
The tests make them visible; they do not approve them.

## Running

- `npm test` runs `tests/unit/privacy/corpus.test.ts`, which checks the
  integrity of these files and asserts the expected result of every item,
  including the expected misses.
- `npm run test:privacy-corpus` prints, for each group, the number of items,
  the expected outcomes, the number of items with the expected result, and the
  number of unexpected results. It exits with code 1 if any result is
  unexpected or a file fails the integrity checks. It prints item identifiers
  and categories only, never item text. It runs the TypeScript screener
  directly with Node's built-in type stripping (Node 22.18 or later).

## What the numbers mean

All measurements apply only to this invented test corpus. They are not a
detection rate. They say nothing about how the screener performs on real text,
and they do not show that screening works in real-world use. The screener is
not clinically validated. Pattern-based screening does not guarantee privacy or
anonymity, and it can never guarantee that personal information is removed.
Only synthetic data may be imported.

# Privacy screening

The Privacy_Screener is a pattern-based heuristic. It checks text for patterns that suggest personal information before the text is stored. It is a demonstration safeguard for synthetic data. It does not guarantee privacy, and it does not establish that data has no identifiers left in it. Only synthetic data may be imported.

Source code: `src/core/privacy/` (patterns in `patterns.ts`, the screening function in `screen.ts`). Behaviour is checked by `tests/unit/privacy/` and the invented corpus in `tests/fixtures/privacy-corpus/`.

## Categories

| Category              | Strength | What the pattern looks for                                                                                                                                                                        |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email-like`          | Strong   | Text shaped like `name@domain.tld`.                                                                                                                                                               |
| `telephone-like`      | Strong   | Nine digits, allowing spaces, dots, brackets, and dashes between them.                                                                                                                            |
| `national-id-like`    | Strong   | Two fixed digit shapes: 3-2-4 digits joined by the same separator (for example `000-00-0000`), and 6-4 digits joined by a hyphen (for example `000000-0000`).                                     |
| `street-address-like` | Strong   | A number followed by up to four words and a street-type word, such as "Street" or "Road".                                                                                                         |
| `labelled-identifier` | Strong   | A label from a fixed list (DOB, date of birth, MRN, SSN, medical record number, NHS number, passport number, with optional number, no. or nr. wording) followed by a value that contains a digit. |
| `personal-name-like`  | Weak     | Two capitalised words separated only by spaces, when the pair does not start a sentence. Also a capitalised word after an honorific (Mr, Mrs, Ms, Dr, or Prof).                                   |

Reporting order is fixed: the five strong categories first, then the weak one.

## What happens to flagged text

- **Strong match:** the case is rejected and nothing from it is stored (corpus README). The same screener checks human comments and decision rationales before they are saved, so a strong match there is refused as well.
- **Weak match:** the flagged value is replaced with the Redacted_Placeholder `[REDACTED]`. The rest of the case is kept.
- **No match:** the value is stored as entered.

These behaviours are taken from the corpus README and the known-result tests. They are not a claim that the screener catches all personal data.

## Measurements on the invented test corpus

These numbers come from `npm run test:privacy-corpus` on the invented corpus. They describe this corpus only. They are not a detection rate, they say nothing about real text, and they do not show that screening works in real use.

| Group                      | Purpose              |  Items | No match |   Weak | Strong | As expected |
| -------------------------- | -------------------- | -----: | -------: | -----: | -----: | ----------: |
| benign-case-references     | false-positive check |      4 |        4 |      0 |      0 |           4 |
| benign-dates-and-doses     | false-positive check |      4 |        4 |      0 |      0 |           4 |
| benign-event-terms         | false-positive check |      4 |        4 |      0 |      0 |           4 |
| benign-narratives          | false-positive check |      3 |        3 |      0 |      0 |           3 |
| benign-product-names       | false-positive check |      4 |        4 |      0 |      0 |           4 |
| benign-reviewer-identities | false-positive check |      3 |        3 |      0 |      0 |           3 |
| known-false-negatives      | known false negative |     12 |       12 |      0 |      0 |          12 |
| known-false-positives      | known false positive |      6 |        0 |      2 |      4 |           6 |
| planted-strong-patterns    | true positive        |     14 |        0 |      0 |     14 |          14 |
| planted-weak-patterns      | true positive        |     11 |        0 |     11 |      0 |          11 |
| **Total**                  |                      | **65** |   **34** | **13** | **18** |      **65** |

The script reported no unexpected results and no corpus integrity problems. Known false positives and false negatives are asserted at their current behaviour, so any change is noticed. The tests make them visible. They do not approve them.

## Known false positives (legitimate text that is flagged)

| ID         | Field          | Behaviour                                                                                                           |
| ---------- | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| PC-KFP-001 | narrative      | Two capitalised words in the middle of a sentence. The value is redacted.                                           |
| PC-KFP-002 | narrative      | A capitalised pair that does not start a sentence. The value is redacted.                                           |
| PC-KFP-003 | narrative      | Nine digits separated only by spaces. The case is rejected.                                                         |
| PC-KFP-004 | narrative      | A number, up to four words and a street-type word. "Main Street" is also a capitalised pair. The case is rejected.  |
| PC-KFP-005 | narrative      | A lot number with ten unbroken digits. The case is rejected.                                                        |
| PC-KFP-006 | case_reference | A Case_Reference with twelve unbroken digits. The case is rejected. Case references are kept short for this reason. |

## Known false negatives (identifier-like text that is not flagged)

| ID         | Field                  | Why it is missed                                                                          |
| ---------- | ---------------------- | ----------------------------------------------------------------------------------------- |
| PC-KFN-001 | narrative              | An email address spelled out in words, with no "@".                                       |
| PC-KFN-002 | reporter_qualification | A number spelled out in words, with no digits.                                            |
| PC-KFN-003 | narrative              | A name at the start of the value. The capitalised-pair rule needs a word before the pair. |
| PC-KFN-004 | narrative              | A name at the start of a sentence.                                                        |
| PC-KFN-005 | reviewer_comment       | Eight digits, below the nine-digit telephone-like threshold.                              |
| PC-KFN-006 | decision_rationale     | An email address written with "(at)" instead of "@".                                      |
| PC-KFN-007 | narrative              | A comma after the house number breaks the street-address pattern.                         |
| PC-KFN-008 | narrative              | A name in lower case is not a capitalised word.                                           |
| PC-KFN-009 | narrative              | A single given name without an honorific.                                                 |
| PC-KFN-010 | narrative              | A birth date without a recognised label.                                                  |
| PC-KFN-011 | case_file_name         | A lower-case name joined by hyphens.                                                      |
| PC-KFN-012 | reviewer_identity      | A capitalised pair at the start of the value.                                             |

## What the screener does not do

- It does not read meaning. A name written without capitals, or spelled out in words, passes.
- It works on text only. It does not read images or files other than the text it is given.
- It does not compare values with any list of real people, places or products.
- It does not explain itself beyond the field, category and strength of each match. The matched text is never shown in a message or log.

## Handling

- Do not enter real patient, reporter, or reviewer information. The screener is a last check for mistakes, not a substitute for using synthetic data.
- Treat every stored value as synthetic demonstration data, including values that were not flagged.
- Report a missed identifier to the project owner so that it can be added to the corpus as a known false negative with its reason.

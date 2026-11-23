# Requirements Document

## Introduction

Phoenix Neumed Safety Signal Forge is a demonstration application for pharmacovigilance workflows. This feature, Synthetic Safety Case Intake, lets a user import synthetic adverse event case files, screen them for suspicious personal information before anything is stored, check them against deterministic validation rules, and browse them in a case list and case detail view.

Every case in this prototype is invented. The application is a demonstration only. It is not clinically validated, not regulatory-approved, not suitable for unsupervised medical decisions, and does not perform aggregate safety signal detection.

The feature keeps four kinds of information visibly separate: Source Data (what the imported file contained, after screening), Rule Output (results of deterministic checks), AI Suggestion (not available in this version), and Human Decision (not available in this version). Reviewer comments are a separate, labelled human-written item and are not a final medical assessment.

Heuristic privacy screening cannot guarantee privacy or anonymity. Only synthetic data may be imported, and this document makes no claim that screening makes real data safe to use.

This document does not cite or invent regulatory requirements. Severity levels, profiles, controlled-value lists, and similar settings are demonstration defaults that the scientific lead must review (see "Out of Scope and Assumptions").

## Glossary

- **Intake_System**: The Phoenix Neumed Safety Signal Forge application feature described in this document, including its import, screening, validation, display, and export functions.
- **Importer**: The part of the Intake_System that reads an uploaded case file and produces cases and an Import_Report.
- **Privacy_Screener**: The part of the Intake_System that applies pattern-based, heuristic checks for suspicious personal information to imported values before persistent storage.
- **Validator**: The part of the Intake_System that applies deterministic validation rules to stored cases.
- **Exporter**: The part of the Intake_System that produces downloadable files.
- **Synthetic_Case**: An invented adverse event record that describes no real person, reporter, product use, or event.
- **Case_File**: A CSV file submitted by the user for import.
- **Case_Reference**: The identifier that a Synthetic_Case carries in its Case_File, shown to users to point to a case or row.
- **Record_ID**: A unique internal identifier that the Intake_System assigns to each stored Synthetic_Case at import. A Record_ID is independent of the Case_Reference, is never reused, and never changes.
- **Structural_Rejection**: Rejection of an entire Case_File because the file as a whole cannot be processed. Examples are an unreadable file, a file that is not CSV, missing or unrecognised required header columns, a file over the stated limits, or an encoding failure. No cases from a structurally rejected file are stored.
- **Finding**: A result recorded against a case, a row, or a field. A Finding has a severity of Error, Warning, or Information.
- **Error**: A Finding severity indicating that a case or field does not satisfy a rule that the active demonstration configuration treats as blocking for review readiness. An Error does not mean the data is clinically wrong.
- **Warning**: A Finding severity indicating that a case or field differs from what a rule expects and deserves attention from a reviewer.
- **Information**: A Finding severity indicating a neutral observation, such as a partial date or an optional field left blank.
- **Rule_Output**: Any Finding or other result produced by a deterministic rule, labelled "Rule output" wherever shown.
- **Source_Data**: The values of a case as they appeared in the Case_File, after passing Privacy_Screener checks. Redacted placeholders are Source_Data in redacted form.
- **Normalized_Value**: A value derived from a Source_Data value by a documented normalization (for example, converting a date to a standard format). A Normalized_Value is stored apart from its Source_Data value.
- **AI_Suggestion**: A machine-generated suggestion. This version provides none.
- **Human_Decision**: A final human medical review decision. This version provides none.
- **Reviewer_Comment**: A free-text note written by a person using a synthetic reviewer name and role label. A Reviewer_Comment is not a final medical assessment.
- **Import_Report**: The summary produced for each import attempt, listing counts, Structural_Rejection reasons, per-row and per-case Findings, the reference date, and the active severity configuration.
- **Strong_Identifier_Pattern**: A text pattern that strongly suggests personal information, such as a pattern shaped like an email address, a telephone number, a national identification number, or a street address. The pattern categories are listed in the Assumptions.
- **Weak_Indicator**: A text pattern that only weakly suggests personal information, such as a capitalised word pair in free text that may be a personal name.
- **Redacted_Placeholder**: A fixed replacement text, such as "[REDACTED]", stored and shown in place of a value that the Privacy_Screener flagged.
- **Minimum_Information_Profile**: A configurable demonstration list of fictional patient attributes and fictional reporter attributes that the Validator checks for completeness. It is a demonstration completeness check only. It does not establish regulatory case validity, reportability, or acceptability.
- **Reference_Date**: The date against which the Validator evaluates date rules. The user states it for each validation run, and the Import_Report records it.
- **Severity_Configuration**: The demonstration settings that assign Error, Warning, or Information to each configurable rule, including date-sequence rules.
- **Explicit_Unknown_Value**: A value that states that information is not known or not reported, such as "unknown" or "not reported". It differs from a blank value.
- **Validation_Report_Export**: A sanitized CSV file of Rule_Output Findings produced by the Exporter.
- **Sample_Dataset**: The set of invented Case_Files shipped with the repository.

## Requirements

### Requirement 1: Importing case files

**User Story:** As a reviewing physician, I want to import a CSV file of synthetic cases and see a clear report of what happened, so that I know which cases were loaded and why anything was refused.

#### Acceptance Criteria

1. WHEN the user submits a Case_File, THE Importer SHALL read it as UTF-8 CSV text with a header row and the documented column set.
2. WHEN a Case_File is accepted for processing, THE Importer SHALL produce an Import_Report that lists the number of rows read, the number of cases stored, the number of cases rejected, and the number of Findings by severity.
3. IF a Case_File is unreadable, is not CSV, has a missing required header column, has an unrecognised required header column, exceeds the documented size or row limits, or fails UTF-8 decoding, THEN THE Importer SHALL apply Structural_Rejection, store no cases from that file, and state each rejection reason in the Import_Report.
4. IF a single row cannot be parsed, THEN THE Importer SHALL report that row, with its row number and a plain-language reason, in the Import_Report and SHALL continue to process the remaining rows.
5. THE Importer SHALL treat Structural_Rejection as distinct from case-level Findings, and THE Import_Report SHALL present the two in separate sections.
6. THE Importer SHALL treat all imported content as untrusted, and THE Intake_System SHALL escape imported content when displaying it so that imported text is shown as text and never run as markup or script.
7. THE Importer SHALL accept only the documented file delimiter, quoting convention, and size limit, and THE Intake_System SHALL state these values in the user documentation.
8. WHEN the same Case_Reference appears in more than one row of one Case_File, THE Importer SHALL record a Warning on each affected row, SHALL store each such row as a separate record with its own Record_ID, and SHALL NOT merge, overwrite, or delete any record automatically.
9. THE Importer SHALL write the Import_Report without exposing any value that the Privacy_Screener flagged.

### Requirement 2: Privacy screening for identifiable information

**User Story:** As the scientific lead, I want imported values checked for patterns that look like personal information before anything is saved, so that this public demonstration does not retain such text, while understanding that the check is not a guarantee.

#### Acceptance Criteria

1. WHEN the Importer reads a row, THE Privacy_Screener SHALL screen every imported value of that row against the documented pattern categories before any persistent storage of that value.
2. IF the Privacy_Screener matches a Strong_Identifier_Pattern in a row, THEN THE Intake_System SHALL reject that case, store no value of that case, and record a rejection Finding in the Import_Report.
3. IF the Privacy_Screener matches only a Weak_Indicator in a value, THEN THE Intake_System SHALL replace that value with a Redacted_Placeholder before storage, keep the rest of the case, and record a Warning.
4. THE Intake_System SHALL keep a value that failed screening out of every persistent store, including the database, files, logs, caches, and exports.
5. THE Intake_System SHALL store and show only the Redacted_Placeholder in place of any value that the Privacy_Screener flagged as a Weak_Indicator.
6. WHEN the Privacy_Screener records a privacy Finding, THE Intake_System SHALL show only the field name, the row or Case_Reference, the pattern category, and a masked indicator.
7. THE Intake_System SHALL keep matched sensitive values out of the user interface, logs, Import_Report, and exports.
8. THE Intake_System SHALL document that the Privacy_Screener is pattern-based and heuristic, can produce false positives and false negatives, cannot fully screen free text, and does not replace human review.
9. THE Intake_System SHALL state in the user interface and the documentation that heuristic screening does not guarantee privacy or anonymity and that only synthetic data may be imported.
10. THE Intake_System SHALL omit any statement that implies imported data is anonymous, de-identified, or safe because it passed screening.
11. WHEN a Reviewer_Comment is saved, THE Privacy_Screener SHALL screen it under the same rules and limitations as imported values before it is stored.

### Requirement 3: Structured case data model

**User Story:** As a reviewing physician, I want facts, rule results, machine suggestions, and human decisions kept in separate places, so that I can always tell where a statement comes from.

#### Acceptance Criteria

1. THE Intake_System SHALL store each Synthetic_Case with separate areas for Source_Data, Rule_Output, AI_Suggestion, and Human_Decision.
2. THE Intake_System SHALL store, for each Synthetic_Case, the Case_Reference, fictional patient attributes, fictional reporter attributes, one or more suspect products, one or more adverse events, concomitant products, laboratory results, outcome, and narrative text.
3. THE Intake_System SHALL accept partial dates, and WHEN a date is partial, THE Validator SHALL record an Information Finding.
4. THE Intake_System SHALL allow each optional field to hold a blank value or an Explicit_Unknown_Value, and SHALL keep the two distinguishable in storage and display.
5. THE Intake_System SHALL keep each Source_Data value that passed screening apart from its Normalized_Value, and SHALL never overwrite a Source_Data value with a Normalized_Value.
6. THE Intake_System SHALL apply Source_Data preservation only to values that passed the Privacy_Screener, and SHALL store the Redacted_Placeholder in place of any value that failed screening.
7. WHEN the Intake_System creates a Normalized_Value, THE Intake_System SHALL list that normalization in the case, naming the field, the Source_Data value, and the Normalized_Value.
8. IF a normalization fails, THEN THE Intake_System SHALL keep the Source_Data value unchanged and SHALL record a Finding for that field.
9. THE Intake_System SHALL keep AI_Suggestion and Human_Decision areas empty in this version.
10. THE Intake_System SHALL keep Reviewer_Comments in storage separate from Source_Data and Rule_Output.
11. THE Intake_System SHALL assign each stored Synthetic_Case a unique Record_ID at import, SHALL NOT change or reuse a Record_ID, and SHALL NOT derive a Record_ID from the Case_Reference, so that each record, including records that share a Case_Reference, can be individually displayed, reviewed, updated, and tested.

### Requirement 4: Case list

**User Story:** As a reviewing physician, I want to search, filter, and sort the imported cases, so that I can find the cases I want to look at.

#### Acceptance Criteria

1. WHEN at least one case is stored, THE Intake_System SHALL show a case list with the Record_ID, the Case_Reference, the number of Findings by severity, and the import date for each case.
2. WHEN the user enters search text, THE Intake_System SHALL show only cases whose Record_ID, Case_Reference, or whose displayed Source_Data fields contain that text, ignoring letter case.
3. WHEN the user selects a severity filter, THE Intake_System SHALL show only cases that have at least one Finding of that severity.
4. WHEN the user selects a rule identifier filter, THE Intake_System SHALL show only cases that have a Finding for that rule.
5. WHEN the user selects a sort column and direction, THE Intake_System SHALL order the list by that column in that direction.
6. WHEN the user clears all search and filter settings, THE Intake_System SHALL show all stored cases.
7. WHEN no stored case matches the search and filter settings, THE Intake_System SHALL show a message stating that no cases match.
8. WHILE no case is stored, THE Intake_System SHALL show a message that invites the user to import a Synthetic_Case file.

### Requirement 5: Case detail view

**User Story:** As a reviewing physician, I want one page that shows everything about a case, with each kind of information labelled, so that I can read the case and add comments.

#### Acceptance Criteria

1. WHEN the user opens a case, THE Intake_System SHALL show its Source_Data, its Normalized_Values, its Rule_Output Findings, and its Reviewer_Comments in separately labelled sections.
2. THE Intake_System SHALL show each Source_Data value and its Normalized_Value together where a Normalized_Value exists.
3. THE Intake_System SHALL show the AI_Suggestion section with the text "Not available in this version".
4. THE Intake_System SHALL show the Human_Decision section, labelled as human medical review, with the text "Not available in this version".
5. WHEN the user submits a Reviewer_Comment with a synthetic reviewer name and role label, THE Intake_System SHALL store it with a timestamp and show it labelled as a human comment.
6. THE Intake_System SHALL show beside each Reviewer_Comment a statement that it is not a final medical assessment.
7. WHEN a Reviewer_Comment is stored, THE Intake_System SHALL leave Source_Data and Rule_Output unchanged.
8. IF the user submits an empty Reviewer_Comment, THEN THE Intake_System SHALL refuse it and show a message that a comment is required.
9. IF a Reviewer_Comment is rejected under Requirement 2, THEN THE Intake_System SHALL store nothing of it and show the field name and pattern category only.
10. THE Intake_System SHALL open each case detail view by Record_ID, SHALL show both the Record_ID and the Case_Reference in it, and SHALL attach each Reviewer_Comment to the Record_ID.

### Requirement 6: Deterministic validation

**User Story:** As a reviewing physician, I want consistent, rule-based checks run on each case, so that I can see which cases have gaps or inconsistencies before I read them.

#### Acceptance Criteria

1. WHEN the user starts validation with a stated Reference_Date, THE Validator SHALL apply every rule to every stored case and record each result as a Finding with severity Error, Warning, or Information.
2. WHEN the same cases, rules, Severity_Configuration, and Reference_Date are used, THE Validator SHALL produce identical Findings.
3. THE Validator SHALL check each case against the Minimum_Information_Profile, which refers only to fictional patient attributes and fictional reporter attributes.
4. THE Validator SHALL treat the Minimum_Information_Profile as a demonstration completeness check, and THE Intake_System SHALL NOT state or imply that meeting it makes a case a valid regulatory case, or that failing it is regulatory non-compliance.
5. THE Validator SHALL declare no clinical field universally mandatory under regulation and SHALL cite no regulatory obligation.
6. IF a field in the Minimum_Information_Profile is blank, THEN THE Validator SHALL record a Finding with the severity set in the Severity_Configuration.
7. IF a dose, onset date, outcome, narrative detail, concomitant product, or laboratory field is blank, THEN THE Validator SHALL record a Warning or an Information Finding as set in the Severity_Configuration.
8. WHEN a field holds an Explicit_Unknown_Value, THE Validator SHALL treat it as a stated value and SHALL record Information, not a blank-field Finding.
9. IF a date is unparseable or is an impossible calendar date, THEN THE Validator SHALL record a format Finding for that field.
10. WHEN a date sequence differs from the expected order, including an event date later than the Reference_Date, THE Validator SHALL record a Finding whose severity is Error, Warning, or Information according to the Severity_Configuration and the Reference_Date.
11. THE Validator SHALL word each date-sequence Finding neutrally, such as "date sequence differs from the expected order", and SHALL NOT present it as a clinical conclusion, causality statement, or judgment that the data is correct or incorrect.
12. IF a value in a field with a controlled-value list is not in that list, THEN THE Validator SHALL record a Finding for that field.
13. THE Intake_System SHALL record the Reference_Date and the active Severity_Configuration in the Import_Report and in every export.
14. THE Intake_System SHALL document the default severities as demonstration defaults for scientific-lead review.

### Requirement 7: Explainable validation results

**User Story:** As a reviewing physician, I want every validation result to say which rule produced it and why, so that I can judge it myself and share a report that holds no sensitive text.

#### Acceptance Criteria

1. THE Intake_System SHALL show for each Finding the rule identifier, severity, field name, a plain-language message, and the label "Rule output".
2. THE Intake_System SHALL show for each rule a plain-language description of what it checks and which Severity_Configuration value applies.
3. WHEN the user requests a Validation_Report_Export, THE Exporter SHALL produce a CSV file with one row per Finding and the columns Record_ID, case reference, rule identifier, severity, field name, plain-language message, source with the value "Rule output", reference date, and generation timestamp.
4. THE Exporter SHALL exclude raw narrative text and any value flagged by the Privacy_Screener from the Validation_Report_Export.
5. THE Exporter SHALL include in the Validation_Report_Export a statement that the data is synthetic and the output is for demonstration only.
6. THE Exporter SHALL include the active Severity_Configuration in the Validation_Report_Export.
7. WHEN a text cell in an export begins with "=", "+", "-", "@", a tab, or a carriage return, THE Exporter SHALL neutralise it so that spreadsheet software does not run it as a formula.
8. WHERE the user explicitly chooses to include Reviewer_Comments, THE Exporter SHALL include them in a separate sanitized export labelled as human comments, containing the synthetic reviewer name and role label, the timestamp, and the comment text that passed screening.
9. IF the user has not chosen to include Reviewer_Comments, THEN THE Exporter SHALL leave Reviewer_Comments out of every export.

### Requirement 8: Synthetic-data and limitation labelling

**User Story:** As the scientific lead, I want the limits of this prototype stated clearly on every screen and export, so that nobody mistakes it for a validated or approved tool.

#### Acceptance Criteria

1. THE Intake_System SHALL display on every page a persistent notice that all data is synthetic and the application is a demonstration.
2. THE Intake_System SHALL state on every page that it is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions.
3. THE Intake_System SHALL state that case-level checks are not aggregate safety signal detection.
4. THE Intake_System SHALL include the same notice in the Import_Report and in every export.
5. THE Intake_System SHALL present Source_Data, Rule_Output, AI_Suggestion, and Human_Decision with distinct text labels wherever they are shown.
6. THE Intake_System SHALL omit any statement that claims clinical validation, regulatory approval, or validation results.
7. THE Intake_System SHALL state on the import page that only synthetic data may be imported and that screening does not guarantee privacy.

### Requirement 9: Accessibility

**User Story:** As a user who relies on a keyboard or a screen reader, I want to use every function of this feature, so that I can review cases without a mouse.

#### Acceptance Criteria

1. THE Intake_System SHALL make every interactive function usable by keyboard alone, with a visible focus indicator.
2. THE Intake_System SHALL provide a contrast ratio of at least 4.5:1 between normal text and its background.
3. THE Intake_System SHALL present each severity and each status with a text label in addition to any colour.
4. WHEN the viewport is 320 CSS pixels wide, THE Intake_System SHALL show all content and functions without horizontal scrolling, except for data tables that may scroll within their own container.
5. THE Intake_System SHALL give each form control, button, table, and landmark region an accessible name that a screen reader can announce.
6. WHEN the Importer finishes an import or the Validator finishes a run, THE Intake_System SHALL announce the outcome to assistive technology.
7. IF a form submission fails, THEN THE Intake_System SHALL show an error message in text and move focus to it.

### Requirement 10: Synthetic sample dataset

**User Story:** As a reviewer or competition judge, I want a ready-made set of invented cases, so that I can try every feature without any real data.

#### Acceptance Criteria

1. THE Sample_Dataset SHALL contain at least 20 invented Synthetic_Cases.
2. THE Sample_Dataset SHALL include at least one case that triggers each validation rule category in the Severity_Configuration.
3. THE Sample_Dataset SHALL include at least one example Case_File for each Structural_Rejection reason in Requirement 1.
4. THE Sample_Dataset SHALL include privacy-screen examples built from obviously fake patterns, covering at least one Strong_Identifier_Pattern and one Weak_Indicator.
5. THE Sample_Dataset SHALL include cases with partial dates and cases with Explicit_Unknown_Values.
6. THE Sample_Dataset SHALL carry a statement that all content is invented, and SHALL use no real person, organisation, or product-use record.
7. THE Intake_System SHALL document the purpose and expected outcome of each Sample_Dataset file.
8. THE Sample_Dataset SHALL include at least one Case_File with a repeated Case_Reference.

### Requirement 11: Reproducible setup and automated tests

**User Story:** As a project maintainer and competition judge, I want to install, run, and test the project from written instructions with free tools, so that the results can be checked by anyone.

#### Acceptance Criteria

1. THE Intake_System SHALL use only free or open-source technologies and SHALL call no paid third-party API.
2. THE repository SHALL contain an open-source licence file.
3. THE repository SHALL contain setup instructions that take a new user from a clean checkout to a running application and a passing test run.
4. THE repository SHALL contain automated tests that run with one documented command.
5. THE project SHALL link each acceptance criterion in this document to at least one automated test or to a documented manual test.
6. WHEN tests are run, THE project SHALL report only the results that the test run produced.
7. THE project documentation SHALL make no claim of a passing test, a validation result, or a working feature that a test run has not shown.

## Out of Scope and Assumptions

### Out of Scope

- Duplicate case detection.
- AI-generated summaries or suggestions.
- Final medical review and finalization of safety assessments.
- Aggregate safety signal detection.
- Regulatory submission or any regulatory reporting format.
- Real patient, reporter, or product-use data.

### Assumptions Needing Scientific-Lead Sign-Off

The following are demonstration defaults chosen for this prototype. The scientific lead must review each one. None is a regulatory requirement, and none is claimed to be.

1. **Minimum Information Profile.** The list of fictional patient attributes and fictional reporter attributes in the profile is a demonstration completeness check. It does not establish regulatory case validity, reportability, or acceptability. Meeting it does not make a case a valid regulatory case, and failing it is not a statement of regulatory non-compliance.
2. **Date-rule severities.** The severity of each date-sequence rule, including future-dated events, is a configurable demonstration setting that depends on the Severity_Configuration and the Reference_Date. Default severities are demonstration defaults only.
3. **Reference date.** The user states it for each validation run. The default value offered in the interface is a design decision.
4. **Warning versus Information for each blank optional field.** The assignment for dose, onset date, outcome, narrative detail, concomitants, and laboratory fields is a demonstration default.
5. **Demonstration controlled-value lists.** Lists for fields such as outcome, sex, and seriousness are invented for this prototype and are not taken from any regulatory or clinical standard.
6. **Privacy pattern categories.** The split between Strong_Identifier_Pattern categories (case rejected) and Weak_Indicator categories (value redacted, Warning recorded) is a demonstration default. Pattern-based screening has false positives and false negatives and gives no guarantee of privacy or anonymity.
7. **CSV details left to design.** The delimiter, quoting convention, size and row limits, and the layout for repeating products and events are decided in the design phase and stated in the user documentation.
8. **No claims.** This document cites no regulation and makes no validation claim.

# Requirements Document



## Introduction



This feature, Advanced Duplicate Screening, adds explainable screening for potential duplicate synthetic individual case safety reports (ICSRs) to Phoenix Neumed Safety Signal Forge. It builds on the approved Synthetic Safety Case Intake feature (`.kiro/specs/synthetic-safety-case-intake/requirements.md`) and reuses its glossary terms.



In plain terms, the feature does the following:



1. After cases are imported, it compares stored cases in pairs, both within one import and across separate imports.

2. For each pair, it compares several pieces of information (case reference, fictional patient age group and sex, suspect products, event terms, dates, reporter context, and narrative text). Each comparison is a fixed, documented rule, not a machine-learning model.

3. It adds up weighted points into a heuristic similarity score from 0 to 100, shows how much each piece of information added or subtracted, and lists the supporting evidence, the conflicting evidence, and the information that could not be compared.

4. It ranks the pairs and shows them in a side-by-side comparison so that a person can review them.

5. A person records one of three review dispositions: Potential duplicate, Not a duplicate, or Insufficient information. Each disposition is added to a timestamped history that is never edited.



The feature never merges, deletes, or changes a case. It does not decide that two reports describe the same patient or event. It does not infer causality, does not issue a medical conclusion, and is not safety signal detection. Similarity scores are heuristics. They are not validated probabilities, and they have not been calibrated against any reference dataset. Missing information neither proves nor disproves that two reports are duplicates. A conflict on any compared piece of information, such as patient sex or age group, is shown as explained, configurable evidence against similarity. Whether a pair is listed for review is decided on its score before conflict penalties, so a conflict lowers the shown score but does not by itself remove a pair from the list of pairs to review.



All data is synthetic. The application is a demonstration only. It is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. This document cites no regulation and makes no validation claim. The decision history is a local demonstration record and is not a regulatory-compliant audit trail.



The feature keeps the four kinds of information from the intake specification visibly separate: Source_Data, Rule_Output (the similarity scores and evidence), AI_Suggestion (not available in this version), and Human_Decision (final medical review, not available in this version). A Review_Disposition recorded in this feature is a human screening judgment about a pair of records. It is labelled separately and is not a Human_Decision or a final medical assessment.



The feature also defines how the application works on desktop and mobile devices and as an installable Progressive Web App. Under the scientific lead's local-first decision, the application stores all data in the browser on the user's device and runs import, validation, duplicate screening, comparison, review dispositions, and the decision history without an application server. After the first installation and download of the application files, these functions also work without a network connection, in browsers that support the required capabilities.

Local-first storage has limits that the application states openly. Data stays on one device and one browser, and nothing is synchronised to other devices. Browser data can be lost if the user clears site data, if the browser removes stored data to free space, or if a private browsing window is closed. The application makes no regulated audit-trail or data-integrity claim. The feature therefore adds a user-started export and backup function, and a restore function that only adds missing records and never overwrites, merges, or deletes existing ones. The application has no "Delete all" function. All local data, including the decision history, can be removed only through the browser's site data or storage settings, and the application recommends a backup before doing so. When the application is open in more than one browser tab, only one tab at a time may change stored data, and every change is saved completely or not at all. (Amended by Amendment R-1 under Requirement 19: a separately chosen, owner-authorised mode replaces the local demonstration dataset with a fully validated backup in one transaction.)



## Glossary



Terms reused from the intake specification keep their approved meaning: Intake_System, Importer, Privacy_Screener, Validator, Synthetic_Case, Case_File, Case_Reference, Record_ID, Structural_Rejection, Finding, Rule_Output, Source_Data, Normalized_Value, AI_Suggestion, Human_Decision, Reviewer_Comment, Import_Report, Strong_Identifier_Pattern, Weak_Indicator, Redacted_Placeholder, Explicit_Unknown_Value, and Sample_Dataset. The terms below are new.



- **Duplicate_Screener**: The part of the Intake_System that compares pairs of stored Synthetic_Cases and produces Candidate_Pairs with Similarity_Scores and evidence.

- **Import_Batch**: The set of Synthetic_Cases stored from one accepted Case_File import. A Case_File that receives Structural_Rejection creates no Import_Batch.

- **Batch_ID**: A unique internal identifier that the Intake_System assigns to each Import_Batch. A Batch_ID is never reused and never changes.

- **Batch_Provenance**: The Batch_ID, the Case_File name after privacy screening, and the import timestamp recorded for a stored Synthetic_Case.

- **Pair_Key**: The unordered pair of two different Record_IDs that identifies one compared pair. The Pair_Key for records A and B is the same as the Pair_Key for records B and A.

- **Pair_Relationship**: The classification of a pair by Batch_Provenance: Same_Batch (both records belong to the same Import_Batch), Cross_Import (the records belong to different Import_Batches), or Batch_Unknown (at least one record has no Batch_ID).

- **Comparison_Signal**: One named piece of information that the Duplicate_Screener compares between two records. The signals are Case_Reference, patient age group, patient sex, suspect products, event terms, event onset date, other case dates, reporter context, and narrative.

- **Comparison_Value**: The value of a Comparison_Signal after Comparison_Normalization, used only for comparison. A Comparison_Value is stored apart from Source_Data and never replaces Source_Data.

- **Comparison_Normalization**: The documented, fixed sequence of text and date transformations applied to a Source_Data value to produce a Comparison_Value. Examples are case folding, trimming, collapsing spaces, and removing punctuation. Comparison_Normalization uses no external terminology, synonym list, or coding dictionary.

- **Exact_Match**: A Signal_Outcome in which two Comparison_Values are identical.

- **Approximate_Match**: A Signal_Outcome in which two Comparison_Values are not identical but reach the configured string or date similarity threshold for that Comparison_Signal.

- **Signal_Outcome**: The result of comparing one Comparison_Signal for one pair. Each outcome is one of Exact_Match, Approximate_Match, Conflict, No_Match, Missing, Unknown_Stated, or Not_Comparable.

- **Conflict**: A Signal_Outcome in which both records hold stated values that are incompatible under a documented rule, such as different patient sex values.

- **No_Match**: A Signal_Outcome in which both records hold stated values that differ and are below the Approximate_Match threshold, without meeting the Conflict rule for that Comparison_Signal.

- **Missing**: A Signal_Outcome in which at least one record holds a blank value for the Comparison_Signal.

- **Unknown_Stated**: A Signal_Outcome in which at least one record holds an Explicit_Unknown_Value for the Comparison_Signal and neither record is blank.

- **Not_Comparable**: A Signal_Outcome in which both values are present but cannot be compared under the documented rules, such as two partial dates whose stated precision does not overlap, or a Redacted_Placeholder.

- **Signal_Weight**: The configured maximum number of points that a Comparison_Signal can add to a Similarity_Score.

- **Conflict_Penalty**: The configured number of points that a Conflict on a Comparison_Signal subtracts from a Similarity_Score.

- **Field_Contribution**: The signed number of points that one Comparison_Signal added to or subtracted from a Similarity_Score for one pair.

- **Similarity_Score**: A heuristic number from 0 to 100 points that summarises the Field_Contributions for one pair. A Similarity_Score is not a probability, a percentage likelihood, or a measure of confidence.

- **Evidence_Coverage**: The share of the total Signal_Weight, from 0 to 100 points, belonging to Comparison_Signals whose Signal_Outcome was Exact_Match, Approximate_Match, Conflict, or No_Match for a pair.

- **Similarity_Band**: A configured heuristic label, such as "Higher similarity", "Moderate similarity", or "Lower similarity", assigned to a pair by comparing its Similarity_Score with the Band_Thresholds.

- **Band_Thresholds**: The configured Similarity_Score boundaries that separate Similarity_Bands, together with the Reporting_Threshold.

- **Reporting_Threshold**: The configured lowest score at which a pair is listed as a Candidate_Pair. A pair is listed when its Similarity_Score reaches the Reporting_Threshold, or under Conflict_Retention when its Pre_Penalty_Score reaches the Reporting_Threshold.

- **Critical_Conflict_Rule**: A configured rule that caps the Similarity_Band of a pair when the pair has a Conflict on a named Comparison_Signal, such as patient sex. A Critical_Conflict_Rule is explained evidence. A Critical_Conflict_Rule never removes a pair from the Candidate_List.

- **Pre_Penalty_Score**: The score of a pair calculated by the same documented formula as the Similarity_Score, except that every Conflict contributes zero points instead of its Conflict_Penalty, limited to the range 0 to 100 points. The Pre_Penalty_Score is used only to decide Candidate_List eligibility and to explain Conflict_Retention. The Pre_Penalty_Score never replaces the Similarity_Score.

- **Conflict_Retention**: The rule that a pair whose Pre_Penalty_Score is at or above the Reporting_Threshold is listed as a Candidate_Pair, even when the Conflict_Penalties of one or more Conflicts, on any Comparison_Signal, lower its Similarity_Score below the Reporting_Threshold.

- **Retention_Reason**: The fixed-rule statement shown for a Candidate_Pair listed under Conflict_Retention, giving the Pre_Penalty_Score, the Reporting_Threshold, the Similarity_Score, and each Conflict with its Conflict_Penalty in points.

- **Limited_Information_Flag**: A label applied to a Candidate_Pair whose Evidence_Coverage is below the configured minimum.

- **Screening_Configuration**: The versioned demonstration settings for Comparison_Normalization, Signal_Weights, Conflict_Penalties, similarity thresholds, date tolerances, Band_Thresholds, Critical_Conflict_Rules, the minimum Evidence_Coverage, and the record limit. Each version has a unique Configuration_Version identifier.

- **Screening_Run**: One execution of the Duplicate_Screener, identified by a unique Screening_Run_ID and recorded with its start time, finish time, Configuration_Version, Duplicate_Screener version, and the set of Record_IDs screened.

- **Candidate_Pair**: A Rule_Output record for one Pair_Key from one Screening_Run, containing the Similarity_Score, Pre_Penalty_Score, Similarity_Band, Field_Contributions, Signal_Outcomes, Evidence_Coverage, Pair_Relationship, any Limited_Information_Flag, and any Retention_Reason.

- **Pair_Explanation**: The plain-language list of supporting evidence, conflicting evidence, and information not compared for a Candidate_Pair, generated by fixed rules from the Signal_Outcomes.

- **Candidate_List**: The ranked list of Candidate_Pairs shown to the user.

- **Comparison_View**: The side-by-side display of two records of a Candidate_Pair.

- **Review_Disposition**: A human screening judgment recorded for one Pair_Key, with exactly one of the values "Potential duplicate", "Not a duplicate", or "Insufficient information". A Review_Disposition is not a Human_Decision, not a final medical assessment, and causes no change to either record.

- **Fictional_Reviewer_Identity**: A synthetic reviewer name and role label entered by the person recording a Review_Disposition, such as "Reviewer Alpha, Drug safety physician (demo)".

- **Decision_Entry**: One appended record in the Decision_History, holding a Review_Disposition and its context.

- **Decision_History**: The append-only, timestamped, locally stored list of Decision_Entries. The Decision_History is a demonstration record and is not a regulatory-compliant audit trail.

- **Current_Disposition**: The Review_Disposition in the most recent Decision_Entry for a Pair_Key.

- **Evidence_Changed_Notice**: A label shown when the Current_Disposition for a Pair_Key was recorded against a Screening_Run whose Similarity_Score, Signal_Outcomes, or Configuration_Version differ from the latest Screening_Run for that Pair_Key.

- **PWA**: The Progressive Web App form of the Intake_System, which a supported browser can install and launch like a native application. Under the local-first decision, the PWA runs all Core_Operations in the browser.

- **Core_Operations**: Case_File import, deterministic validation by the Validator, privacy screening by the Privacy_Screener, Screening_Runs, the Candidate_List, the Comparison_View, recording Review_Dispositions, viewing the Decision_History, Local_Backup export, CSV_Export, and Backup_Restore.

- **Local_Store**: The browser-local database on the user's device (IndexedDB) in which the PWA keeps Synthetic_Cases, Batch_Provenance, Screening_Runs, Candidate_Pairs, Screening_Configurations, and the Decision_History. The Local_Store belongs to one browser profile on one device.

- **Service_Worker**: The browser component of the PWA that stores the application files in the Asset_Cache and serves them when no network connection is available.

- **Asset_Cache**: The browser storage in which the Service_Worker keeps the application files, such as pages, scripts, styles, icons, Sample_Dataset files, and the default Screening_Configuration. The Asset_Cache holds no imported case data.

- **Offline_State**: The state in which the device has no network connection.

- **Persistent_Storage**: A browser permission, granted or refused by the browser, that asks the browser not to remove Local_Store data automatically when device storage runs low.

- **Local_Backup**: A user-started export of the Local_Store contents into a Backup_File saved on the user's device.

- **Backup_File**: A file produced by a Local_Backup in the documented backup format, with a format version, an export timestamp, a content checksum, and separately labelled sections.

- **Backup_Validator**: The part of the Intake_System that checks a Backup_File at the trust boundary before any of its contents are stored.

- **Backup_Restore**: The user-started process that adds to the Local_Store the items of a valid Backup_File that are not already present.

- **Restore_Preview**: The summary shown before a Backup_Restore is confirmed, listing how many items are new, how many are already present with identical content, and which identifiers conflict.

- **ID_Conflict**: The situation in which a Backup_File item and a Local_Store item share a Record_ID, Batch_ID, Screening_Run_ID, Configuration_Version, or Decision_Entry_ID but differ in content.

- **CSV_Export**: A user-started export of the Candidate_List or the Decision_History as a comma-separated values file for viewing in a spreadsheet program.

- **Formula_Neutralization**: The documented rule that adds a single apostrophe (') before the content of any Text_Cell that begins with a tab character or a carriage return, or whose first character after any leading whitespace or control characters is "=", "+", "-", or "@", so that a spreadsheet program shows the cell as text and does not run the cell as a formula.

- **CSV_Column_Type**: The type that the Intake_System declares for each CSV_Export column in the documented column list, either Numeric_Column or Text_Column. The CSV_Column_Type is fixed by the column definition and is never inferred from cell content.

- **Numeric_Column**: A CSV_Export column declared to hold only application-generated numbers, such as a Similarity_Score, Pre_Penalty_Score, Field_Contribution, Evidence_Coverage, or threshold.

- **Text_Column**: Any CSV_Export column that is not a Numeric_Column, including every column holding Source_Data, a Case_Reference, a Record_ID, a timestamp, a Fictional_Reviewer_Identity, a rationale text, or any other user-supplied or imported text.

- **Numeric_Validation**: The documented check that a value for a Numeric_Column is a finite number calculated by the Intake_System and that its written form matches the documented numeric pattern: an optional leading minus sign, one or more digits, and an optional decimal point followed by one or more digits, with no exponent, spaces, or thousands separators.

- **Numeric_Cell**: A CSV_Export cell in a Numeric_Column whose value has passed Numeric_Validation.

- **Text_Cell**: A CSV_Export cell in a Text_Column.

- **Type_Aware_Serializer**: The documented CSV writer of the Intake_System that writes each CSV_Export cell according to the declared CSV_Column_Type of its column.

- **Duplicate_Sample_Set**: The Case_Files added to the Sample_Dataset for duplicate screening, with documented expected outcomes under the default Screening_Configuration.

- **Browser_Tab**: One open browser tab or installed application window of the PWA. All Browser_Tabs of one browser profile on one device share the same Local_Store.

- **Write_Operation**: An operation that changes the Local_Store: storing an Import_Batch, storing a Screening_Run with its Candidate_Pairs, storing a new Screening_Configuration version, appending a Decision_Entry, or a Backup_Restore.

- **Writer_Lock**: The exclusive claim that allows one Browser_Tab to perform Write_Operations on the Local_Store.

- **Writer_Tab**: The single Browser_Tab that holds the Writer_Lock.

- **Read_Only_Tab**: A Browser_Tab that does not hold the Writer_Lock. A Read_Only_Tab can show and export stored data but performs no Write_Operation.

- **Atomic_Write**: A Write_Operation committed to the Local_Store as one all-or-nothing storage transaction, so that either every change of the operation is stored or none is.

- **Store_Revision**: A number kept in the Local_Store that increases by one each time a Write_Operation commits.

- **Stale_Write**: A Write_Operation whose Store_Revision, read when the operation started, differs from the current Store_Revision at the time of commit.

- **Interrupted_Operation**: A Write_Operation that stopped before commit, for example because the Browser_Tab was closed or reloaded, the browser stopped, or the device lost power.

- **Site_Data_Removal**: The removal of all stored data of the PWA's web address through the browser's own site data or storage settings. Site_Data_Removal is performed by the user in the browser and is not a function of the Intake_System.



## Requirements



### Requirement 1: Import batch provenance



**User Story:** As a reviewing physician, I want every stored case to show which import it came from, so that I can tell whether two similar cases arrived together or separately.



#### Acceptance Criteria



1. WHEN the Importer stores at least one Synthetic_Case from a Case_File, THE Intake_System SHALL create one Import_Batch with a new Batch_ID and SHALL record the Batch_Provenance on every Synthetic_Case stored from that Case_File.

2. THE Intake_System SHALL keep each Batch_ID unique, SHALL keep each Batch_ID unchanged after creation, and SHALL keep each Batch_ID independent of the Case_File name and the Case_Reference.

3. THE Intake_System SHALL record the Case_File name in Batch_Provenance only after the Privacy_Screener has screened that name, and SHALL store the Redacted_Placeholder in place of a flagged name.

4. WHEN the user opens a case detail view, THE Intake_System SHALL show the Batch_ID and the import timestamp of that case.

5. IF a stored Synthetic_Case has no Batch_ID, THEN THE Intake_System SHALL show "Batch unknown" for that case and SHALL leave the case otherwise unchanged.

6. THE Intake_System SHALL show a list of Import_Batches with each Batch_ID, import timestamp, screened Case_File name, and number of stored cases.



### Requirement 2: Screening scope and triggering



**User Story:** As a reviewing physician, I want new cases compared with each other and with all earlier cases, so that I do not miss a potential duplicate that arrived in a different import.



#### Acceptance Criteria



1. WHEN the Importer finishes storing an Import_Batch, THE Duplicate_Screener SHALL start a Screening_Run that compares every pair of records within that Import_Batch and every pair formed by one record of that Import_Batch and one previously stored record.

2. WHEN the user starts a full Screening_Run, THE Duplicate_Screener SHALL compare every pair of distinct stored records.

3. THE Duplicate_Screener SHALL identify every compared pair by its Pair_Key and SHALL compare no record with itself.

4. THE Duplicate_Screener SHALL compare records that share a Case_Reference as separate records identified by their Record_IDs.

5. THE Duplicate_Screener SHALL classify each compared pair with exactly one Pair_Relationship of Same_Batch, Cross_Import, or Batch_Unknown.

6. THE Duplicate_Screener SHALL compare all pairs within its scope without skipping pairs through sampling or pre-filtering, so that every pair in scope receives a Similarity_Score.

7. IF the number of stored records exceeds the record limit in the Screening_Configuration, THEN THE Duplicate_Screener SHALL refuse to start the Screening_Run, SHALL keep the previous Screening_Run results, and SHALL show a message stating the limit and the current number of records.

8. IF a Screening_Run fails before completion, THEN THE Duplicate_Screener SHALL discard the partial results of that run, SHALL keep the previous Screening_Run results, and SHALL show a plain-language failure message.

9. WHEN a Screening_Run completes, THE Duplicate_Screener SHALL record the Screening_Run_ID, start time, finish time, Configuration_Version, Duplicate_Screener version, and the number of pairs compared.

10. WHILE a Screening_Run is in progress, THE Intake_System SHALL show a progress status and SHALL keep the previous Screening_Run results available for viewing.



### Requirement 3: Comparison signals



**User Story:** As a pharmacovigilance professional, I want each case pair compared on the pieces of information I would check myself, so that the screening reflects how a reviewer looks for duplicates.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL compare each pair on each Comparison_Signal: Case_Reference, patient age group, patient sex, suspect products, event terms, event onset date, other case dates, reporter context, and narrative.

2. THE Duplicate_Screener SHALL assign exactly one Signal_Outcome to each Comparison_Signal for each compared pair.

3. WHEN two records hold the same Case_Reference Comparison_Value, THE Duplicate_Screener SHALL record an Exact_Match for the Case_Reference signal and SHALL score the pair using all other Comparison_Signals as well.

4. THE Duplicate_Screener SHALL treat a shared Case_Reference as supporting evidence only, and THE Pair_Explanation SHALL state that a shared Case_Reference alone does not establish that two records describe the same case.

5. THE Duplicate_Screener SHALL derive the patient age group from the fictional patient age attributes using the age groups defined in the Screening_Configuration, and SHALL record the derivation in the Comparison_View.

6. WHEN two records hold different patient age groups that are adjacent in the Screening_Configuration, THE Duplicate_Screener SHALL record an Approximate_Match or a No_Match as set in the Screening_Configuration.

7. WHEN two records hold different stated patient sex values from the controlled-value list, THE Duplicate_Screener SHALL record a Conflict for the patient sex signal.

8. WHEN records hold more than one suspect product or more than one event term, THE Duplicate_Screener SHALL compare each item of one record with each item of the other record and SHALL record which items matched, which items matched approximately, and which items had no counterpart.

9. WHEN two dates are both complete, THE Duplicate_Screener SHALL record an Exact_Match for identical dates and an Approximate_Match for dates within the date tolerance in days set in the Screening_Configuration.

10. WHEN at least one of two compared dates is a partial date, THE Duplicate_Screener SHALL compare the dates only at the shared stated precision and SHALL record Not_Comparable where the stated precisions do not overlap.

11. THE Duplicate_Screener SHALL compare reporter context using only the fictional reporter attributes stored by the Intake_System.

12. THE Duplicate_Screener SHALL compare narrative text by normalized word overlap and SHALL apply the narrative Signal_Weight set in the Screening_Configuration.

13. IF a compared value is a Redacted_Placeholder, THEN THE Duplicate_Screener SHALL record Not_Comparable for that value and SHALL treat the placeholder text as carrying no information.



### Requirement 4: Transparent normalization and string matching



**User Story:** As a reviewing physician, I want to see exactly how text was cleaned before comparison, so that I can judge whether an approximate match is sensible.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL produce each Comparison_Value by applying the documented Comparison_Normalization steps for that Comparison_Signal in the documented order.

2. THE Duplicate_Screener SHALL store each Comparison_Value apart from its Source_Data value and SHALL leave each Source_Data value and each Normalized_Value from the intake feature unchanged.

3. FOR ALL text values, applying Comparison_Normalization to a Comparison_Value SHALL produce the same Comparison_Value (idempotence property).

4. WHEN two Comparison_Values are identical after Comparison_Normalization, including values whose Source_Data differ only in letter case, spacing, or punctuation, THE Duplicate_Screener SHALL record an Exact_Match.

5. THE Duplicate_Screener SHALL compute approximate string similarity with a documented, deterministic method.

6. WHEN two non-identical Comparison_Values reach the approximate string similarity threshold for that Comparison_Signal in the Screening_Configuration, THE Duplicate_Screener SHALL record an Approximate_Match.

7. THE Intake_System SHALL show in the Comparison_View, for each compared text value, the Source_Data value, the Comparison_Value, and the name of the matching method used.

8. THE Duplicate_Screener SHALL compare product names and event terms as written, using no MedDRA coding, synonym list, brand-to-ingredient mapping, or other external terminology.

9. THE Intake_System SHALL document that product names or event terms with the same meaning but different spelling, such as a brand name and an ingredient name, may receive a No_Match, and that the Duplicate_Screener does not code or map terminology.

10. THE Intake_System SHALL omit any statement that the Duplicate_Screener performs MedDRA coding, terminology mapping, or medical concept matching.



### Requirement 5: Explainable weighted similarity scoring



**User Story:** As a reviewing physician, I want to see how each piece of information raised or lowered a pair's score, so that I can check the reasoning rather than trust a number.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL compute one Field_Contribution for each Comparison_Signal of each compared pair from the Signal_Outcome, the Signal_Weight, and the Conflict_Penalty set in the Screening_Configuration.

2. THE Duplicate_Screener SHALL give a positive Field_Contribution, not exceeding the Signal_Weight, to an Exact_Match or an Approximate_Match, with an Approximate_Match receiving no more points than an Exact_Match of the same Comparison_Signal.

3. THE Duplicate_Screener SHALL give a negative Field_Contribution equal to the Conflict_Penalty to a Conflict.

4. THE Duplicate_Screener SHALL give a Field_Contribution of zero to a Missing, Unknown_Stated, or Not_Comparable Signal_Outcome, so that absent information neither raises nor lowers the Similarity_Score.

5. THE Duplicate_Screener SHALL compute the Similarity_Score from the Field_Contributions by the documented formula and SHALL limit the result to the range 0 to 100 points.

6. FOR ALL compared pairs, THE Duplicate_Screener SHALL produce a Similarity_Score between 0 and 100 points inclusive (bounds invariant).

7. FOR ALL pairs of records A and B, THE Duplicate_Screener SHALL produce the same Similarity_Score, Signal_Outcomes, and Field_Contributions for the pair (A, B) as for the pair (B, A) (symmetry property).

8. WHEN the same records and the same Screening_Configuration are screened again, THE Duplicate_Screener SHALL produce identical Candidate_Pairs (determinism property).

9. FOR ALL compared pairs, changing a Missing Signal_Outcome into an Exact_Match while keeping every other Signal_Outcome unchanged SHALL produce a Similarity_Score no lower than before (monotonicity property).

10. THE Duplicate_Screener SHALL compute the Evidence_Coverage of each compared pair and SHALL store the Evidence_Coverage with the Candidate_Pair.

11. IF the Evidence_Coverage of a Candidate_Pair is below the minimum set in the Screening_Configuration, THEN THE Duplicate_Screener SHALL apply the Limited_Information_Flag to that Candidate_Pair.

12. THE Intake_System SHALL show the Similarity_Score in points with the label "Heuristic similarity score (not a probability)".

13. THE Intake_System SHALL omit the terms "probability", "likelihood", "confidence", and "percent chance" when describing a Similarity_Score or a Similarity_Band, except in the statement that the score is not a probability.

14. THE Duplicate_Screener SHALL compute and store a Pre_Penalty_Score for every compared pair, in addition to the Similarity_Score.

15. FOR ALL compared pairs, THE Duplicate_Screener SHALL produce a Pre_Penalty_Score at or above the Similarity_Score of the same pair (pre-penalty bound invariant).

16. FOR ALL compared pairs with no Exact_Match and no Approximate_Match, THE Duplicate_Screener SHALL produce a Pre_Penalty_Score of zero, so that Missing, Unknown_Stated, Not_Comparable, No_Match, and Conflict outcomes add no points before or after Conflict_Penalties (no-supporting-evidence property).



### Requirement 6: Similarity bands and configuration



**User Story:** As the scientific lead, I want the score boundaries and weights to be visible, versioned settings, so that I can review and adjust them and know which settings produced each result.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL assign each Candidate_Pair exactly one Similarity_Band by comparing its Similarity_Score with the Band_Thresholds.

2. WHERE a Critical_Conflict_Rule applies to a Candidate_Pair, THE Duplicate_Screener SHALL assign the Candidate_Pair no higher Similarity_Band than the cap set in that rule, SHALL keep the Candidate_Pair in the Candidate_List, and SHALL show the rule in the Pair_Explanation.

3. THE Intake_System SHALL show each Similarity_Band with the statement that bands are demonstration heuristics and are not validated probabilities or classifications.

4. THE Intake_System SHALL show, on a read-only settings page, every Signal_Weight, Conflict_Penalty, similarity threshold, date tolerance, age group, Band_Threshold, Critical_Conflict_Rule, minimum Evidence_Coverage, record limit, and the Configuration_Version.

5. WHEN a maintainer changes the Screening_Configuration file, THE Intake_System SHALL assign a new Configuration_Version before the changed settings are used in a Screening_Run.

6. IF the Screening_Configuration has Band_Thresholds out of ascending order, a negative Signal_Weight, a negative Conflict_Penalty, a Reporting_Threshold of zero, a threshold outside its documented range, or a missing required setting, THEN THE Intake_System SHALL refuse to use that Screening_Configuration, SHALL keep the last valid Screening_Configuration, and SHALL show each problem in a plain-language message.

7. THE Intake_System SHALL document every default value in the Screening_Configuration as a demonstration default that the scientific lead must review.

8. THE Duplicate_Screener SHALL record the Configuration_Version on every Screening_Run and every Candidate_Pair.

9. THE Screening_Configuration SHALL set the Conflict_Penalty and the Band cap of each Critical_Conflict_Rule as configurable values, including a Conflict_Penalty of zero and a Band cap equal to the highest Similarity_Band.

10. THE Intake_System SHALL accept only a Screening_Configuration in which every Critical_Conflict_Rule limits the Similarity_Band, and SHALL refuse, under criterion 6, a Screening_Configuration containing any rule or setting that excludes a pair from the Candidate_List because of a Conflict on any Comparison_Signal.

11. THE Screening_Configuration SHALL define Band_Thresholds that assign a Similarity_Band to every Similarity_Score from 0 to 100 points, so that a Candidate_Pair listed under Conflict_Retention with a Similarity_Score below the Reporting_Threshold receives the Similarity_Band of its actual Similarity_Score.

12. WHEN a Candidate_Pair is listed under Conflict_Retention, THE Duplicate_Screener SHALL assign the Similarity_Band from the Similarity_Score after Conflict_Penalties, not from the Pre_Penalty_Score, and SHALL then apply every applicable Critical_Conflict_Rule cap.



### Requirement 7: Ranked candidate list



**User Story:** As a reviewing physician, I want potential duplicates listed in a sensible order with a short reason for each, so that I can review the most similar pairs first.



#### Acceptance Criteria



1. THE Intake_System SHALL list as Candidate_Pairs all compared pairs from the latest Screening_Run whose Similarity_Score is at or above the Reporting_Threshold, all compared pairs that share a Case_Reference, and all compared pairs that meet Conflict_Retention.

2. THE Intake_System SHALL order the Candidate_List by Similarity_Score from highest to lowest, then by Evidence_Coverage from highest to lowest, then by the lower Record_ID and the higher Record_ID in ascending order.

3. THE Intake_System SHALL show for each Candidate_Pair both Record_IDs, both Case_References, both Batch_IDs, the Pair_Relationship, the Similarity_Score, the Similarity_Band, the Evidence_Coverage, any Limited_Information_Flag, the Current_Disposition or "Not yet reviewed", and the label "Rule output".

4. THE Intake_System SHALL show for each Candidate_Pair a summary of the three largest positive Field_Contributions and every Conflict.

5. WHEN the user selects a Pair_Relationship filter, THE Intake_System SHALL show only Candidate_Pairs with that Pair_Relationship.

6. WHEN the user selects a Similarity_Band filter, a Current_Disposition filter, or a Limited_Information_Flag filter, THE Intake_System SHALL show only Candidate_Pairs that meet the selected filter.

7. WHEN the user enters a Record_ID or Case_Reference as search text, THE Intake_System SHALL show only Candidate_Pairs that contain a record with a matching Record_ID or Case_Reference, ignoring letter case.

8. WHEN no Candidate_Pair meets the search and filter settings, THE Intake_System SHALL show a message stating that no candidate pairs match.

9. WHEN a Screening_Run completes with no Candidate_Pairs, THE Intake_System SHALL state that no pair reached the Reporting_Threshold under the current Screening_Configuration and that this does not show that no duplicates exist.

10. THE Duplicate_Screener SHALL evaluate each Candidate_Pair independently and SHALL form no group or chain of records from separate Candidate_Pairs.

11. WHEN a Candidate_Pair is listed under Conflict_Retention, THE Intake_System SHALL show in the Candidate_List summary and the Pair_Explanation the actual Similarity_Score after Conflict_Penalties, the Retention_Reason, each Conflict with its Conflict_Penalty in points, and each applicable Critical_Conflict_Rule Band cap.

12. FOR ALL compared pairs, changing the Signal_Outcome of any Comparison_Signal from Missing to Conflict, while keeping every other Signal_Outcome unchanged, SHALL keep a listed pair in the Candidate_List, so that a Conflict never removes a pair that would be listed if the value were blank (conflict retention property).

13. WHEN a Candidate_Pair is listed under Conflict_Retention, THE Intake_System SHALL label the Candidate_Pair "Listed for review despite conflicting values" and SHALL describe the Candidate_Pair as a pair for human review, not as a confirmed duplicate.

14. IF a compared pair has a Pre_Penalty_Score below the Reporting_Threshold and shares no Case_Reference, THEN THE Intake_System SHALL leave the pair out of the Candidate_List, including a pair with no supporting evidence whose outcomes are only Missing, Unknown_Stated, Not_Comparable, No_Match, or Conflict.



### Requirement 8: Pair explanation



**User Story:** As a reviewing physician, I want each potential match described in plain words, so that I understand the reasons without decoding numbers.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL produce a Pair_Explanation for each Candidate_Pair with three labelled sections: "Supporting evidence", "Conflicting evidence", and "Not compared or missing".

2. THE Pair_Explanation SHALL list each Exact_Match and Approximate_Match under "Supporting evidence" with the Comparison_Signal name, the Signal_Outcome, and the Field_Contribution in points.

3. THE Pair_Explanation SHALL list each Conflict and each No_Match under "Conflicting evidence" with the Comparison_Signal name, the Signal_Outcome, and the Field_Contribution in points.

4. THE Pair_Explanation SHALL list each Missing, Unknown_Stated, and Not_Comparable Signal_Outcome under "Not compared or missing", naming the Comparison_Signal and stating whether the value was blank, stated as unknown, redacted, or not comparable.

5. FOR ALL Candidate_Pairs, every Comparison_Signal SHALL appear in exactly one section of the Pair_Explanation (completeness invariant).

6. THE Pair_Explanation SHALL use neutral wording, such as "values match after normalization" or "values differ", and SHALL contain no statement of causality, clinical judgment, or conclusion that the records describe the same patient or event.

7. THE Pair_Explanation SHALL be generated by fixed rules and SHALL carry the label "Rule output".

8. WHEN the "Not compared or missing" section of a Pair_Explanation lists at least one Comparison_Signal, THE Pair_Explanation SHALL state that missing information neither proves nor disproves that the two records are duplicates.

9. THE Intake_System SHALL show beside each Similarity_Score in the Candidate_List and the Comparison_View the statement that the score is a heuristic and is not a validated probability.



### Requirement 9: Side-by-side comparison view



**User Story:** As a reviewing physician, I want to see two cases next to each other with matches, differences and gaps marked, so that I can review a potential duplicate efficiently.



#### Acceptance Criteria



1. WHEN the user opens a Candidate_Pair, THE Intake_System SHALL show the Comparison_View for the two records identified by the Pair_Key, with each record's Record_ID, Case_Reference, Batch_ID, and import timestamp.

2. THE Comparison_View SHALL show one row per Comparison_Signal with the Source_Data value of each record, the Comparison_Value of each record, the Signal_Outcome, and the Field_Contribution.

3. THE Comparison_View SHALL show each Signal_Outcome as a text label, such as "Exact match", "Approximate match", "Conflict", "Differs", "Blank", "Stated as unknown", or "Not comparable", in addition to any colour or icon.

4. THE Comparison_View SHALL show a blank value as "Blank (no value provided)" and an Explicit_Unknown_Value as "Stated as unknown", keeping the two visibly distinct.

5. WHEN a Comparison_Signal holds more than one item, THE Comparison_View SHALL show the item-level pairing of suspect products and event terms, including items without a counterpart.

6. THE Comparison_View SHALL show the Similarity_Score, Similarity_Band, Evidence_Coverage, Limited_Information_Flag, Pair_Relationship, Screening_Run_ID, and Configuration_Version for the pair.

7. THE Comparison_View SHALL show the narrative text of both records as Source_Data that has passed the Privacy_Screener, escaped as text.

8. THE Comparison_View SHALL show separately labelled sections for "Source data", "Rule output", "AI suggestion: Not available in this version", "Human review disposition (duplicate screening)", and "Final medical assessment: Not available in this version".

9. THE Comparison_View SHALL provide a link from each record to its case detail view by Record_ID.

10. WHILE the viewport is narrower than the documented breakpoint, THE Comparison_View SHALL present the two records in a stacked layout that keeps each Comparison_Signal's two values, Signal_Outcome, and Field_Contribution grouped together.



### Requirement 10: Human review dispositions



**User Story:** As a reviewing physician, I want to record my own judgment on each potential duplicate pair, so that the screening result and my review stay clearly separate.



#### Acceptance Criteria



1. THE Intake_System SHALL offer exactly three Review_Disposition values for a Candidate_Pair: "Potential duplicate", "Not a duplicate", and "Insufficient information".

2. WHEN the user records a Review_Disposition with a Fictional_Reviewer_Identity and a rationale text, THE Intake_System SHALL append one Decision_Entry to the Decision_History.

3. IF the user submits a Review_Disposition without a disposition value, a Fictional_Reviewer_Identity, or a rationale text, THEN THE Intake_System SHALL store nothing, SHALL show a text message naming each missing item, and SHALL move focus to that message.

4. WHEN the user submits a Fictional_Reviewer_Identity or a rationale text, THE Privacy_Screener SHALL screen it under the same rules as Reviewer_Comments before storage.

5. IF the Privacy_Screener matches a Strong_Identifier_Pattern in a submitted Fictional_Reviewer_Identity or rationale text, THEN THE Intake_System SHALL store nothing of that submission and SHALL show only the field name and pattern category.

6. THE Intake_System SHALL show beside every Review_Disposition the statement "Human screening judgment. Not a final medical assessment. No records were merged or changed."

7. WHEN a Review_Disposition is recorded, THE Intake_System SHALL leave the Source_Data, Normalized_Values, Rule_Output, Batch_Provenance, Record_ID, and Reviewer_Comments of both records unchanged.

8. THE Intake_System SHALL keep the AI_Suggestion and Human_Decision areas of both records empty when a Review_Disposition is recorded.

9. THE Intake_System SHALL keep the Review_Disposition separate from the Candidate_Pair, so that the Similarity_Score and Signal_Outcomes are never changed by a Review_Disposition.

10. THE Intake_System SHALL require no Review_Disposition before a case can be viewed, validated, or screened again.



### Requirement 11: Append-only decision history



**User Story:** As the scientific lead, I want every review judgment kept with who recorded it and when, so that changes of opinion remain visible.



#### Acceptance Criteria



1. THE Intake_System SHALL store in each Decision_Entry a unique Decision_Entry_ID, the Pair_Key, both Record_IDs, both Case_References, the Review_Disposition, the screened rationale text, the screened Fictional_Reviewer_Identity, a UTC timestamp in ISO 8601 format, the Screening_Run_ID, the Similarity_Score, the Similarity_Band, and the Configuration_Version shown when the disposition was recorded.

2. THE Intake_System SHALL provide no function that edits or deletes a Decision_Entry.

3. WHEN a reviewer records a new Review_Disposition for a Pair_Key that already has Decision_Entries, THE Intake_System SHALL append a new Decision_Entry and SHALL keep every earlier Decision_Entry unchanged.

4. FOR ALL sequences of recorded Review_Dispositions, the Decision_History SHALL contain every earlier Decision_Entry unchanged after each append (append-only invariant).

5. THE Intake_System SHALL determine the Current_Disposition of a Pair_Key from the Decision_Entry with the latest timestamp, using the Decision_Entry_ID order to separate entries with equal timestamps.

6. WHEN the user opens a Comparison_View, THE Intake_System SHALL show the full Decision_History of that Pair_Key in chronological order.

7. WHEN the latest Screening_Run produces, for a Pair_Key, a Similarity_Score, Signal_Outcomes, or Configuration_Version that differ from the values stored in the Current_Disposition's Decision_Entry, THE Intake_System SHALL show the Evidence_Changed_Notice beside the Current_Disposition.

8. THE Intake_System SHALL attach each Decision_Entry to the Pair_Key of Record_IDs and SHALL use no Case_Reference to locate a Decision_Entry.

9. THE Intake_System SHALL state in the user interface and the documentation that the Decision_History is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.



### Requirement 12: No automatic merge, deletion, or conclusion



**User Story:** As a pharmacovigilance professional, I want assurance that the screening never changes or removes a case on its own, so that no information is lost and every judgment stays with a person.



#### Acceptance Criteria



1. THE Duplicate_Screener SHALL leave every stored Synthetic_Case, its Record_ID, and its Batch_Provenance unchanged during and after a Screening_Run.

2. THE Intake_System SHALL provide no function that merges, deletes, hides, or overwrites a Synthetic_Case as a result of a Candidate_Pair, a Review_Disposition, or a Backup_Restore.

3. WHEN a Review_Disposition of "Potential duplicate" is recorded, THE Intake_System SHALL keep both records in the case list as separate records with their own Record_IDs.

4. THE Intake_System SHALL show on the Candidate_List and the Comparison_View the statement that duplicate screening is case-level comparison, is not aggregate safety signal detection, and makes no causality or medical conclusion.

5. THE Intake_System SHALL omit any statement that a Candidate_Pair or a Similarity_Band confirms that two records are duplicates.



### Requirement 13: Readiness for future AI summaries and physician adjudication



**User Story:** As the project owner, I want the design to leave room for AI-assisted summaries and physician adjudication later, so that these can be added without presenting unfinished work as functional now.



#### Acceptance Criteria



1. THE Intake_System SHALL keep, for each Pair_Key, a separate AI_Suggestion area and a separate Human_Decision area that are empty in this version.

2. THE Intake_System SHALL show the AI_Suggestion area of each Comparison_View with the text "Not available in this version".

3. THE Intake_System SHALL show the Human_Decision area of each Comparison_View, labelled as final medical assessment, with the text "Not available in this version".

4. THE Intake_System SHALL make no call to any AI model or AI service in this version.

5. THE Intake_System SHALL provide no control that appears to generate an AI summary or to record a final medical adjudication in this version.

6. THE Intake_System SHALL store Source_Data, Rule_Output, Review_Dispositions, AI_Suggestions, and Human_Decisions in separately identified storage areas, so that each can be read without reading the others.



### Requirement 14: Desktop and mobile use



**User Story:** As a reviewing physician who works on a laptop or a phone, I want every duplicate screening function to work on both, so that I can review pairs wherever I am.



#### Acceptance Criteria



1. THE Intake_System SHALL provide every function of this feature, including import, starting a Screening_Run, the Candidate_List, the Comparison_View, recording a Review_Disposition, viewing the Decision_History, Local_Backup export, CSV_Export, and Backup_Restore, on viewports from 320 CSS pixels to 1920 CSS pixels wide.

2. WHEN the viewport is 320 CSS pixels wide, THE Intake_System SHALL show all content and functions without horizontal page scrolling, except for data tables that may scroll within their own container.

3. THE Intake_System SHALL give each touch target of this feature a size of at least 44 by 44 CSS pixels.

4. THE Intake_System SHALL make every function of this feature usable by keyboard alone, with a visible focus indicator.

5. THE Intake_System SHALL provide a contrast ratio of at least 4.5:1 between normal text and its background in every screen of this feature.

6. THE Intake_System SHALL give each form control, button, table, and landmark region of this feature an accessible name that a screen reader can announce.

7. WHEN a Screening_Run completes or fails, a Review_Disposition is stored or refused, or a Local_Backup, CSV_Export, or Backup_Restore completes or is refused, THE Intake_System SHALL announce the outcome to assistive technology.

8. THE Intake_System SHALL support the current stable versions of Chrome, Edge, Firefox, and Safari on desktop and Chrome on Android and Safari on iOS, as listed in the documentation.

9. THE Intake_System SHALL document, for each supported browser, whether installation and offline use of Core_Operations were confirmed by a documented manual test, and SHALL state that installation and offline support are not guaranteed in every browser or browser version.



### Requirement 15: Local-first installable Progressive Web App and offline behaviour



**User Story:** As a reviewing physician, I want to install the application on my device and keep working without a connection, and I want to know where my data is kept and how it could be lost, so that I am not misled about the state of my data.



#### Acceptance Criteria



1. THE PWA SHALL provide a web app manifest with the application name, short name, start address, display mode, theme colour, and icons at 192 by 192 and 512 by 512 pixels.

2. WHEN the PWA is served over HTTPS or from localhost in a browser that supports installation, THE PWA SHALL meet that browser's installability criteria so that the browser offers installation.

3. THE Intake_System SHALL document the installation steps for each supported browser, including that iOS Safari installation uses "Add to Home Screen" and does not show an install prompt.

4. WHEN the PWA has been loaded once with a connection, THE Service_Worker SHALL store every application file needed for the Core_Operations in the Asset_Cache, so that the PWA opens and runs the Core_Operations in the Offline_State.

5. THE PWA SHALL run every Core_Operation in the browser on the user's device, using the Local_Store and the Asset_Cache, with no application server and no paid backend service.

6. WHILE in the Offline_State, THE PWA SHALL provide every Core_Operation with the same results as with a connection.

7. THE PWA SHALL keep Synthetic_Cases, Batch_Provenance, Screening_Runs, Candidate_Pairs, Review_Dispositions, and Decision_Entries in the Local_Store and SHALL send none of them to any server.

8. WHILE in the Offline_State, THE PWA SHALL show a text status stating that the device is offline and that work continues to be saved on this device only.

9. WHEN the connection returns, THE PWA SHALL remove the offline status and SHALL keep every item in the Local_Store unchanged.

10. WHEN a new version of the PWA is available, THE PWA SHALL show a notice that offers to load the new version.

11. WHEN the user loads a new version of the PWA, THE PWA SHALL keep every Synthetic_Case, Record_ID, Batch_ID, Candidate_Pair, and Decision_Entry in the Local_Store unchanged in content.

12. THE PWA SHALL store in the Local_Store only data that has passed the Privacy_Screener.

13. WHEN the PWA first stores data in the Local_Store, THE PWA SHALL request Persistent_Storage from the browser and SHALL show on the local data page whether the browser granted Persistent_Storage.

14. IF a write to the Local_Store fails, including a failure caused by a full storage quota, THEN THE PWA SHALL store nothing of that operation, SHALL keep the earlier Local_Store contents unchanged, and SHALL show a plain-language message that recommends a Local_Backup.

15. IF the browser lacks IndexedDB or Service_Worker support, THEN THE PWA SHALL show a message naming the missing capability and listing which Core_Operations are unavailable in that browser.

16. THE PWA SHALL show a local data page stating that data is stored only in this browser on this device, that data is not synchronised to other devices or browsers, that clearing site data, browser storage eviction, or closing a private browsing window can permanently remove the data, and that a Local_Backup is the only way to keep a copy.

17. WHILE the PWA runs in a browser mode that the browser reports as non-persistent storage, THE PWA SHALL show a persistent warning that data may be removed when the browser session ends.

18. THE Intake_System SHALL state in the user interface and the documentation that the Local_Store and the Decision_History carry no regulated audit-trail or data-integrity claim.

19. THE Intake_System SHALL leave removal of all Local_Store data to Site_Data_Removal and SHALL provide no application-level "Delete all" function or other function that removes all stored data. (Amendment R-1: the owner-authorised replacement from a validated Local_Backup is not such a function, because it stores a complete dataset in the same transaction.)

20. THE Intake_System SHALL document, in general terms for each supported browser listed under Requirement 14, that Site_Data_Removal is done in the browser's site data or storage settings for the PWA's web address, and SHALL describe only browser menu names or steps that a documented manual test has confirmed.

21. THE local data page and the Site_Data_Removal documentation SHALL warn that Site_Data_Removal permanently removes every Synthetic_Case, Import_Batch, Screening_Run, Candidate_Pair, stored Screening_Configuration, and the complete Decision_History from that browser on that device, and that the Intake_System cannot undo the removal.

22. THE local data page and the Site_Data_Removal documentation SHALL recommend creating a Local_Backup under Requirement 18 before Site_Data_Removal, and SHALL state that, without a Local_Backup, removed data cannot be recovered.

23. THE Intake_System SHALL state in the user interface and the documentation that the Decision_History is append-only only within the application's own functions, is not tamper-proof, and can be removed by Site_Data_Removal, browser storage eviction, or the closing of a private browsing window.



### Requirement 16: Duplicate screening sample data



**User Story:** As a reviewer or competition judge, I want ready-made synthetic cases that show each duplicate screening situation, so that I can see how the screening behaves without any real data.



#### Acceptance Criteria



1. THE Duplicate_Sample_Set SHALL include at least one pair of records that are identical in all Comparison_Signals except Record_ID.

2. THE Duplicate_Sample_Set SHALL include at least one near-duplicate pair whose values differ only by spelling variation, letter case, punctuation, a date within the default date tolerance, or a partial date.

3. THE Duplicate_Sample_Set SHALL include at least one misleading pair that shares suspect product and event terms but differs in fictional patient age group, sex, dates, and reporter context.

4. THE Duplicate_Sample_Set SHALL include at least one pair with a Conflict on a signal covered by a Critical_Conflict_Rule.

5. THE Duplicate_Sample_Set SHALL include at least one pair with blank values and at least one pair with Explicit_Unknown_Values in Comparison_Signals.

6. THE Duplicate_Sample_Set SHALL include at least one Case_File with a repeated Case_Reference whose records differ in other Comparison_Signals.

7. THE Duplicate_Sample_Set SHALL include at least two Case_Files intended for import in sequence, so that at least one Cross_Import pair is produced.

8. THE Duplicate_Sample_Set SHALL include at least one pair whose product names have the same meaning but different spelling, to demonstrate the absence of terminology mapping.

9. THE Intake_System SHALL document, for each Duplicate_Sample_Set file, its purpose and the expected Signal_Outcomes and Similarity_Band under the default Screening_Configuration, described as expected rule behaviour and not as a correct duplicate classification.

10. THE Duplicate_Sample_Set SHALL carry a statement that all content is invented and SHALL use no real person, organisation, or product-use record.



### Requirement 17: Automated tests and reproducibility



**User Story:** As a project maintainer and competition judge, I want automated tests for each duplicate screening situation that run with one command, so that anyone can check the behaviour.



#### Acceptance Criteria



1. THE project SHALL contain automated tests for exact duplicates, near-duplicates, misleading matches, conflicting values, Conflict_Retention of a pair with one Conflict, Conflict_Retention of a pair with more than one Conflict on different Comparison_Signals, a pair with no supporting evidence that is not listed through Conflict_Retention, missing data, Explicit_Unknown_Values, repeated Case_References, and Cross_Import comparisons.

2. THE project SHALL contain property-based tests for the bounds invariant, the symmetry property, the determinism property, the monotonicity property, the pre-penalty bound invariant, the no-supporting-evidence property, the conflict retention property, the normalization idempotence property, the Pair_Explanation completeness invariant, the Decision_History append-only invariant, the backup round-trip property, the restore idempotence property, the restore non-overwrite invariant, the CSV formula neutralization invariant, the CSV numeric fidelity property, the CSV round-trip property, and the no-lost-write invariant.

3. THE project SHALL contain automated tests showing that a Screening_Run and a Review_Disposition leave every stored Synthetic_Case unchanged.

4. THE project SHALL contain automated tests showing that records sharing a Case_Reference are screened, displayed, and reviewed as separate records by Record_ID.

5. THE project SHALL contain automated tests showing that invalid Screening_Configurations are refused.

6. THE project SHALL run the duplicate screening tests with the same single documented command as the intake tests.

7. THE project SHALL link each acceptance criterion in this document to at least one automated test or to a documented manual test, including manual tests for PWA installation and offline behaviour on each supported browser.

8. THE Intake_System SHALL use only free or open-source technologies for this feature and SHALL call no paid third-party API.

9. THE project documentation SHALL report only test results that a test run produced and SHALL make no claim of a working feature that a test run or a documented manual test has not shown.

10. THE project SHALL contain automated tests showing that a Backup_File with an ID_Conflict, a failed structural check, or a Strong_Identifier_Pattern match is refused with nothing stored, and that the Core_Operations run against the Local_Store with no network request to an application server.

11. THE project SHALL contain automated tests of CSV_Export for negative Field_Contributions and other negative numbers written as Numeric_Cells, formula-like text in Text_Cells, Text_Cells that begin with whitespace or control characters before "=", "+", "-", or "@", number-like text in Text_Columns, embedded double quotation marks, embedded commas, embedded line breaks, and a Numeric_Column value that fails Numeric_Validation.

12. THE project SHALL contain automated tests showing that, with two simulated Browser_Tabs, only one Browser_Tab becomes the Writer_Tab, a Stale_Write is refused with nothing stored, an Interrupted_Operation leaves no partial data, a Browser_Tab without a confirmed Writer_Lock becomes a Read_Only_Tab, and no committed Import_Batch, Screening_Run, or Decision_Entry is overwritten or lost.

13. THE project SHALL contain a documented manual test, for each supported browser, of the Site_Data_Removal instructions and of opening the PWA in two Browser_Tabs at the same time.



### Requirement 18: Local data export and backup



**User Story:** As a reviewing physician, I want to save a copy of my synthetic demonstration records and review decisions to a file, so that I do not lose my work if the browser data is removed and so that I can move it to another device.



#### Acceptance Criteria



1. WHEN the user starts a Local_Backup, THE Intake_System SHALL create one Backup_File containing every Synthetic_Case with its Record_ID and Batch_Provenance, every Import_Batch, every Screening_Run record, the Candidate_Pairs and Pair_Explanations of every stored Screening_Run, every stored Screening_Configuration with its Configuration_Version, and the complete Decision_History.

2. THE Backup_File SHALL hold Source_Data, Rule_Output, Review_Dispositions, AI_Suggestions, and Human_Decisions in separately labelled sections.

3. THE Backup_File SHALL include the backup format version, the export timestamp as UTC in ISO 8601 format, the application version, the number of items in each section, a content checksum, and the statement "Synthetic demonstration data only. Not a regulatory record."

4. THE Intake_System SHALL create a Local_Backup or a CSV_Export only when the user starts the export, and SHALL save the file only to the user's device through the browser's download function.

5. WHILE in the Offline_State, THE Intake_System SHALL provide Local_Backup and CSV_Export.

6. WHEN the user starts a Local_Backup or a CSV_Export, THE Privacy_Screener SHALL screen every text value in the export under the same rules as the intake feature before the file is created.

7. IF the Privacy_Screener matches a Strong_Identifier_Pattern during an export, THEN THE Intake_System SHALL create no file and SHALL show only the field name, the Record_ID or Decision_Entry_ID, and the pattern category.

8. THE Intake_System SHALL name each export file with the application short name, the export type, and the UTC export timestamp, and SHALL include no Case_Reference and no Case_File name in the file name.

9. WHEN a Local_Backup or a CSV_Export is created, THE Intake_System SHALL leave every item in the Local_Store unchanged.

10. WHEN the user starts a CSV_Export, THE Intake_System SHALL create a CSV file of the Candidate_List or of the Decision_History, with one header row and one row per Candidate_Pair or Decision_Entry.

11. THE Intake_System SHALL create every CSV_Export with the Type_Aware_Serializer, using the CSV_Column_Type declared for each column in the documented column list.

12. FOR ALL Text_Cells, the cell content after the opening quotation mark SHALL begin with neither a tab character nor a carriage return, and SHALL have as its first character after any leading whitespace or control characters none of "=", "+", "-", or "@" (CSV formula neutralization invariant).

13. THE Intake_System SHALL show before every export, and include in every export file, a statement that the file contains synthetic demonstration data only, is not encrypted, is not a regulatory-compliant audit trail, and must not be used to store real patient information.

14. THE Intake_System SHALL document the Backup_File format, the CSV_Export columns with the CSV_Column_Type of each column, the Type_Aware_Serializer, the numeric pattern used by Numeric_Validation, the Formula_Neutralization rule, that the content checksum detects accidental file damage only and does not prove that a file is unaltered, and that a CSV_Export is for viewing only and cannot be restored.

15. THE Type_Aware_Serializer SHALL apply Formula_Neutralization to every Text_Cell, SHALL enclose every Text_Cell in double quotation marks, SHALL double every internal double quotation mark, and SHALL keep embedded commas, line feeds, and carriage returns inside the quoted Text_Cell, following the quoting conventions of RFC 4180.

16. THE Type_Aware_Serializer SHALL write every user-supplied or imported text value, including Source_Data, Case_References, Fictional_Reviewer_Identities, rationale texts, and restored text, as a Text_Cell, including text that looks like a number.

17. THE Type_Aware_Serializer SHALL write each Numeric_Cell without quotation marks and without Formula_Neutralization, in the documented numeric pattern, including negative Field_Contributions such as -15.

18. IF a value for a Numeric_Column fails Numeric_Validation, THEN THE Intake_System SHALL create no file and SHALL show the column name and the Record_ID, Pair_Key, or Decision_Entry_ID of the affected row.

19. FOR ALL Numeric_Cells, reading the cell as a number SHALL give the same number as the application value that was exported (CSV numeric fidelity property).

20. FOR ALL CSV_Exports, parsing the file with an RFC 4180 parser SHALL give one header row and one row per exported item, each with the documented number of columns, and each parsed Text_Cell SHALL equal the original text value, with only the Formula_Neutralization apostrophe added where the rule applied (CSV round-trip property).



### Requirement 19: Restore from a local backup



**User Story:** As a reviewing physician, I want to restore my synthetic records and review decisions from a backup file without risk of losing or changing what is already stored, so that recovery never damages existing work.



#### Acceptance Criteria



1. WHEN the user selects a file for Backup_Restore, THE Backup_Validator SHALL check the file size against the documented limit, the backup format version, the presence of every required section, the content checksum, the type and format of every field, the format of every Record_ID, Batch_ID, Screening_Run_ID, Configuration_Version, and Decision_Entry_ID, and the item counts, before any content is stored.

2. IF the Backup_Validator finds a problem in a Backup_File, THEN THE Intake_System SHALL store nothing from that file and SHALL show each problem in a plain-language message.

3. WHEN a Backup_File passes the Backup_Validator, THE Privacy_Screener SHALL screen every text value in the file under the same rules as the intake feature before any content is stored.

4. IF the Privacy_Screener matches a Strong_Identifier_Pattern in a Backup_File, THEN THE Intake_System SHALL store nothing from that file and SHALL show only the field name, the item identifier, and the pattern category.

5. THE Intake_System SHALL treat every restored text value as untrusted input and SHALL display restored text escaped as text.

6. WHEN a Backup_File passes the Backup_Validator and the Privacy_Screener, THE Intake_System SHALL show a Restore_Preview and SHALL store nothing until the user confirms the Backup_Restore.

7. IF a Backup_File contains at least one ID_Conflict, THEN THE Intake_System SHALL store nothing from that file and SHALL list each conflicting identifier and its item type.

8. IF a Backup_File contains a Decision_Entry or Candidate_Pair that refers to a Record_ID present in neither the Backup_File nor the Local_Store, THEN THE Intake_System SHALL store nothing from that file and SHALL list each missing Record_ID.

9. WHEN the user confirms a Backup_Restore, THE Intake_System SHALL add to the Local_Store only the items whose identifiers are absent from the Local_Store, keeping each restored Record_ID, Batch_ID, Batch_Provenance, Screening_Run_ID, Configuration_Version, Decision_Entry_ID, and timestamp unchanged.

10. WHEN a Backup_File item has the same identifier and identical content as a Local_Store item, THE Intake_System SHALL leave the Local_Store item unchanged and SHALL report the item as already present.

11. THE Intake_System SHALL leave every item already in the Local_Store unchanged by a Backup_Restore, with no overwrite, merge, or deletion. (In the additive mode; see Amendment R-1 for the separately chosen replacement mode.)

12. WHEN a Backup_Restore adds Decision_Entries, THE Intake_System SHALL append the restored Decision_Entries to the Decision_History and SHALL determine each Current_Disposition under Requirement 11, criterion 5, from the combined Decision_History.

13. WHEN a Backup_Restore adds a Screening_Configuration whose Configuration_Version differs from the Screening_Configuration in use, THE Intake_System SHALL keep the Screening_Configuration in use and SHALL store the restored Screening_Configuration for reference only.

14. WHEN a Backup_Restore adds at least one Synthetic_Case to a Local_Store that already held Synthetic_Cases, THE Intake_System SHALL state that restored and existing records have not been compared with each other and SHALL offer to start a full Screening_Run.

15. IF a Backup_Restore fails before completion, THEN THE Intake_System SHALL store nothing from that Backup_Restore, SHALL keep the earlier Local_Store contents unchanged, and SHALL show a plain-language failure message.

16. WHILE in the Offline_State, THE Intake_System SHALL provide Backup_Restore.

17. FOR ALL Local_Store contents, creating a Local_Backup and restoring the Backup_File into an empty Local_Store SHALL produce Local_Store contents equivalent to the original, with identical identifiers, timestamps, and Decision_History order (backup round-trip property).

18. FOR ALL valid Backup_Files, restoring the same Backup_File a second time SHALL add no items (restore idempotence property).

19. FOR ALL Local_Store contents and valid Backup_Files, every item present before a Backup_Restore SHALL be present and unchanged after the Backup_Restore (restore non-overwrite invariant).



### Amendment R-1 (owner-authorised): Replace local demonstration dataset from backup

This amendment was authorised by the project owner after a demonstration in which an accidental repeated import could not be undone (see docs/restore-replace.md). It adds a second, separately chosen restore mode. "Add missing records from backup" remains the restore of criteria 1 to 15 above, unchanged.

1. THE Intake_System SHALL offer two separately labelled restore modes, "Add missing records from backup" and "Replace local demonstration dataset from backup", SHALL preselect neither, SHALL never choose replacement automatically, and SHALL show the consequences of both modes before a file is checked.
2. WHEN the user checks a Backup_File in the additive mode, THE Intake_System SHALL show the items stored now and the items that would be added, and SHALL state that the additive mode cannot remove accidental imports.
3. WHEN the user checks a Backup_File in the replacement mode, THE Backup_Validator SHALL apply every check of criteria 1 to 4 and 8 with all references resolved inside the Backup_File alone, SHALL refuse a Backup_File without at least one Import_Batch and one Synthetic_Case, and THE Intake_System SHALL change nothing when any check fails.
4. WHEN a Backup_File passes the replacement check, THE Intake_System SHALL show the case and Import_Batch counts stored now and in the file, the counts of all ten item types, and a statement that all current local demonstration data, including the Decision_History, will be replaced by the dataset in the file.
5. THE Intake_System SHALL replace the local dataset only after the user has chosen the replacement mode and typed the word REPLACE, only in the Writer_Tab, and only when the Store_Revision still equals the revision of the preview.
6. WHEN a replacement is confirmed, THE Intake_System SHALL empty the ten backed-up stores and store every item of the Backup_File unchanged in one transaction, so that either the complete replacement is stored or nothing changes, and SHALL keep every operation marker and add a marker for the replacement.
7. Cancelling, changing the mode, or choosing another file SHALL end the replacement preview without any read or write.

Effect on other criteria: Requirement 15, criterion 19 (ADS-15.19) still forbids any function that removes stored data without storing a replacement; the replacement of this amendment always stores a complete validated dataset in the same transaction and is not a "Delete all", although any valid Backup_File, whatever its size, replaces everything that is stored. Criterion 11 of this requirement (ADS-19.11) applies to the additive mode. The append-only rule of Requirement 11 applies to every ordinary workflow; a replacement exchanges the whole Decision_History for the Decision_History in the Backup_File, and no function edits or deletes individual Decision_Entries. The Local_Store and the Decision_History remain not a regulatory-compliant audit trail.

### Requirement 20: Multiple browser tabs and safe local writes



**User Story:** As a reviewing physician who may open the application in more than one tab or window, I want only one tab at a time to change my data and every change to be saved completely or not at all, so that no import, screening result, or review decision is silently overwritten or lost.



#### Acceptance Criteria



1. THE PWA SHALL allow at most one Writer_Tab at a time for one Local_Store.

2. WHERE the browser supports the Web Locks API, THE PWA SHALL use the Web Locks API as the preferred mechanism for granting the Writer_Lock to one Browser_Tab.

3. WHERE the browser supports the BroadcastChannel API, THE PWA SHALL use the BroadcastChannel API as the preferred mechanism for telling other Browser_Tabs that a Write_Operation has committed, so that those Browser_Tabs reload the changed data.

4. IF the PWA cannot confirm that a Browser_Tab holds the Writer_Lock, including when the Web Locks API is unavailable or a lock request fails, THEN THE PWA SHALL treat that Browser_Tab as a Read_Only_Tab and SHALL show a message stating that editing is unavailable in this tab because exclusive access could not be confirmed.

5. WHILE a Browser_Tab is a Read_Only_Tab, THE PWA SHALL show the text status "Read-only in this tab", SHALL keep the case list, case detail view, Candidate_List, Comparison_View, Decision_History, Local_Backup, and CSV_Export available, and SHALL disable every Write_Operation control with a text reason.

6. WHEN the Writer_Tab closes or releases the Writer_Lock, THE PWA SHALL offer each Read_Only_Tab the option to become the Writer_Tab, and SHALL reload the current Local_Store contents in that Browser_Tab before the Browser_Tab performs a Write_Operation.

7. THE PWA SHALL commit every Write_Operation as an Atomic_Write, so that an import stores the whole Import_Batch or nothing, a Screening_Run stores the complete run with all its Candidate_Pairs or nothing, a Review_Disposition stores one complete Decision_Entry or nothing, and a Backup_Restore stores every confirmed item or nothing.

8. WHEN a Write_Operation is ready to commit, THE PWA SHALL compare, within the same storage transaction, the Store_Revision read when the operation started with the current Store_Revision.

9. IF a Write_Operation is a Stale_Write, THEN THE PWA SHALL store nothing of that Write_Operation, SHALL keep the Local_Store contents unchanged, SHALL show a plain-language message stating that the stored data changed elsewhere and that the operation was not saved, and SHALL offer to reload the data and repeat the operation.

10. IF a Review_Disposition submission is refused as a Stale_Write, THEN THE PWA SHALL keep the entered disposition value, Fictional_Reviewer_Identity, and rationale text in the form, unsaved, so that the user can review the reloaded evidence and submit again.

11. THE PWA SHALL perform every Write_Operation by adding new items or new versions, so that no Write_Operation overwrites or deletes an Import_Batch, Synthetic_Case, Screening_Run, Candidate_Pair, or Decision_Entry stored by an earlier Write_Operation.

12. IF an Interrupted_Operation occurs, THEN THE PWA SHALL show no partial data of that Write_Operation in any Browser_Tab.

13. WHEN the PWA opens after an Interrupted_Operation, THE PWA SHALL show a plain-language message naming the type of operation that was not saved and its start time, and stating that none of its data was stored.

14. FOR ALL sequences of Write_Operations started from two Browser_Tabs in any order, every Import_Batch, Screening_Run, Candidate_Pair, and Decision_Entry committed earlier SHALL remain present and unchanged after each later commit (no-lost-write invariant).

15. WHEN the user opens the PWA in a second Browser_Tab while another Browser_Tab is the Writer_Tab, THE PWA SHALL keep the existing Writer_Tab as the Writer_Tab and SHALL open the second Browser_Tab as a Read_Only_Tab.

16. WHILE in the Offline_State, THE PWA SHALL apply the Writer_Lock, Atomic_Write, and Stale_Write rules of this requirement in the same way as with a connection.

17. THE Intake_System SHALL document the multi-tab behaviour, the preferred coordination mechanisms, the read-only fallback, that the Web Locks API and the BroadcastChannel API are not guaranteed in every browser or browser version, and that the multi-tab protections apply only to Browser_Tabs of one browser profile on one device.



## Out of Scope and Assumptions



### Out of Scope



- Automatic merging, linking, deletion, or suppression of cases.

- Grouping records into duplicate clusters across several pairs.

- MedDRA coding, synonym lists, brand-to-ingredient mapping, or any external terminology.

- AI-generated summaries, AI suggestions, or calls to AI services.

- Final medical assessment or physician adjudication.

- Aggregate safety signal detection or case prioritization.

- Editing the Screening_Configuration through the user interface.

- Synchronisation of data between devices, browsers, browser profiles, or users, and any cloud storage of data.

- An application server or paid backend service for Core_Operations.

- Automatic or scheduled backups, encrypted Backup_Files, and restore from a CSV_Export. User-started Local_Backup, CSV_Export, and Backup_Restore are in scope under Requirements 18 and 19.

- User accounts, authentication, and real reviewer identities.

- Regulatory audit-trail or electronic-signature features.

- An application-level "Delete all" or data-clearing function. Removal of all local data uses Site_Data_Removal in the browser (Requirement 15).

- Simultaneous editing from more than one Browser_Tab, and coordination of writes between different browsers, browser profiles, or devices. One Writer_Tab at a time is in scope under Requirement 20.



### Assumptions Needing Scientific-Lead Sign-Off



The following are demonstration defaults or design assumptions. None is a regulatory requirement, and none has been validated.



1. **Signal weights and penalties.** Every Signal_Weight and Conflict_Penalty is a demonstration default. The defaults are expected to give patient, product, event, and date signals more weight than narrative and reporter context. The design phase will propose numbers for review.

2. **Band thresholds and labels.** The number of Similarity_Bands, their labels, the Band_Thresholds, and the Reporting_Threshold are demonstration defaults. They have not been calibrated against any reference dataset.

3. **Critical conflicts.** The default Critical_Conflict_Rules are expected to cover a conflict in patient sex and a conflict in patient age group beyond adjacent groups. Which signals count as critical is a scientific decision for the lead. A critical Conflict is configurable evidence. It can lower the score and cap the Similarity_Band, but it never removes a pair from the Candidate_List. Under Conflict_Retention, the same applies to a Conflict on any Comparison_Signal, critical or not: list eligibility is judged on the Pre_Penalty_Score, while the shown Similarity_Score and Similarity_Band reflect the Conflict_Penalties and caps. This keeps a pair visible to a reviewer when one of the conflicting values may have been recorded differently, so that the reviewer, not the rule, judges the conflict.

4. **Age groups.** The age groups used to derive patient age group are invented for this prototype and are not taken from a regulatory or clinical standard.

5. **Date tolerance.** The number of days within which two complete dates count as an Approximate_Match is a demonstration default.

6. **Case reference signal.** Only the Case_Reference stored by the intake feature is compared. The intake data model holds no other sender or authority reference numbers, so none are compared.

7. **Missing data.** Blank values, Explicit_Unknown_Values, redacted values, and non-comparable values contribute zero points. Their effect is shown through Evidence_Coverage and the Limited_Information_Flag rather than through the score. Missing information neither proves nor disproves that two records are duplicates.

8. **Exhaustive comparison.** All pairs are compared, up to a documented record limit, to avoid silently missed pairs. The limit will be set in design to suit the demonstration dataset and mobile devices.

9. **Architecture (scientific lead decision: local-first).** The application is a local-first, installable Progressive Web App. Core_Operations, including Case_File import and deterministic validation, run in the browser and store data in the Local_Store (IndexedDB). A Service_Worker keeps the application files for offline use. No application server or paid backend is required for Core_Operations. A static web host may serve the application files for the first download and for updates.

10. **Rationale required.** A rationale text is required for every Review_Disposition so that each judgment is explained. The scientific lead may relax this.

11. **Import batch extension.** Batch_Provenance (Requirement 1) extends the intake feature's stored data without changing any intake requirement. Records stored before this extension show "Batch unknown".

12. **Supported browsers.** The browser list in Requirement 14 is a demonstration target and will be confirmed by manual testing.

13. **No claims.** This document cites no regulation and makes no validation claim.

14. **Intake specification architecture.** The approved intake specification (`.kiro/specs/synthetic-safety-case-intake/requirements.md`) is unchanged by this amendment and may use wording that assumes server-side storage or processing. Under the local-first decision, import, privacy screening, and validation run locally in the browser. Any difference between this document and the intake specification's architecture wording will be reconciled at the design stage, with review by the scientific lead.

15. **Browser storage limits.** Browsers set their own storage quotas and may refuse Persistent_Storage. Data in a private browsing window is normally removed when the window closes. The documented record limit and backup file size limit will be set in design to fit these limits on mobile devices.

16. **Identifier uniqueness across devices.** Restoring a Backup_File from another device relies on Record_IDs, Batch_IDs, Screening_Run_IDs, and Decision_Entry_IDs being generated so that collisions between devices are very unlikely. The design phase will propose the identifier scheme. Any collision with different content is refused as an ID_Conflict.

17. **Backup and CSV formats.** The Backup_File format and the CSV_Export columns are demonstration choices. They follow no regulatory exchange standard. CSV quoting follows the general conventions of RFC 4180, a technical file-format note, not a regulatory standard. Spreadsheet programs differ in how they open CSV files, so Formula_Neutralization reduces, but cannot remove for every program, the risk of a cell being run as a formula.

18. **Data removal.** The application deliberately has no "Delete all" function, so that the append-only Decision_History cannot be erased from inside the application. Browser menus for removing site data differ between browsers and versions, so the documentation gives general guidance and names only steps confirmed by manual testing.

19. **Multiple tabs.** The Web Locks API and the BroadcastChannel API are the preferred coordination mechanisms, but support is not guaranteed in every browser or version. Where exclusive access cannot be confirmed, the application chooses safety over convenience and makes the tab read-only. The Store_Revision check is a second safeguard against Stale_Writes.

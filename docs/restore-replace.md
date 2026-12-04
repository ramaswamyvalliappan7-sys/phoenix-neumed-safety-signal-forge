# Restore modes and the replacement of the local dataset

Status: implemented, owner-authorised (project owner instruction, recovery workflow request).
Scope: the Restore panel on the **Local data** page, `src/services/restore-service.ts`,
`src/services/backup-restore-checker.ts`, and `runWrite('backup-replace')` in
`src/storage/run-write.ts`.

## Why

In a real demonstration, one browser profile held 20 synthetic cases in 3 import batches because one
file had been imported twice. A second, private profile held the intended 18 cases in 2 batches with
validation, screening, and review history, and a Local_Backup of it was made. The original restore
only adds items whose identifiers are not stored yet. Restoring that backup into the first profile
would have kept the accidental import and placed both datasets side by side (38 cases in 5 batches).
There was no way inside the application to return to exactly the backed-up dataset.

## The two restore modes

The user must choose one mode. No mode is preselected and replacement is never chosen
automatically. Both options show their consequences side by side before a file is checked.

|                                 | Add missing records from backup                                    | Replace local demonstration dataset from backup                                                                                   |
| ------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Records stored now              | Kept unchanged, including an accidental import                     | All removed                                                                                                                       |
| Records in the file             | Items whose identifiers are not stored yet are added               | Every item is stored, unchanged                                                                                                   |
| Decision_History stored now     | Kept; restored entries are appended                                | Replaced by the Decision_History in the file                                                                                      |
| Can remove an accidental import | No                                                                 | Yes, by returning to the backed-up dataset                                                                                        |
| Preview                         | Stored now, new, and already present counts for the ten item types | Stored now (will be removed) and in the file (will be stored) for the ten item types, with the case and batch counts as sentences |
| Confirmation                    | Confirm restore                                                    | Typing the word REPLACE, then Replace local data now                                                                              |
| Write                           | `runWrite('backup-restore')`, add only                             | `runWrite('backup-replace')`, one transaction                                                                                     |

Both modes keep every identifier, timestamp, relationship, and decision entry of the file exactly
as it is. Neither mode merges or deduplicates case records, and neither changes clinical content.

## What the replacement checks before anything changes

`checkReplacement` runs the same Backup_Validator stages as the additive check: size, JSON, strict
schema, format version, checksum, counts, references, and privacy screening (any strong or weak
match refuses the whole file). The difference is that the file is checked against an empty index
that carries the real Store_Revision. A replacement keeps nothing that is stored, so every
reference in the file (cases, screening runs, configurations, import reports) must resolve inside
the file itself. A file without at least one import batch and one case is refused, so a replacement
can never leave the Local_Store empty. It does not limit the size of the dataset: any file that passes
every check, even one with a single batch and a single case, replaces all stored data. The checksum
detects accidental damage only, and anyone who edits a file can recompute it, so the panel tells the
user to replace only from a backup file made with this application. The counts of what is stored now come from the same single
read-only snapshot as the Store_Revision, so the preview describes exactly the data that a
confirmation would replace. Checking reads only. It needs no writer lock and writes no marker.

## How the replacement is made failure-safe

The replacement is not "delete all, then restore". It is one IndexedDB `readwrite` transaction (T2
of `runWrite`) that:

1. re-reads the Store_Revision and aborts if it differs from the revision of the preview (a
   Stale_Write: another write happened since the user saw the counts);
2. empties the ten backed-up data stores (`clear()` on each);
3. adds every item of the verified file with the existing add-only repository functions;
4. sets the operation marker to `committed` and increments the Store_Revision.

IndexedDB commits all requests of a transaction together or none of them. Any failure (a refused
item, a quota error, an abort, a closed tab, a crash before commit) leaves the earlier data exactly
as it was. There is never an empty or partly replaced Local_Store. Screening configurations are
re-verified before the transaction opens. No clock, hashing, or other non-database work runs while
it is open.

Guards in `runWrite` itself, independent of the service:

- `backup-replace` requires the caller's expected Store_Revision; without it nothing starts and no
  marker is written.
- `backup-replace` requires at least one import batch and one case in the prepared write.
- `clear()` exists once in `src/storage`, in a private helper that only T2 calls for
  `backup-replace`. Source tests pin this. No exported function empties, deletes, or edits stored
  items, and the `meta`, `operations`, `aiSuggestions`, and `humanDecisions` stores are never emptied.
- The writer role is checked before the first transaction and again immediately before T2.

Verified by `tests/integration/restore-replace.test.ts`, including injected quota errors, aborts,
and constraint errors at the first, middle, and last added item and while emptying stores. Every
case leaves the earlier data identical at the record level, with an unchanged Store_Revision, and a
retry then replaces fully. fake-indexeddb was also checked directly to roll back `clear()` on abort.
In real browsers this rests on the IndexedDB transaction guarantee. The application cannot control
when committed data reaches the device's physical storage (design 8.2).

## Cancellation

**Cancel**, a change of mode, or a new file ends the pending preview without any read or write.
A confirmation is then refused. The typed word must be exactly `REPLACE` (case-sensitive, no
spaces), and the service checks it again. An additive confirmation can never confirm a
replacement preview, and the reverse.

## Conflict with the earlier requirements, and how it is resolved

The earlier contract said:

- ADS-15.19: no application-level "Delete all" function or other function that removes all stored data;
- ADS-19.11: a Backup_Restore leaves every stored item unchanged, with no overwrite, merge, or deletion;
- Requirement 11: the Decision_History is append-only.

The replacement removes the stored dataset, so it conflicts with the literal text of these
criteria. The project owner authorised it as a distinct recovery operation. The requirements now
carry an amendment (see `requirements.md`, Amendment R-1), and the resolution is:

- **No "Delete all".** The application still has no function that removes stored data without
  storing a replacement. A replacement always stores a complete dataset from a fully validated
  backup with at least one case, in the same transaction. Removing all data remains possible only
  through Site_Data_Removal in the browser. A valid backup file of any size still replaces everything
  that is stored, which is why the mode needs its own explicit choice, a preview with counts, and the
  typed word REPLACE.
- **Additive restore is unchanged.** ADS-19.9 to ADS-19.15 still apply in full to "Add missing
  records from backup".
- **Decision_History.** No function edits or deletes individual Decision_Entries, and the append-only
  rule still holds for every ordinary workflow. A replacement exchanges the whole Decision_History
  for the Decision_History in the backup. The backup's decision entries keep their identifiers,
  timestamps, reviewers, rationales, and dispositions.

## Implications for local history continuity

After a replacement, the earlier Decision_History is no longer stored in this browser. It
survives only in a Local_Backup made before the replacement, so the panel recommends making one
first. The application keeps every earlier operation marker and adds one committed
`backup-replace` marker with its start and end time. This is a local technical note that a
replacement happened, not an audit trail. The Local_Store and the Decision_History are not a
regulatory-compliant audit trail, and nothing here makes them one.

## Not changed

Files on disk, other browser databases, other sites' data, and external services are never
touched. Nothing is sent anywhere. The backup format (version 1), the additive restore, the
repeated-import warning, and the import history are unchanged. After a replacement, importing a
file whose cases are already in the restored dataset is warned about as before.

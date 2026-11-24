// Lint fixture: when linted as a file inside src/core, every marked line must be an error.
// Excluded from normal linting and type checks.
import { openRepository } from '../storage/repositories'; // forbidden: storage
import { copy } from '../ui/copy'; // forbidden: UI
import { ImportService } from '../services/import-service'; // forbidden: services
import { openDB } from 'idb'; // forbidden: IndexedDB wrapper
import { useState } from 'react'; // forbidden: UI framework
import { readFileSync } from 'node:fs'; // forbidden: runtime API

export function impure() {
  const store = window.localStorage; // forbidden: browser global
  const now = Date.now(); // forbidden: clock
  const later = new Date(); // forbidden: clock
  const id = Math.random(); // forbidden: randomness
  return [
    openRepository,
    copy,
    ImportService,
    openDB,
    useState,
    readFileSync,
    store,
    now,
    later,
    id,
  ];
}

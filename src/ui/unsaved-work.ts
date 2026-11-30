// Unsaved work (task 18.1 correction; ADS-20.10). A form that holds entries that are not saved
// registers itself here while its own React state is dirty. A reload of the views (after a
// change in another tab, or when editing is handed over to this tab) removes that state, so
// the interface asks first and never discards it silently.
//
// Forms register from their real state (selected disposition, reviewer identity, rationale,
// comment fields, accepted redactions), not from what the page happens to show. The text-area
// check of hasUnsavedText stays as a safety net for any other free-text box.
import { useEffect } from 'react';
import { hasUnsavedText } from './data-refresh.ts';

const dirtyForms = new Set<symbol>();

/** True while at least one form holds entries that are not saved. */
export function hasUnsavedWork(root: ParentNode = document): boolean {
  return dirtyForms.size > 0 || hasUnsavedText(root);
}

/**
 * Call from a form with `dirty` computed from all of its own state. While `dirty` is true the
 * form counts as unsaved work; it is removed when the form is clean or unmounted.
 */
export function useUnsavedWork(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return undefined;
    const token = Symbol('unsaved-form');
    dirtyForms.add(token);
    return () => {
      dirtyForms.delete(token);
    };
  }, [dirty]);
}

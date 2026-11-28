import { createContext, useContext } from 'react';

// Announcements for the application's one polite live region, the status bar (design 12.3
// item 2, 12.6; INT-9.6; task 11.2). A page calls announce() with a privacy-neutral text
// built from the copy module and numbers only; the status bar shows it. Each call gets a
// new id, so the same text announced twice is rendered as a new node and read again.

export interface Announcement {
  id: number;
  text: string;
}

export type Announce = (text: string) => void;

const AnnouncerContext = createContext<Announce>(() => undefined);

export const AnnouncerProvider = AnnouncerContext.Provider;

/** The announce function of the application shell (a no-op outside the shell). */
export function useAnnounce(): Announce {
  return useContext(AnnouncerContext);
}
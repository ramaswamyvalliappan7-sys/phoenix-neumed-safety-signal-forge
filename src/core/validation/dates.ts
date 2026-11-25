// Date reading and day ranges for the validation rules (task 4.1; design 4;
// INT-3.3, INT-6.9, INT-6.10).
//
// Pure. A date is read with the same reader as the intake normalization
// (readIsoDate: YYYY, YYYY-MM, or YYYY-MM-DD; real calendar dates only; year 0000
// refused). Each readable date is turned into the earliest and latest possible
// day of the stated period, counted as whole days from 1970-01-01. The day count
// is computed arithmetically for the proleptic Gregorian calendar, so it is the
// same on every device and does not depend on the JavaScript Date object (which
// maps the years 0 to 99 to 1900 to 1999).

import { readIsoDate } from '../intake/normalize.ts';

export type DatePrecision = 'year' | 'month' | 'day';

export interface DateRange {
  /** The trimmed date text, for example "2026-03" (digits and hyphens only). */
  readonly text: string;
  readonly precision: DatePrecision;
  /** Earliest possible day, in days since 1970-01-01. */
  readonly earliest: number;
  /** Latest possible day, in days since 1970-01-01. */
  readonly latest: number;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Days from 1970-01-01 to the given proleptic Gregorian date (negative before 1970). */
export function dayNumber(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const shiftedMonth = (month + 9) % 12; // March = 0
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** Reads a date as a day range, or returns null when it is not a readable date. */
export function readDateRange(text: string): DateRange | null {
  const read = readIsoDate(text);
  if (read === null) return null;
  const parts = read.iso.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1];
  const day = parts[2];
  if (month === undefined) {
    return {
      text: read.iso,
      precision: 'year',
      earliest: dayNumber(year, 1, 1),
      latest: dayNumber(year, 12, 31),
    };
  }
  if (day === undefined) {
    return {
      text: read.iso,
      precision: 'month',
      earliest: dayNumber(year, month, 1),
      latest: dayNumber(year, month, daysInMonth(year, month)),
    };
  }
  const exact = dayNumber(year, month, day);
  return { text: read.iso, precision: 'day', earliest: exact, latest: exact };
}

/**
 * True only when `a` is earlier than `b` for every possible day of both periods,
 * that is, when the latest possible day of `a` is before the earliest possible
 * day of `b` (design 4).
 */
export function isEarlierForEveryDay(a: DateRange, b: DateRange): boolean {
  return a.latest < b.earliest;
}

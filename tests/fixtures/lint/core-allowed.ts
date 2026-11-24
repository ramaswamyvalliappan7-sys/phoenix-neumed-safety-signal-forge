// Lint fixture: a pure core module. When linted inside src/core it must report no errors,
// which shows the boundary rules do not block legitimate core code.
import { z } from 'zod';
import { helper } from './text/helper';

const Schema = z.object({ value: z.string() });

export function normalize(input: unknown, timestamp: string): string {
  const parsed = Schema.parse(input);
  return `${helper(parsed.value)} at ${new Date(timestamp).toISOString()}`;
}

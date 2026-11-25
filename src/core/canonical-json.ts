// Canonical JSON text (design 1a and 6): object keys sorted by JavaScript string
// comparison (UTF-16 code units, not locale), no whitespace, arrays in their
// given order. Used to compute content identifiers such as the
// Severity_Configuration identifier (task 4.1).
//
// Pure. Only plain JSON values are accepted: strings, finite numbers, booleans,
// null, arrays, and plain objects. Anything else (undefined, functions, symbols,
// bigint, NaN, Infinity, class instances) is refused, so that two different
// inputs can never produce the same text by losing information. Error messages
// never include the value.

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function write(value: unknown, path: string): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new TypeError(`canonicalJson: the number at ${path} is not finite.`);
      }
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((item, index) => write(item, `${path}[${index}]`)).join(',')}]`;
      }
      if (!isPlainObject(value)) {
        throw new TypeError(`canonicalJson: the value at ${path} is not a plain object.`);
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${write(record[key], `${path}.<key>`)}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonicalJson: the value at ${path} is not a JSON value.`);
  }
}

/** Returns the canonical JSON text of a plain JSON value. */
export function canonicalJson(value: unknown): string {
  return write(value, '$');
}

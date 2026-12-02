import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

// Imported and restored text must be rendered only as text (INT-1.6, ADS-19.5).
const noRawHtml = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'dangerouslySetInnerHTML is forbidden. Render text as React text nodes (INT-1.6).',
  },
  {
    selector:
      "Property[key.name='dangerouslySetInnerHTML'], Property[key.value='dangerouslySetInnerHTML']",
    message: 'dangerouslySetInnerHTML is forbidden. Render text as React text nodes (INT-1.6).',
  },
  {
    selector: 'AssignmentExpression > MemberExpression[property.name=/^(innerHTML|outerHTML)$/]',
    message:
      'Assigning innerHTML or outerHTML is forbidden. Render text as React text nodes (INT-1.6).',
  },
];

// The deterministic core takes plain data and returns plain data (design, Layers).
// It must not import storage, UI, services, or browser-bound code, and must not read
// the clock or generate random values itself; these are injected.
const coreBoundaryMessage =
  'src/core must stay pure: no storage, UI, services, coordination, workers, PWA, or browser APIs (design, Layers).';

const browserGlobalsForbiddenInCore = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'self',
  'globalThis',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'crypto',
  'BroadcastChannel',
  'Worker',
  'performance',
  'setTimeout',
  'setInterval',
].map((name) => ({ name, message: coreBoundaryMessage }));

export default tseslint.config(
  {
    ignores: ['dist/', 'coverage/', 'node_modules/', 'tests/fixtures/lint/'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['tests/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['*.{js,mjs,ts}', 'scripts/**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...noRawHtml],
    },
  },
  {
    files: ['src/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(storage|ui|services|coordination|workers|pwa)(/|$)',
              message: coreBoundaryMessage,
            },
            {
              regex: '^(react|react-dom|react-router|idb|fake-indexeddb)(/|$)',
              message: coreBoundaryMessage,
            },
            { regex: '^node:', message: coreBoundaryMessage },
          ],
        },
      ],
      'no-restricted-globals': ['error', ...browserGlobalsForbiddenInCore],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Use the injected Clock in src/core.' },
        {
          object: 'Math',
          property: 'random',
          message: 'Use the injected IdGenerator in src/core.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...noRawHtml,
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Use the injected Clock in src/core.',
        },
      ],
    },
  },
  prettier,
);

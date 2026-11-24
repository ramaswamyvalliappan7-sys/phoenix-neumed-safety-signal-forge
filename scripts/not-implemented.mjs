// Placeholder for npm scripts whose implementation belongs to a later task.
// It always exits with code 1 so that it can never be mistaken for a passing test run.
const [script = 'unknown script', plannedIn = 'a later task'] = process.argv.slice(2);

console.error(
  `NOT IMPLEMENTED: "npm run ${script}" is a placeholder. ` +
    `It is planned in ${plannedIn} of .kiro/specs/advanced-duplicate-screening/tasks.md. ` +
    'No tests or measurements were run.',
);
process.exit(1);

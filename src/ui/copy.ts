// All user-visible text lives in this module so that automated tests can scan it
// for forbidden wording (task 1.3 extends this module and adds the scan).
// Task 1.1 contains only the strings used by the minimal application shell.

export const copy = {
  appName: 'Phoenix Neumed Safety Signal Forge',
  appTagline: 'Pharmacovigilance demonstration prototype',
  skipLink: 'Skip to main content',
  // Persistent top banner, not dismissible (design 12.3; INT-8.1 to INT-8.3).
  syntheticDataBanner:
    'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.',
  bannerLabel: 'Demonstration notice',
  navLabel: 'Main navigation',
  navOverview: 'Overview',
  overviewHeading: 'Overview',
  overviewScaffoldNotice:
    'This is the project scaffold. No intake, validation, or duplicate screening functions are available yet.',
  notFoundHeading: 'Page not found',
  notFoundBody: 'The requested page does not exist in this demonstration.',
  notFoundLink: 'Go to the overview',
  footerText: 'Phoenix Neumed. Demonstration prototype using synthetic data only.',
} as const;

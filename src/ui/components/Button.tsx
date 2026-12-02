import type { ButtonHTMLAttributes } from 'react';

// Button primitive (PNSSF redesign phase 1). Three levels: one filled primary action per page
// region, an outlined secondary action, and a text-styled tertiary action. Every level keeps
// the 44 by 44 CSS pixel touch target and the global 3 px focus outline from styles.css. The
// outline sits 2 px outside the control, on the page or card background, so it stays visible
// next to the green fill. Disabled controls use ink-muted text on the subtle fill (6.67:1) and
// keep a visible boundary; the page should still say why an action is unavailable.

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary';

const BASE =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control border px-4 py-2 text-base font-semibold transition-colors duration-150 ease-standard disabled:cursor-not-allowed disabled:border-line disabled:bg-subtle disabled:text-ink-muted disabled:no-underline';

const VARIANT: Readonly<Record<ButtonVariant, string>> = {
  primary:
    'border-brand-700 bg-brand-700 text-white enabled:hover:border-brand-800 enabled:hover:bg-brand-800 enabled:active:border-brand-900 enabled:active:bg-brand-900',
  secondary:
    'border-brand-700 bg-white text-brand-700 enabled:hover:bg-brand-50 enabled:hover:text-brand-800 enabled:active:bg-brand-100',
  tertiary:
    'border-transparent bg-transparent text-brand-700 underline underline-offset-2 enabled:hover:bg-brand-50 enabled:hover:text-brand-800 enabled:active:bg-brand-100',
};

/**
 * The class list of a button level. Router links that act as buttons (for example "Review
 * comparison") use it so that links and buttons look the same. Link elements have no
 * :enabled state, so plain hover and active classes are added for them.
 */
export function buttonClasses(
  variant: ButtonVariant = 'primary',
  options: { fullWidth?: boolean; link?: boolean } = {},
): string {
  const parts = [BASE, VARIANT[variant]];
  if (options.link === true) parts.push(LINK_STATES[variant]);
  if (options.fullWidth === true) parts.push('w-full');
  return parts.join(' ');
}

const LINK_STATES: Readonly<Record<ButtonVariant, string>> = {
  primary: 'hover:border-brand-800 hover:bg-brand-800 active:border-brand-900 active:bg-brand-900',
  secondary: 'hover:bg-brand-50 hover:text-brand-800 active:bg-brand-100',
  tertiary: 'hover:bg-brand-50 hover:text-brand-800 active:bg-brand-100',
};

export function Button({
  variant = 'primary',
  fullWidth = false,
  type = 'button',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** Full width, for example the main action of a card on a narrow screen. */
  fullWidth?: boolean;
}) {
  const classes = buttonClasses(variant, { fullWidth });
  return (
    <button
      type={type}
      className={className === undefined ? classes : `${classes} ${className}`}
      {...rest}
    />
  );
}

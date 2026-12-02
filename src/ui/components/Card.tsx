import type { HTMLAttributes } from 'react';

// Card primitive (PNSSF redesign phase 1): a white working surface with a 1 px decorative
// border and the 10 px card radius. No shadow: elevation is kept for sticky elements
// (shadow-raised). The element is chosen by the caller so that the document structure stays
// meaningful (a section needs a name, for example through aria-labelledby).

export type CardElement = 'div' | 'section' | 'article' | 'li';

export function cardClasses(options: { padded?: boolean } = {}): string {
  const padding = options.padded === false ? '' : ' p-4 sm:p-6';
  return `min-w-0 rounded-card border border-line bg-white text-ink${padding}`;
}

export function Card({
  as: Element = 'div',
  padded = true,
  className,
  ...rest
}: HTMLAttributes<HTMLElement> & {
  as?: CardElement;
  /** False for cards whose content (a table, for example) sets its own padding. */
  padded?: boolean;
}) {
  const classes = cardClasses({ padded });
  return (
    <Element className={className === undefined ? classes : `${classes} ${className}`} {...rest} />
  );
}

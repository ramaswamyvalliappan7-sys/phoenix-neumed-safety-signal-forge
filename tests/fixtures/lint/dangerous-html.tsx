// Lint fixture: must be reported as an error. Excluded from normal linting and type checks.
import { createElement } from 'react';

export function UnsafeJsx({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

export function UnsafeCreateElement(html: string) {
  return createElement('div', { dangerouslySetInnerHTML: { __html: html } });
}

export function UnsafeAssignment(element: HTMLElement, html: string) {
  element.innerHTML = html;
}

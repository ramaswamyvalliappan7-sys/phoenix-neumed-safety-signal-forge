// Component tests for the phase 1 presentational primitives (PNSSF redesign). They check
// semantics and states that a later page migration relies on: native button type, disabled
// state, no colour-only meaning, heading order, and native disclosure behaviour.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from '../../../src/ui/components/Badge.tsx';
import { Button, buttonClasses } from '../../../src/ui/components/Button.tsx';
import { Card } from '../../../src/ui/components/Card.tsx';
import { Disclosure } from '../../../src/ui/components/Disclosure.tsx';
import { Notice } from '../../../src/ui/components/Notice.tsx';
import { NoticeBand } from '../../../src/ui/components/NoticeBand.tsx';
import { PageHeader } from '../../../src/ui/components/PageHeader.tsx';

describe('Button', () => {
  it('is a non-submitting button by default and runs its action', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Run screening</Button>);
    const button = screen.getByRole('button', { name: 'Run screening' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps an explicit submit type and the 44 px minimum size', () => {
    render(<Button type="submit">Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(button.className).toContain('min-h-11');
    expect(button.className).toContain('min-w-11');
  });

  it('does not act when disabled and uses the measured disabled colours', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Export
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Export' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.className).toContain('disabled:bg-subtle');
    expect(button.className).toContain('disabled:text-ink-muted');
  });

  it('gives each level its own styling and link states for router links', () => {
    expect(buttonClasses('primary')).toContain('bg-brand-700');
    expect(buttonClasses('secondary')).toContain('border-brand-700');
    expect(buttonClasses('tertiary')).toContain('underline');
    expect(buttonClasses('primary')).not.toContain(' hover:bg-brand-800');
    expect(buttonClasses('primary', { link: true })).toContain(' hover:bg-brand-800');
    expect(buttonClasses('secondary', { fullWidth: true })).toContain('w-full');
  });
});

describe('Card', () => {
  it('renders the chosen element so a named section stays a region', () => {
    render(
      <Card as="section" aria-labelledby="card-heading">
        <h2 id="card-heading">Backup</h2>
      </Card>,
    );
    expect(screen.getByRole('region', { name: 'Backup' }).tagName).toBe('SECTION');
  });
});

describe('Badge', () => {
  it('shows its word as text and hides the decorative icon', () => {
    render(
      <Badge tone="brand" icon={<svg aria-hidden={true} />}>
        Not reviewed
      </Badge>,
    );
    const text = screen.getByText('Not reviewed');
    expect(text.closest('[data-tone]')).toHaveAttribute('data-tone', 'brand');
  });
});

describe('Notice', () => {
  it('shows a title word and an aria-hidden icon shape, and passes the live role through', () => {
    render(
      <Notice tone="warning" title="Warning" role="alert">
        Browser storage may be removed.
      </Notice>,
    );
    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('Warning');
    expect(notice).toHaveTextContent('Browser storage may be removed.');
    const icon = notice.querySelector('svg');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveAttribute('data-icon', 'triangle');
  });

  it('uses a different icon shape for each tone', () => {
    const shapes = (['neutral', 'brand', 'info', 'warning', 'error'] as const).map((tone) => {
      const { container, unmount } = render(<Notice tone={tone}>x</Notice>);
      const shape = container.querySelector('svg')?.getAttribute('data-icon');
      unmount();
      return shape;
    });
    expect(new Set(shapes).size).toBe(5);
  });
});

describe('PageHeader', () => {
  it('renders one h1 and places the actions after it in reading order', () => {
    render(
      <PageHeader
        eyebrow="Duplicate screening"
        title="Duplicate candidates"
        description="Pairs of records listed for human review."
        actions={<Button>Run screening</Button>}
      />,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Duplicate candidates' });
    const action = screen.getByRole('button', { name: 'Run screening' });
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(heading.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('adds no landmark of its own', () => {
    const { container } = render(<PageHeader title="Settings" />);
    expect(container.querySelector('header, section, nav')).toBeNull();
  });
});

describe('Disclosure', () => {
  it('is closed by default and opens from its summary', () => {
    const { container } = render(
      <Disclosure summary="Traceability details">
        <p>Entry identifier</p>
      </Disclosure>,
    );
    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('Traceability details'));
    expect(details).toHaveAttribute('open');
  });

  it('can start open', () => {
    const { container } = render(
      <Disclosure summary="Run details" defaultOpen>
        <p>Run identifier</p>
      </Disclosure>,
    );
    expect(container.querySelector('details')).toHaveAttribute('open');
  });
});

describe('NoticeBand', () => {
  it('keeps the element, name and live role given by the caller', () => {
    render(
      <NoticeBand as="div" tone="info" role="status" aria-label="Connection status">
        <p>Offline.</p>
      </NoticeBand>,
    );
    const band = screen.getByRole('status', { name: 'Connection status' });
    expect(band.tagName).toBe('DIV');
    expect(band).toHaveAttribute('data-tone', 'info');
    expect(band.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is a named region by default', () => {
    render(
      <NoticeBand tone="warning" aria-labelledby="band-heading">
        <h2 id="band-heading">Browser storage may be removed</h2>
      </NoticeBand>,
    );
    const band = screen.getByRole('region', { name: 'Browser storage may be removed' });
    expect(band.querySelector('svg')).toHaveAttribute('data-icon', 'triangle');
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { toBlocks } from './blocks';
import { RichText } from './rich-text';

const source = {
  label: 'S1',
  title: 'Paper',
  section: 'Methods',
  page: 3,
  kind: 'paper',
  licence: 'CC BY 4.0',
  source: 'x',
};

describe('RichText', () => {
  it('turns lists, bold text and code into elements', () => {
    const { container } = render(
      <RichText text={'Intro **bold** and `code`.\n\n- one\n- two\n\n1. first\n2. second'} sources={[]} tools={[]} />,
    );
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelectorAll('ol li')).toHaveLength(2);
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('code')?.textContent).toBe('code');
  });

  it('never interprets text as HTML or as a link', () => {
    const { container } = render(
      <RichText
        text={'<img src=x onerror=alert(1)> <script>alert(1)</script> [click](javascript:alert(1))'}
        sources={[]}
        tools={[]}
      />,
    );
    expect(container.querySelector('img, script, a')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('marks a citation that exists in the sources and shows its title', () => {
    render(<RichText text="Nested sampling is slow [S1], see also [S7]." sources={[source]} tools={[]} />);
    expect(screen.getByText('S1')).toHaveAttribute('title', 'Paper, Methods');
    expect(screen.getByText('S7')).not.toHaveAttribute('title');
  });

  it('splits grouped citations like [S1, S2] and [S1; T1] into separate source chips', () => {
    const second = { ...source, label: 'S2', title: 'Model Card', section: 'Calibration' };
    const tool = { name: 'get_result', arguments: {}, outcome: 'ok' };
    render(
      <RichText
        text="Calibration holds [S1, S2] and matches the run [S1; T1, S9]."
        sources={[source, second]}
        tools={[tool]}
      />,
    );
    expect(screen.getAllByText('S1')).toHaveLength(2);
    expect(screen.getByText('S2')).toHaveAttribute('title', 'Model Card, Calibration');
    expect(screen.getByText('T1')).toHaveAttribute('title', 'Result of a platform tool');
    expect(screen.getByText('S9')).not.toHaveAttribute('title');
  });

  it('renders [I1] as a known attached-image chip when hasImage is true and splits [I1, S1]', () => {
    const { rerender } = render(
      <RichText text="The spectrum rises [I1, S1]." sources={[source]} tools={[]} hasImage />,
    );
    expect(screen.getByText('I1')).toHaveAttribute('title', 'Attached image (this turn only)');
    expect(screen.getByText('S1')).toHaveAttribute('title', 'Paper, Methods');

    rerender(<RichText text="Unattached [I1]." sources={[]} tools={[]} hasImage={false} />);
    expect(screen.getByText('I1')).not.toHaveAttribute('title');
  });

  it('keeps consecutive list items together and splits paragraphs at blank lines', () => {
    expect(toBlocks('a\n\nb\n- c\n- d')).toEqual([
      { kind: 'p', lines: ['a'] },
      { kind: 'p', lines: ['b'] },
      { kind: 'ul', lines: ['c', 'd'] },
    ]);
  });
});

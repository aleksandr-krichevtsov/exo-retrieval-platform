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

  it('keeps consecutive list items together and splits paragraphs at blank lines', () => {
    expect(toBlocks('a\n\nb\n- c\n- d')).toEqual([
      { kind: 'p', lines: ['a'] },
      { kind: 'p', lines: ['b'] },
      { kind: 'ul', lines: ['c', 'd'] },
    ]);
  });
});

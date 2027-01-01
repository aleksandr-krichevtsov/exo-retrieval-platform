import type { ReactNode } from 'react';
import type { AssistantSource, AssistantTool } from '@/api/assistant';
import { toBlocks } from './blocks';
import { Formula } from './formula';

/**
 * Renders the answer of the assistant: paragraphs, bullet and numbered lists, **bold**, `code` and citation marks
 * [S1] / [T1] / [I1] (including grouped forms such as [S1, S2] or [I1; S1], split into separate chips), and LaTeX formulas
 * ($…$, $$…$$, \(…\), \[…\]), which KaTeX draws.
 * Everything is built from React elements, so the text of a model (or of a hostile document it quoted) is never interpreted as HTML:
 * there is no dangerouslySetInnerHTML and no link syntax, so no link can be injected either.
 */
const CITATION_BRACKET = /^\[([STI]\d{1,2}(?:\s*[,;]\s*[STI]\d{1,2})*)\]$/;
/**
 * Inside $…$ there is no space next to the signs and no digit follows the closing one, so that amounts such as
 * "$5 and $10" stay text (the rule of Pandoc).
 */
const MATH = /\$\$[^$]+\$\$|\\\[.+?\\\]|\\\(.+?\\\)|\$[^\s$](?:[^$\n]*[^\s$])?\$(?!\d)/;
const IS_MATH = new RegExp(`^(?:${MATH.source})$`);
const INLINE = new RegExp(
  `(\`[^\`\\n]+\`|${MATH.source}|\\*\\*[^*\\n]+\\*\\*|\\[[STI]\\d{1,2}(?:\\s*[,;]\\s*[STI]\\d{1,2})*\\])`,
  'g',
);
/** A formula over several lines stays in one piece: its line breaks mean nothing in LaTeX. */
const joinFormulaLines = (text: string) =>
  text.replace(/\$\$[^$]+\$\$|\\\[[^]+?\\\]/g, (formula) => formula.replace(/\s*\n\s*/g, ' '));

function Inline({ text, cite }: { text: string; cite: (label: string) => ReactNode }) {
  return (
    <>
      {text.split(INLINE).map((part, i) => {
        if (IS_MATH.test(part)) return <Formula key={i} source={part} />;
        if (/^\*\*.+\*\*$/.test(part))
          return (
            <strong key={i}>
              <Inline text={part.slice(2, -2)} cite={cite} />
            </strong>
          );
        if (/^`.+`$/.test(part))
          return (
            <code key={i} className="rounded bg-surface2 px-1 font-mono text-[0.85em]">
              {part.slice(1, -1)}
            </code>
          );
        const match = CITATION_BRACKET.exec(part);
        if (match) {
          const labels = match[1].split(/\s*[,;]\s*/);
          return (
            <span key={i}>
              {labels.map((label, j) => (
                <span key={`${label}-${j}`}>{cite(label)}</span>
              ))}
            </span>
          );
        }
        return part;
      })}
    </>
  );
}

export function RichText({
  text,
  sources,
  tools,
  hasImage,
}: {
  text: string;
  sources: AssistantSource[];
  tools: AssistantTool[];
  hasImage?: boolean;
}) {
  const cite = (label: string): ReactNode => {
    const source = label.startsWith('S') ? sources.find((s) => s.label === label) : undefined;
    const isTool = label.startsWith('T') && Boolean(tools[Number(label.slice(1)) - 1]);
    const isImage = label === 'I1' && Boolean(hasImage);
    const known = Boolean(source || isTool || isImage);
    const title = source
      ? `${source.title}, ${source.section}`
      : label.startsWith('T')
        ? 'Result of a platform tool'
        : isImage
          ? 'Attached image (this turn only)'
          : undefined;
    return (
      <sup
        className={`mx-0.5 rounded px-1 text-[0.7rem] font-semibold ${known ? 'bg-info-bg text-info' : 'bg-surface2 text-muted'}`}
        title={title}
      >
        {label}
      </sup>
    );
  };
  return (
    <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
      {toBlocks(joinFormulaLines(text)).map((b, i) =>
        b.kind === 'p' ? (
          <p key={i}>
            <Inline text={b.lines.join(' ')} cite={cite} />
          </p>
        ) : (
          (() => {
            const List = b.kind;
            return (
              <List key={i} className={`ml-5 flex flex-col gap-1 ${b.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}>
                {b.lines.map((l, j) => (
                  <li key={j}>
                    <Inline text={l} cite={cite} />
                  </li>
                ))}
              </List>
            );
          })()
        ),
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';

/** One formula of an answer. Until it is drawn, or when it cannot be drawn, its LaTeX source is shown. */
export function Formula({ source }: { source: string }) {
  const node = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState(false);
  const display = source.startsWith('$$') || source.startsWith('\\[');
  const edge = display || source.startsWith('\\(') ? 2 : 1;
  const tex = source.slice(edge, -edge).trim();

  useEffect(() => {
    let current = true;
    setDrawn(false);
    import('./math')
      .then(({ drawMath }) => {
        if (!current || !node.current) return;
        drawMath(tex, node.current, display);
        setDrawn(true);
      })
      .catch(() => undefined); // invalid LaTeX, or the module could not be loaded: the source stays visible
    return () => {
      current = false;
    };
  }, [tex, display]);

  return (
    <span translate="no" className={display ? 'block max-w-full overflow-x-auto overflow-y-hidden py-1' : undefined}>
      <span ref={node} hidden={!drawn} />
      {!drawn && <code className="font-mono text-[0.85em]">{source}</code>}
    </span>
  );
}

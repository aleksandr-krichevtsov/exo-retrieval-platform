import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Draws one LaTeX formula into `node` (KaTeX, MIT). The module is loaded only when an answer contains a formula.
 * KaTeX builds DOM nodes itself; `trust: false` switches off the commands that could add links, images or HTML attributes,
 * and the limits stop a formula that expands without end. Throws if the source is not valid LaTeX.
 */
export function drawMath(tex: string, node: HTMLElement, display: boolean): void {
  katex.render(tex, node, {
    displayMode: display,
    throwOnError: true,
    trust: false,
    strict: 'ignore',
    maxExpand: 500,
    maxSize: 20,
  });
}

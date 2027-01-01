import type { Page } from '@playwright/test';

/** Put before every translated text, so that a test sees what the translator has reached. */
export const MARK = '~';

/**
 * Does to the open page what the translator of Chrome does. It runs in an isolated world, as the real one: it shares the
 * document with the page but not its JavaScript, so nothing that the page patches can notice its calls. It marks <html>, joins
 * neighbouring text nodes, puts a new text in <font><font>…</font></font> in place of each of them and goes on doing so for
 * everything that changes later, `delay` ms after the change. React is left with references to text nodes that are not in the document any more.
 */
export async function translatePage(page: Page, delay: number) {
  const cdp = await page.context().newCDPSession(page);
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id });
  await cdp.send('Runtime.evaluate', {
    contextId: executionContextId,
    expression: `(${translator})(${JSON.stringify(MARK)}, ${delay})`,
  });
}

function translator(mark: string, delay: number) {
  const font = (child: Node) => {
    const element = document.createElement('font');
    element.style.verticalAlign = 'inherit';
    element.append(child);
    return element;
  };
  const translate = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const parents = new Set<Element>();
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (parent && !parent.closest('script, style, font, svg, textarea, [translate="no"]')) parents.add(parent);
    }
    for (const parent of parents) {
      parent.normalize();
      for (const text of [...parent.childNodes]) {
        if (!(text instanceof Text) || !text.data.trim()) continue;
        parent.insertBefore(font(font(document.createTextNode(mark + text.data))), text);
        text.remove();
      }
    }
    observer.takeRecords();
  };
  let timer = 0;
  const observer = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(translate, delay);
  });
  document.documentElement.classList.add('translated-ltr');
  document.documentElement.lang = 'ru';
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  translate();
}

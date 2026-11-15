/**
 * Zero-dependency DOM to Markdown serializer for the Agent Cowork
 * formatted editor. Converts the live DOM tree back into clean Markdown.
 */

/**
 * Wraps inline content in Markdown markers, moving leading/trailing whitespace
 * outside the markers (e.g. `<strong>bold </strong>` -> `**bold** `) so it is
 * retained instead of trimmed away.
 */
function wrapInline(raw: string, marker: string): string {
  const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const [, lead, inner, trail] = match || ['', '', raw, ''];
  return inner ? `${lead}${marker}${inner}${marker}${trail}` : `${lead}${trail}`;
}

/**
 * Serializes inline child nodes of an element (spans, bold, italic, code, links)
 * to markdown format.
 */
export function serializeInlineNodes(container: Node): string {
  let text = '';

  for (let i = 0; i < container.childNodes.length; i++) {
    const node = container.childNodes[i];

    if (node.nodeType === 3 /* Node.TEXT_NODE */) {
      text += node.nodeValue || '';
      continue;
    }

    if (node.nodeType === 1 /* Node.ELEMENT_NODE */) {
      const el = node as HTMLElement;
      const tagName = el.tagName.toLowerCase();

      // Skip UI controls in inline serialization
      if (
        el.classList.contains('block-delete-btn') ||
        el.classList.contains('block-confirm-popup') ||
        el.classList.contains('table-controls') ||
        el.classList.contains('table-confirm-popup') ||
        el.classList.contains('code-lang-input') ||
        el.classList.contains('code-block-header') ||
        el.classList.contains('code-copy-btn') ||
        el.classList.contains('inline-code-copy-btn') ||
        el.classList.contains('task-list-controls') ||
        el.classList.contains('task-item-drag-btn') ||
        el.classList.contains('task-item-del-btn') ||
        el.classList.contains('task-item-top-btn') ||
        el.classList.contains('task-drop-indicator')
      ) {
        continue;
      }

      // Skip task checkboxes in inline serialization
      if (tagName === 'input' && (el as HTMLInputElement).type === 'checkbox') {
        continue;
      }

      // Skip nested lists in inline serialization (handled by list block serializer)
      if (tagName === 'ul' || tagName === 'ol') {
        continue;
      }

      if (tagName === 'br') {
        text += '\n';
        continue;
      }

      if (tagName === 'strong' || tagName === 'b') {
        text += wrapInline(serializeInlineNodes(el), '**');
        continue;
      }

      if (tagName === 'em' || tagName === 'i') {
        text += wrapInline(serializeInlineNodes(el), '*');
        continue;
      }

      if (tagName === 'del' || tagName === 's' || tagName === 'strike') {
        text += wrapInline(serializeInlineNodes(el), '~~');
        continue;
      }

      if (tagName === 'code') {
        const inner = el.textContent || '';
        if (inner) {
          text += `\`${inner}\``;
        }
        continue;
      }

      if (tagName === 'a') {
        const href = el.getAttribute('href') || '';
        const inner = serializeInlineNodes(el).trim();
        const hasAngleBrackets = el.getAttribute('data-angle-brackets') === 'true' || href.includes(' ');
        const title = el.getAttribute('data-title') === 'true' ? el.getAttribute('title') : null;
        const titlePart = title ? ` "${title}"` : '';
        if (href) {
          if (hasAngleBrackets) {
            text += `[${inner || href}](<${href}>${titlePart})`;
          } else {
            text += `[${inner || href}](${href}${titlePart})`;
          }
        } else {
          text += inner;
        }
        continue;
      }

      // Other spans or containers (like .task-content)
      text += serializeInlineNodes(el);
    }
  }

  return text;
}

/**
 * Recursively serializes a list element (ul or ol) and all its nested sublists into Markdown lines.
 */
/** Visual width of leading whitespace (tabs count as 2, like the parser). */
function indentWidth(indent: string): number {
  return indent.replace(/\t/g, '  ').length;
}

/**
 * Serializes a list. Items keep the indentation they were written with (data-indent from the
 * parser) as long as they are still at the depth they were parsed at, so editing one line never
 * re-indents unrelated nested lists. New or moved items get a default: 2 spaces below bullets and
 * tasks, the marker width (e.g. 3 for "1. ") below ordered items, so they stay nested.
 */
export function serializeListBlock(
  listEl: HTMLElement,
  indentLevel = 0,
  defaultIndent: string = '  '.repeat(indentLevel),
  parentIndent: string | null = null
): string[] {
  const lines: string[] = [];
  const directItems = Array.from(listEl.children).filter((c) => c.tagName.toLowerCase() === 'li');
  const preserved = directItems
    .map((li) => ({ raw: li.getAttribute('data-indent'), depth: li.getAttribute('data-depth') }))
    .find(
      ({ raw, depth }) =>
        raw !== null &&
        /^[ \t]*$/.test(raw) &&
        depth === String(indentLevel) &&
        (parentIndent === null ? indentWidth(raw) < 4 : indentWidth(raw) > indentWidth(parentIndent))
    );
  // One indent per list keeps siblings together even when some items are new.
  const indent = preserved ? preserved.raw! : defaultIndent;
  const isOrdered =
    listEl.tagName.toLowerCase() === 'ol' ||
    listEl.getAttribute('data-block-type') === 'ordered_list' ||
    listEl.classList.contains('ordered-list');

  const startAttr = parseInt(listEl.getAttribute('start') || '', 10);
  let orderIndex = Number.isFinite(startAttr) && startAttr >= 0 ? startAttr : 1;

  for (let i = 0; i < listEl.children.length; i++) {
    const child = listEl.children[i] as HTMLElement;
    const childTag = child.tagName.toLowerCase();

    // Skip task list control overlays (UI-only elements)
    if (child.classList.contains('task-list-controls') ||
        child.classList.contains('task-drop-indicator')) {
      continue;
    }

    // Handle browser-quirk where a sublist is placed directly inside parent list instead of inside li
    if (childTag === 'ul' || childTag === 'ol') {
      const subLines = serializeListBlock(child, indentLevel + 1, indent + '  ', indent);
      lines.push(...subLines);
      continue;
    }

    if (childTag === 'li') {
      const isTaskItem =
        child.classList.contains('task-item') ||
        child.getAttribute('data-checked') !== null ||
        child.querySelector(':scope > input[type="checkbox"]') !== null;

      let prefix = '';
      if (isTaskItem) {
        const checkbox = child.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
        const isChecked = checkbox ? checkbox.checked : child.getAttribute('data-checked') === 'true';
        prefix = `- [${isChecked ? 'x' : ' '}] `;
      } else if (isOrdered) {
        prefix = `${orderIndex}. `;
        orderIndex++;
      } else {
        prefix = '- ';
      }

      const contentEl = child.querySelector(':scope > .task-content') || child;
      let text = serializeInlineNodes(contentEl).trim();
      // Remove any trailing/leading newlines that may have been caused by <br> in list items
      text = text.replace(/^\n+|\n+$/g, '').trim();
      // Keep blank lines between items of a "loose" list as written.
      const blankBefore = parseInt(child.getAttribute('data-blank-before') || '0', 10);
      if (lines.length > 0 && blankBefore > 0 && blankBefore < 10) {
        for (let b = 0; b < blankBefore; b++) lines.push('');
      }
      const line = `${indent}${prefix}${text}`;
      lines.push(!text && child.getAttribute('data-bare') === 'true' ? line.trimEnd() : line);

      // Inspect any nested lists inside this li (sublists whose immediate ancestor li is this child)
      const allSubLists = Array.from(child.querySelectorAll<HTMLElement>('ul, ol'));
      const nestedLists = allSubLists.filter((subList) => subList.closest('li') === child);

      const childIndent = indent + (isOrdered && !isTaskItem ? ' '.repeat(prefix.length) : '  ');
      for (const subList of nestedLists) {
        const subLines = serializeListBlock(subList, indentLevel + 1, childIndent, indent);
        lines.push(...subLines);
      }
    }
  }

  return lines;
}

/**
 * Serializes a single block element or container element into one or more Markdown blocks.
 */
export function serializeBlockElement(blockEl: HTMLElement): string[] {
  // Skip top-level or nested UI controls
  if (
    blockEl.classList.contains('block-delete-btn') ||
    blockEl.classList.contains('block-confirm-popup') ||
    blockEl.classList.contains('table-controls') ||
    blockEl.classList.contains('table-confirm-popup') ||
    blockEl.classList.contains('task-list-controls') ||
    blockEl.classList.contains('task-item-drag-btn') ||
    blockEl.classList.contains('task-item-del-btn') ||
    blockEl.classList.contains('task-item-top-btn') ||
    blockEl.classList.contains('task-drop-indicator') ||
    blockEl.classList.contains('selection-cowork-btn')
  ) {
    return [];
  }

  // Image (an empty path is the "Select image" placeholder)
  if (blockEl.getAttribute('data-block-type') === 'image') {
    const src = blockEl.getAttribute('data-src') || '';
    const alt = blockEl.getAttribute('data-alt') || '';
    const title = blockEl.getAttribute('data-title');
    const target = /\s/.test(src) ? `<${src}>` : src;
    const titlePart = src && title ? ` "${title.replace(/"/g, "'")}"` : '';
    return [`![${alt}](${target}${titlePart})`];
  }

  // Block containers: unwrap and serialize child blocks (skipping UI buttons/controls)
  if (blockEl.classList.contains('editor-block-container')) {
    const subBlocks: string[] = [];
    for (let i = 0; i < blockEl.children.length; i++) {
      const child = blockEl.children[i] as HTMLElement;
      if (
        child.classList.contains('block-delete-btn') ||
        child.classList.contains('block-confirm-popup') ||
        child.classList.contains('table-controls') ||
        child.classList.contains('table-confirm-popup') ||
        child.classList.contains('task-list-controls') ||
        child.classList.contains('task-item-drag-btn') ||
        child.classList.contains('task-item-del-btn') ||
        child.classList.contains('task-item-top-btn') ||
        child.classList.contains('task-drop-indicator') ||
        child.classList.contains('selection-cowork-btn')
      ) {
        continue;
      }
      subBlocks.push(...serializeBlockElement(child));
    }
    return subBlocks;
  }

  const tagName = blockEl.tagName.toLowerCase();
  const blockType = blockEl.getAttribute('data-block-type') || '';

  // Headings
  if (/^h[1-6]$/.test(tagName) || blockType === 'heading') {
    const level = parseInt(
      blockEl.getAttribute('data-level') || tagName.replace('h', '') || '1',
      10
    );
    const prefix = '#'.repeat(Math.max(1, Math.min(6, level)));
    const content = serializeInlineNodes(blockEl).trim();
    return [`${prefix} ${content}`];
  }

  // Horizontal Rule
  if (tagName === 'hr' || blockType === 'hr') {
    const hrEl = tagName === 'hr' ? blockEl : blockEl.querySelector('hr');
    const marker = hrEl?.getAttribute('data-marker') || '';
    return [/^(\*{3,}|-{3,}|_{3,})$/.test(marker) ? marker : '---'];
  }

  // Code Block
  if (blockEl.classList.contains('code-block-wrapper') || blockType === 'code_block') {
    const langInput = blockEl.querySelector<HTMLInputElement>('input.code-lang-input');
    const lang = langInput ? langInput.value.trim() : (blockEl.getAttribute('data-language') || '');
    const codeEl = blockEl.querySelector('code');
    const codeText = codeEl ? (codeEl.textContent || '') : '';
    return [`\`\`\`${lang}\n${codeText}\n\`\`\``];
  }

  // Blockquote
  if (tagName === 'blockquote' || blockType === 'blockquote') {
    const quoteLines: string[] = [];
    const children = Array.from(blockEl.children) as HTMLElement[];
    if (children.length > 0) {
      for (const child of children) {
        const childTag = child.tagName.toLowerCase();
        if (childTag === 'ul' || childTag === 'ol') {
          serializeListBlock(child, 0).forEach((l) => quoteLines.push(`> ${l}`));
        } else {
          quoteLines.push(`> ${serializeInlineNodes(child).trim()}`);
        }
      }
      return [quoteLines.join('\n')];
    } else {
      const lines = (blockEl.textContent || '').split('\n');
      return [lines.map((l) => `> ${l.trim()}`).join('\n')];
    }
  }

  // Lists (Unordered, Ordered, Task Lists, and nested variations)
  if (
    tagName === 'ul' ||
    tagName === 'ol' ||
    blockType === 'unordered_list' ||
    blockType === 'ordered_list' ||
    blockType === 'task_list' ||
    blockEl.classList.contains('task-list') ||
    blockEl.classList.contains('bullet-list') ||
    blockEl.classList.contains('ordered-list')
  ) {
    const listLines = serializeListBlock(blockEl, 0);
    return listLines.length > 0 ? [listLines.join('\n')] : [];
  }

  // Orphaned list item at root level
  if (tagName === 'li') {
    const isTaskItem =
      blockEl.classList.contains('task-item') ||
      blockEl.getAttribute('data-checked') !== null ||
      blockEl.querySelector(':scope > input[type="checkbox"]') !== null;
    let prefix = '- ';
    if (isTaskItem) {
      const cb = blockEl.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
      const isChecked = cb ? cb.checked : blockEl.getAttribute('data-checked') === 'true';
      prefix = `- [${isChecked ? 'x' : ' '}] `;
    }
    const contentEl = blockEl.querySelector(':scope > .task-content') || blockEl;
    const text = serializeInlineNodes(contentEl).trim();
    return [`${prefix}${text}`];
  }

  // Table
  if (blockEl.classList.contains('table-wrapper') || tagName === 'table' || blockType === 'table') {
    const table = blockEl.tagName.toLowerCase() === 'table' ? blockEl : blockEl.querySelector('table');
    if (table) {
      const serializeCell = (cell: HTMLElement): string => {
        const cb = cell.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
        const inlineText = serializeInlineNodes(cell).trim();
        if (cell.classList.contains('table-checkbox-cell') || (cb && !inlineText)) {
          const isChecked = cb ? cb.checked : cell.getAttribute('data-checked') === 'true';
          return `[${isChecked ? 'x' : ' '}]`;
        }
        return inlineText || ' ';
      };

      const headerCells = table.querySelectorAll('thead th');
      const headers: string[] = [];
      headerCells.forEach((th) => headers.push(serializeCell(th as HTMLElement)));

      const bodyRows = table.querySelectorAll('tbody tr');
      const rows: string[][] = [];
      bodyRows.forEach((tr) => {
        const rowCells: string[] = [];
        tr.querySelectorAll('td').forEach((td) => {
          rowCells.push(serializeCell(td as HTMLElement));
        });
        rows.push(rowCells);
      });

      if (headers.length > 0) {
        const headerLine = `| ${headers.join(' | ')} |`;
        const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
        const rowLines = rows.map((r) => `| ${r.join(' | ')} |`);
        return [[headerLine, sepLine, ...rowLines].join('\n')];
      }
    }
  }

  // Container elements (p, div, etc.): check if it contains child block elements
  // (e.g. browser putting <ul> inside <div> or <p>, or table inside <div>)
  const hasBlockChildren = blockEl.querySelector(
    'ul, ol, table, .table-wrapper, .code-block-wrapper, blockquote, h1, h2, h3, h4, h5, h6, hr, .editor-block-container'
  );

  if (hasBlockChildren) {
    const subBlocks: string[] = [];
    let currentInlineNodes: Node[] = [];

    const flushInlineNodes = () => {
      if (currentInlineNodes.length > 0) {
        const tempContainer = blockEl.ownerDocument.createElement('span');
        currentInlineNodes.forEach((n) => tempContainer.appendChild(n.cloneNode(true)));
        const text = serializeInlineNodes(tempContainer).trim();
        if (text) {
          subBlocks.push(text);
        }
        currentInlineNodes = [];
      }
    };

    for (let i = 0; i < blockEl.childNodes.length; i++) {
      const childNode = blockEl.childNodes[i];
      if (childNode.nodeType === 1 /* Element */) {
        const childEl = childNode as HTMLElement;
        const childTag = childEl.tagName.toLowerCase();
        const isBlock =
          childTag === 'ul' ||
          childTag === 'ol' ||
          childTag === 'table' ||
          childTag === 'blockquote' ||
          childTag === 'hr' ||
          /^h[1-6]$/.test(childTag) ||
          childEl.classList.contains('table-wrapper') ||
          childEl.classList.contains('code-block-wrapper') ||
          childEl.classList.contains('editor-block-container') ||
          childEl.classList.contains('task-list') ||
          childEl.classList.contains('bullet-list') ||
          childEl.classList.contains('ordered-list');

        if (isBlock) {
          flushInlineNodes();
          subBlocks.push(...serializeBlockElement(childEl));
          continue;
        }
      }
      currentInlineNodes.push(childNode);
    }
    flushInlineNodes();

    if (subBlocks.length > 0) {
      return subBlocks;
    }
  }

  // Standard Paragraph or generic div
  const pContent = serializeInlineNodes(blockEl).trim();
  if (pContent) {
    return [pContent];
  }

  return [''];
}

/**
 * Formats an array of serialized Markdown blocks and empty line indicators
 * into standard Markdown text, correctly maintaining empty lines.
 */
export function formatMarkdownBlocks(blocks: string[]): string {
  if (blocks.length === 0) {
    return '';
  }

  // Find first and last non-empty block indices
  let firstNonEmpty = -1;
  let lastNonEmpty = -1;

  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i] !== '') {
      if (firstNonEmpty === -1) {
        firstNonEmpty = i;
      }
      lastNonEmpty = i;
    }
  }

  // If there are no non-empty blocks at all (all blocks are empty lines):
  if (firstNonEmpty === -1) {
    // A single empty block (e.g. default placeholder <p><br></p>) is an empty document
    if (blocks.length <= 1) {
      return '';
    }
    // Multiple empty lines in an empty document: N empty lines
    return '\n'.repeat(blocks.length - 1);
  }

  let result = '';

  // Leading empty lines
  if (firstNonEmpty > 0) {
    result += '\n'.repeat(firstNonEmpty);
  }

  // First non-empty block
  result += blocks[firstNonEmpty];
  let prevNonEmpty = firstNonEmpty;

  // Interleaved blocks and empty lines between first and last non-empty block
  for (let i = firstNonEmpty + 1; i <= lastNonEmpty; i++) {
    if (blocks[i] !== '') {
      const emptyCount = i - prevNonEmpty - 1;
      result += '\n'.repeat(emptyCount + 2) + blocks[i];
      prevNonEmpty = i;
    }
  }

  // Trailing empty lines after last non-empty block
  const endEmpty = blocks.length - 1 - lastNonEmpty;
  result += '\n'.repeat(endEmpty + 1);

  return result;
}

/**
 * Serializes the entire editor DOM container into standard Markdown.
 */
export function domToMarkdown(editorRoot: HTMLElement): string {
  const blocks: string[] = [];

  for (let i = 0; i < editorRoot.childNodes.length; i++) {
    const node = editorRoot.childNodes[i];
    if (node.nodeType === 1 /* Element */) {
      const blockEl = node as HTMLElement;
      if (
        blockEl.classList.contains('block-delete-btn') ||
        blockEl.classList.contains('block-confirm-popup') ||
        blockEl.classList.contains('table-controls') ||
        blockEl.classList.contains('table-confirm-popup') ||
        blockEl.classList.contains('task-list-controls') ||
        blockEl.classList.contains('task-item-drag-btn') ||
        blockEl.classList.contains('task-item-del-btn') ||
        blockEl.classList.contains('task-item-top-btn') ||
        blockEl.classList.contains('task-drop-indicator') ||
        blockEl.classList.contains('selection-cowork-btn')
      ) {
        continue;
      }
      const serializedBlocks = serializeBlockElement(blockEl);
      blocks.push(...serializedBlocks);
    } else if (node.nodeType === 3 /* Text */) {
      const text = (node.nodeValue || '').trim();
      if (text) {
        blocks.push(text);
      }
    }
  }

  return formatMarkdownBlocks(blocks);
}

/**
 * Safe wrapper around domToMarkdown that intercepts any serialization exceptions
 * and guards against returning an empty Markdown string when the DOM container
 * contains visible text or substantive block elements.
 */
export function safeDomToMarkdown(container: HTMLElement): { markdown: string; error?: Error } {
  try {
    const markdown = domToMarkdown(container);
    const visibleText = (container.textContent || '').trim();
    // If the DOM has text content but serializer produced empty markdown, flag an anomaly
    if (visibleText.length > 0 && markdown.trim().length === 0) {
      return {
        markdown: '',
        error: new Error('Serializer produced empty Markdown despite non-empty DOM content.'),
      };
    }
    return { markdown };
  } catch (err) {
    return {
      markdown: '',
      error: err instanceof Error ? err : new Error(String(err)),
    };
  }
}


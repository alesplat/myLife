/**
 * Shared inert DOMParser allowlist sanitizer for note HTML.
 * Strips executable elements, event handlers, dangerous URL schemes, and unsafe CSS
 * while preserving all TipTap / myLife rich-text markup and data-* attributes.
 */

const ALLOWED_TAGS = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'col',
  'colgroup',
  'del',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'input',
  'label',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  'applet',
  'audio',
  'base',
  'embed',
  'form',
  'frame',
  'frameset',
  'iframe',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'script',
  'style',
  'svg',
  'template',
  'video',
]);

const ALLOWED_GLOBAL_ATTRS = new Set([
  'class',
  'dir',
  'lang',
  'style',
  'title',
]);

const ALLOWED_TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height']),
  input: new Set(['type', 'checked', 'disabled']),
  td: new Set(['colspan', 'rowspan', 'colwidth']),
  th: new Set(['colspan', 'rowspan', 'colwidth']),
  ol: new Set(['start', 'type']),
  col: new Set(['span']),
  colgroup: new Set(['span']),
};

const ALLOWED_DATA_ATTRS = new Set([
  'data-align',
  'data-aspect-ratio',
  'data-bg-color',
  'data-border-color',
  'data-bullet-style',
  'data-checked',
  'data-code',
  'data-code-box',
  'data-code-lang',
  'data-col-widths',
  'data-crop-bottom',
  'data-crop-left',
  'data-crop-right',
  'data-crop-top',
  'data-date',
  'data-date-iso',
  'data-end-time',
  'data-giorno-colgroup',
  'data-height',
  'data-highlight-color',
  'data-heading-style',
  'data-heading-name',
  'data-note-style-presets',
  'data-note-textbox',
  'data-original-order',
  'data-row-height',
  'data-start-time',
  'data-sync-group',
  'data-sync-updated-at',
  'data-title',
  'data-type',
  'data-valign',
  'data-width',
  'data-x',
  'data-y',
]);

const ALLOWED_CSS_PROPERTIES = new Set([
  'background',
  'background-color',
  'border',
  'border-color',
  'border-radius',
  'color',
  'display',
  'float',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'height',
  'left',
  'line-height',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'padding',
  'position',
  'text-align',
  'text-decoration',
  'top',
  'vertical-align',
  'white-space',
  'width',
]);

const UNSAFE_CSS_VALUE_RE = /(?:url\s*\(|expression\s*\(|@import|javascript:|vbscript:|behavior\s*:|-moz-binding)/i;

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const SAFE_ATTACHMENT_RE = /^mylife-attachment:[a-f0-9]{64}$/i;

export function isSafeLinkHref(raw: string): boolean {
  const cleaned = raw.replace(/[\u0000-\u001F\u007F-\u009F\s]+/g, '').toLowerCase();
  if (!cleaned) return false;
  return (
    cleaned.startsWith('https://') ||
    cleaned.startsWith('http://') ||
    cleaned.startsWith('mailto:') ||
    cleaned.startsWith('tel:') ||
    cleaned.startsWith('msteams:') ||
    cleaned.startsWith('#')
  );
}

export function isSafeImageSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return true;
  if (SAFE_ATTACHMENT_RE.test(trimmed)) return true;
  const cleaned = trimmed.replace(/[\u0000-\u001F\u007F-\u009F\s]+/g, '').toLowerCase();
  return (
    cleaned.startsWith('https://') ||
    cleaned.startsWith('http://') ||
    cleaned.startsWith('blob:')
  );
}

export function sanitizeInlineStyle(styleValue: string): string {
  if (!styleValue) return '';
  const safeParts: string[] = [];
  for (const decl of styleValue.split(';')) {
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!prop || !val) continue;
    if (!ALLOWED_CSS_PROPERTIES.has(prop)) continue;
    if (UNSAFE_CSS_VALUE_RE.test(val) || /[{}<>]/.test(val)) continue;
    safeParts.push(`${prop}: ${val}`);
  }
  return safeParts.join('; ');
}

function sanitizeNode(node: Node, doc: Document): void {
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType === Node.COMMENT_NODE) {
      node.removeChild(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }

    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (STRIP_WITH_CONTENT_TAGS.has(tag)) {
      node.removeChild(el);
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap disallowed non-executable wrapper tags (e.g. font, section) preserving sanitized inner nodes
      sanitizeNode(el, doc);
      const frag = doc.createDocumentFragment();
      while (el.firstChild) frag.appendChild(el.firstChild);
      node.replaceChild(frag, el);
      continue;
    }

    // Restrict <input> strictly to read-only checkboxes (TipTap TaskItem)
    if (tag === 'input') {
      const inputType = (el.getAttribute('type') || '').toLowerCase();
      if (inputType !== 'checkbox') {
        node.removeChild(el);
        continue;
      }
    }

    const allowedForTag = ALLOWED_TAG_ATTRS[tag];
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      const isAllowed =
        ALLOWED_GLOBAL_ATTRS.has(name) ||
        ALLOWED_DATA_ATTRS.has(name) ||
        Boolean(allowedForTag?.has(name));

      if (!isAllowed) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === 'href') {
        if (!isSafeLinkHref(attr.value)) {
          el.removeAttribute(attr.name);
        }
      } else if (name === 'src') {
        if (tag !== 'img' || !isSafeImageSrc(attr.value)) {
          el.removeAttribute(attr.name);
        }
      } else if (name === 'style') {
        const safeStyle = sanitizeInlineStyle(attr.value);
        if (safeStyle) {
          el.setAttribute('style', safeStyle);
        } else {
          el.removeAttribute('style');
        }
      } else if (name === 'data-highlight-color') {
        if (UNSAFE_CSS_VALUE_RE.test(attr.value) || /[;{}<>]/.test(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    }

    if (tag === 'a') {
      const hrefVal = el.getAttribute('href') || '';
      if (hrefVal.startsWith('#mylife-note=')) {
        el.removeAttribute('target');
        el.removeAttribute('rel');
      } else if (el.hasAttribute('href')) {
        el.setAttribute('rel', 'noopener noreferrer');
        if (el.getAttribute('target') !== '_blank') {
          el.setAttribute('target', '_blank');
        }
      } else {
        el.removeAttribute('target');
        el.removeAttribute('rel');
      }
    }

    sanitizeNode(el, doc);
  }
}

/**
 * Parses and sanitizes note HTML inside an inert DOMParser document.
 */
export function sanitizeNoteHtml(html: string | null | undefined): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html
      .replace(/<(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(?:href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\1/gi, '');
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  sanitizeNode(doc.body, doc);
  return doc.body.innerHTML;
}

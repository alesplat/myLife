import { expandNoteOutlineHtml } from './noteOutline';
import type { Note, Section } from '../types';
import type { PaperPage } from '../extensions/NotePagination';
import { buildNoteTypographyVars, DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE } from '../extensions/editorExtensions';
import { DEFAULT_LINE_HEIGHT } from '../extensions/LineHeight';
import { sanitizeNoteHtml } from './sanitizeHtml';

export interface NotePdfSource {
  /** Live editor (or static Giornata preview), never a screenshot. */
  element?: HTMLElement | null;
  /** Desktop note's measured page boundaries, relative to the editor. */
  pages?: readonly PaperPage[];
}

const A4_WIDTH = 210 * 96 / 25.4;
const A4_HEIGHT = 297 * 96 / 25.4;

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const EDITOR_CONTROLS = [
  '.note-image-toolbar', '.note-image-resize-handle', '.note-image-resize-corner',
  '.note-textbox-resize-v', '.note-table-col-resizer', '.note-table-row-resizer',
  '.note-image-crop-overlay', '.note-date-fs-backdrop', '.note-date-fs-toolbar',
  '.m3-dropdown-menu', '.ProseMirror-gapcursor', '.ProseMirror-dropcursor',
  '.note-date-drag-handle', '.note-date-block-actions', '.note-toc-action', 'input[type="file"]',
].join(',');

/** Clone the rendered content, not the editor's toolbar or any live JS. */
function snapshotEditor(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  // Form state is a property, not necessarily reflected in serialized HTML.
  const sourceInputs = source.querySelectorAll('input, textarea');
  clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((input, i) => {
    const original = sourceInputs[i] as HTMLInputElement | HTMLTextAreaElement;
    if (input instanceof HTMLInputElement && original instanceof HTMLInputElement && input.type === 'checkbox') {
      input.toggleAttribute('checked', original.checked);
    } else if (input instanceof HTMLTextAreaElement) {
      input.textContent = original.value;
    } else {
      input.setAttribute('value', original.value);
      input.removeAttribute('placeholder');
    }
  });
  clone.querySelectorAll('script, iframe, object, embed, meta, link, base, form, style').forEach(node => node.remove());
  clone.querySelectorAll<HTMLElement>(EDITOR_CONTROLS).forEach(node => {
    // Preserve in-flow space occupied by e.g. the date block actions so
    // adjacent title text does not change size/wrapping when exported.
    node.style.setProperty('visibility', 'hidden', 'important');
  });
  [clone, ...clone.querySelectorAll('*')].forEach(node => {
    node.removeAttribute('contenteditable');
    node.removeAttribute('tabindex');
    node.removeAttribute('autofocus');
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name) || /^(srcdoc|formaction)$/i.test(attr.name)) node.removeAttribute(attr.name);
      if (/^(href|src|xlink:href)$/i.test(attr.name) &&
          /^\s*(javascript|vbscript):/i.test(attr.value)) node.removeAttribute(attr.name);
    }
    node.classList.remove('ProseMirror-focused', 'ProseMirror-selectednode', 'selected', 'is-selected', 'is-dragging', 'is-moving-free', 'note-toc-selected');
  });
  clone.classList.add('note-print-editor', 'tiptap', 'ProseMirror');
  clone.removeAttribute('id');
  return clone;
}

function readCssVariables(element: HTMLElement): string {
  const computed = getComputedStyle(element);
  // Chromium versions differ in whether custom properties are enumerable
  // on getComputedStyle. Explicitly collect the typography and inline theme
  // variables from the ancestor chain rather than trusting enumeration.
  const names = new Set([
    '--note-default-font-size', '--note-default-font-family',
    '--note-default-line-height', '--note-default-p-gap',
    '--font-sans', '--font-display',
    ...Array.from(computed).filter(name => name.startsWith('--')),
  ]);
  const inline = new Map<string, string>();
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    for (let i = 0; i < ancestor.style.length; i++) {
      const name = ancestor.style.item(i);
      if (!name.startsWith('--')) continue;
      names.add(name);
      if (!inline.has(name)) inline.set(name, ancestor.style.getPropertyValue(name));
    }
  }
  return Array.from(names).map(name => {
    const value = (computed.getPropertyValue(name) || inline.get(name) || '').trim();
    return value ? `${name}:${value};` : '';
  }).join('');
}

function appStyles(): string {
  // Reuse the same CSS and font definitions (including Vite dev style tags).
  return Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))
    .map(node => {
      if (node instanceof HTMLLinkElement) {
        const url = new URL(node.href, document.baseURI);
        if (url.origin !== location.origin && url.origin !== 'https://fonts.googleapis.com') return '';
        return `<link rel="stylesheet" href="${escape(url.href)}">`;
      }
      return `<style>${node.textContent || ''}</style>`;
    }).join('\n');
}

function noteHeading(note: Note, section: Section): string {
  const date = new Date(`${note.dateIso}T12:00:00`);
  const dateLabel = Number.isNaN(date.getTime()) ? note.dateIso :
    date.toLocaleDateString('it-IT', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const event = note.linkedEvent;
  const eventLine = event ? `<div class="note-print-meta">${escape(event.title)}${event.startTime ? ` · ${escape(event.startTime)}${event.endTime ? ` – ${escape(event.endTime)}` : ''}` : ''}</div>` : '';
  return `<header class="note-print-heading"><div class="note-print-meta">${escape(section.name)} · ${escape(dateLabel)}</div><h1>${escape(note.title.trim() || 'Nota senza titolo')}</h1>${eventLine}</header>`;
}

interface SheetGeometry {
  top: number;
  height: number;
  width: number;
  scale: number;
}

/** Preserve the on-screen line breaks, including narrow windows and oversized blocks.
 * A physical PDF sheet is always A4; oversized on-screen sheets are scaled to fit. */
export function printSheetGeometry(width: number, pages: readonly PaperPage[]): SheetGeometry[] {
  return pages.map(page => ({
    ...page,
    width,
    scale: Math.min(1, A4_WIDTH / width, A4_HEIGHT / page.height),
  }));
}

export function buildNotePrintDocument(note: Note, section: Section, source?: NotePdfSource): string {
  const element = source?.element;
  const rootStyle = getComputedStyle(document.documentElement);
  const title = note.title.trim() || 'Nota senza titolo';
  const candidatePages = source?.pages;
  const last = candidatePages?.[candidatePages.length - 1];
  // If a remote edit or an unsized/free-positioned object is not yet covered
  // by the measured sheets, do not clip the note to stale page boundaries.
  // Native A4 reflow is preferable to dropping the trailing content.
  const desktopPages = element && last && element.offsetWidth > 0 &&
    element.scrollHeight <= last.top + last.height + 2 &&
    element.querySelectorAll('.note-page-break').length === candidatePages!.length - 1
    ? candidatePages : null;
  const clone = element ? snapshotEditor(element) : document.createElement('div');
  if (!element) {
    clone.className = 'tiptap ProseMirror giornata-static-preview note-print-editor';
    clone.innerHTML = expandNoteOutlineHtml(sanitizeNoteHtml(note.contentHtml || '<p></p>'));
  }
  const computed = element ? getComputedStyle(element) : null;
  const typography = element ? readCssVariables(element) : Object.entries(buildNoteTypographyVars(
    note.defaultFontSize ?? DEFAULT_FONT_SIZE,
    note.defaultFontFamily ?? DEFAULT_FONT_FAMILY,
    note.defaultLineHeight ?? DEFAULT_LINE_HEIGHT,
  )).map(([name,value]) => `${name}:${value};`).join('');
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const pageBackground = element?.closest('.note-paper')?.querySelector('.note-paper-page');
  const background = pageBackground ? getComputedStyle(pageBackground).backgroundColor :
    (computed || rootStyle).getPropertyValue('--surface-sheet').trim() || (theme === 'dark' ? '#202124' : '#fff');

  // Capture the actual computed base typography. The CSS variables preserve
  // paragraph gaps, line-height, theme, link colors, task styles and node views.
  // Keep the unitless line-height: a computed px value would incorrectly fix
  // the line height of differently sized inline text and change wrapping.
  const baseCss = computed ? `font-family:${computed.fontFamily};font-size:${computed.fontSize};line-height:var(--note-default-line-height,1.2);letter-spacing:${computed.letterSpacing};color:${computed.color};` : '';
  if (desktopPages && element && computed) {
    clone.style.cssText += `;${baseCss}position:relative;width:${element.offsetWidth}px;min-height:${element.offsetHeight}px;padding:${computed.padding};margin:0;box-sizing:border-box;`;
  } else {
    clone.querySelectorAll('.note-page-break').forEach(node => node.remove());
    clone.style.cssText += `;${baseCss}position:relative;width:100%;min-height:0;padding:0;margin:0;box-sizing:border-box;`;
  }

  const heading = noteHeading(note, section);
  const pages = desktopPages && element ? printSheetGeometry(element.offsetWidth, desktopPages) : [];
  // The repeated DOM is clipped at the already measured page boundaries.
  // This preserves even a paragraph that continues across sheets, while
  // retaining selectable text, fonts, hyperlinks and original image layout.
  const body = pages.length ? pages.map((page, index) => {
    const left = (A4_WIDTH - page.width * page.scale) / 2;
    return `<section class="note-print-sheet">
      <div class="note-print-viewport" style="left:${left}px;width:${page.width}px;height:${page.height}px;transform:scale(${page.scale})">
        <div class="note-print-document note-paper-content" style="top:-${page.top}px"></div>
        ${index === 0 ? heading : ''}
        <span class="note-print-page-number">${index + 1}</span>
      </div>
    </section>`;
  }).join('') : `<main class="note-print-flow">${heading}${clone.outerHTML}</main>`;

  return `<!doctype html><html lang="it" data-theme="${theme}" data-ui-scale="${escape(document.documentElement.dataset.uiScale || '')}" style="font-size:${escape(rootStyle.fontSize)}">
<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: https: http:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; base-uri 'none'; form-action 'none'">
<title>${escape(title)}</title>
${appStyles()}
<style>
@page {size:A4;margin:${pages.length ? '0' : '2.54cm'};}
html, body { height:auto !important;min-height:0 !important;width:auto !important; margin:0 !important;padding:0 !important; overflow:visible !important; }
body { background:${background};user-select:text;print-color-adjust:exact;-webkit-print-color-adjust:exact; }
.note-print-theme { ${typography} }
.note-print-sheet { position:relative;width:210mm;height:297mm;margin:0;overflow:hidden;break-after:page;break-inside:avoid;background:${background}; }
.note-print-sheet:last-child {break-after:auto;}
.note-print-viewport {position:absolute;top:0;overflow:hidden;transform-origin:top left;}
.note-print-document {position:absolute !important;left:0;width:100%;margin:0;padding:0;}
.note-print-editor { outline:none !important;caret-color:transparent;overflow:visible !important;user-select:text; }
.note-print-editor .note-page-break {display:block !important;}
.note-print-editor .is-editor-empty::before {content:none !important;}
.note-print-editor input { pointer-events:none; }
.note-print-editor .note-image-node:not(.align-free),.note-print-editor .note-table-node:not(.align-free),.note-print-editor .note-textbox-node:not(.align-free) { break-inside:avoid;}
.note-print-heading { color:var(--text-primary); font-family:var(--font-sans); }
.note-print-sheet .note-print-heading {position:absolute;top:14px;left:96px;right:96px;max-height:76px;overflow:hidden;}
.note-print-heading h1 {font-size:18px;line-height:1.15;font-weight:700;margin:3px 0;}
.note-print-meta {font-size:10px;line-height:1.3;color:var(--text-secondary);}
.note-print-flow .note-print-heading {margin:0 0 16px;break-after:avoid;}
.note-print-page-number {position:absolute;bottom:8px;left:50%;transform:translateX(-50%);min-width:17px;padding:2px;border-radius:6px;background:var(--surface-container-low);color:var(--text-secondary);font:600 10px var(--font-sans);text-align:center;}
.note-print-flow p {orphans:1;widows:1;}
.note-print-flow img {max-width:100%;max-height:245mm;object-fit:contain;break-inside:avoid;}
.note-print-flow .note-date-block {break-inside:avoid;}
</style></head>
<body><div class="note-print-theme">${body}</div>${pages.length ? `<template id="note-print-source">${clone.outerHTML}</template>` : ''}</body></html>`;
}

/** Instantiate the single inert source once per clipped page. Keeping the
 * source in a template avoids serializing large inline attachments N times. */
export function populateNotePrintPages(doc: Document): void {
  const template = doc.querySelector<HTMLTemplateElement>('#note-print-source');
  if (!template) return;
  doc.querySelectorAll('.note-print-document').forEach(host => {
    host.appendChild(template.content.cloneNode(true));
  });
  template.remove();
}

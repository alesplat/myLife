import { format, isValid, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import { SECTION_PALETTES } from '../theme';
import { sanitizeNoteHtml } from './sanitizeHtml';
import type { Note, Section } from '../types';

const WINDOWS_RESERVED_FILENAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function sanitizeFilename(name: string): string {
  const cleaned = (name || 'nota')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 60);
  if (!cleaned) return 'nota';
  return WINDOWS_RESERVED_FILENAME_RE.test(cleaned) ? `_${cleaned}` : cleaned;
}

function triggerDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function formatDateHeadingIt(iso: string): string {
  try {
    const parsed = parseISO(iso);
    if (!isValid(parsed)) return iso;
    const formatted = format(parsed, 'EEEE d MMMM yyyy', { locale: it });
    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  } catch {
    return iso;
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatEventTimeRange(startTime?: string | null, endTime?: string | null, spaced = false): string {
  const start = (startTime || '').trim();
  const end = (endTime || '').trim();
  if (!start) return end;
  if (!end) return start;
  return spaced ? `${start} – ${end}` : `${start}–${end}`;
}

function isSafeExportUrl(raw: string, allowDataImage: boolean): boolean {
  const cleaned = raw.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  if (!cleaned) return false;
  if (
    cleaned.startsWith('http://') ||
    cleaned.startsWith('https://') ||
    cleaned.startsWith('mailto:') ||
    cleaned.startsWith('#')
  ) {
    return true;
  }
  if (allowDataImage) {
    if (cleaned.startsWith('blob:')) return true;
    if (/^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(cleaned)) return true;
  }
  return false;
}

function hasBlockChildren(el: HTMLElement): boolean {
  return Array.from(el.children).some((child) => {
    const t = child.tagName.toLowerCase();
    return (
      t === 'p' ||
      t === 'div' ||
      t === 'ul' ||
      t === 'ol' ||
      t === 'h1' ||
      t === 'h2' ||
      t === 'h3' ||
      t === 'h4' ||
      t === 'h5' ||
      t === 'h6' ||
      t === 'blockquote' ||
      t === 'pre' ||
      t === 'table' ||
      t === 'hr'
    );
  });
}

function buildDateBlockHeaderText(el: HTMLElement): string {
  const dateIso = el.getAttribute('data-date') || '';
  const title = (el.getAttribute('data-title') || '').trim();
  const startTime = (el.getAttribute('data-start-time') || '').trim();
  const endTime = (el.getAttribute('data-end-time') || '').trim();

  const parts: string[] = [];
  if (dateIso) parts.push(formatDateHeadingIt(dateIso));
  if (startTime) parts.push(endTime ? `${startTime}–${endTime}` : startTime);
  const meta = parts.join(' · ');
  if (title && meta) return `${meta} — ${title}`;
  return title || meta || 'Blocco data';
}

function extractCodeBoxText(el: HTMLElement): string {
  const parts: string[] = [];
  const collect = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node.textContent || '').replace(/\u00a0/g, ' '));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const childEl = node as HTMLElement;
    const tag = childEl.tagName.toLowerCase();
    if (tag === 'br') {
      parts.push('\n');
      return;
    }
    if (tag === 'p' || tag === 'div') {
      if (parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
        parts.push('\n');
      }
      Array.from(childEl.childNodes).forEach(collect);
      parts.push('\n');
      return;
    }
    Array.from(childEl.childNodes).forEach(collect);
  };
  Array.from(el.childNodes).forEach(collect);
  return parts.join('').replace(/\u200B/g, '').replace(/\n+$/, '');
}

export function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('script, style').forEach((el) => el.remove());
  const lines: string[] = [];

  const inlinePlain = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'img') {
      const alt = (el.getAttribute('alt') || '').trim();
      return alt ? `[Immagine: ${alt}]` : '[Immagine]';
    }
    if (tag === 'br') return '\n';
    if (tag === 'a') {
      const text = Array.from(el.childNodes).map(inlinePlain).join('').trim();
      const href = (el.getAttribute('href') || '').trim();
      if (href && isSafeExportUrl(href, false) && href !== text) {
        return text ? `${text} (${href})` : href;
      }
      return text || href;
    }
    return Array.from(el.childNodes).map(inlinePlain).join('');
  };

  const walkList = (listEl: HTMLElement, kind: 'ul' | 'ol' | 'task', depth: number) => {
    const indent = '  '.repeat(depth);
    Array.from(listEl.children).forEach((child, idx) => {
      if (child.tagName.toLowerCase() !== 'li') return;
      const li = child as HTMLElement;
      const checked = li.getAttribute('data-checked') === 'true';
      const prefix =
        kind === 'task'
          ? `${checked ? '[x]' : '[ ]'} `
          : kind === 'ol'
            ? `${idx + 1}. `
            : li.hasAttribute('data-bullet-hidden')
              ? ''
              : '- ';
      const contentHost =
        kind === 'task'
          ? (Array.from(li.children).find((c) => c.tagName.toLowerCase() === 'div') as HTMLElement | undefined) || li
          : li;
      const nestedLists: HTMLElement[] = [];
      const textParts: string[] = [];
      for (const n of Array.from(contentHost.childNodes)) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const t = (n as HTMLElement).tagName.toLowerCase();
          if (t === 'ul' || t === 'ol') {
            nestedLists.push(n as HTMLElement);
            continue;
          }
          if (t === 'label') continue;
        }
        const chunk = inlinePlain(n).trim();
        if (chunk) textParts.push(chunk);
      }
      const itemText = textParts.join(' ').trim();
      if (itemText) {
        lines.push(`${indent}${prefix}${itemText}`);
      }
      for (const nested of nestedLists) {
        const nTag = nested.tagName.toLowerCase();
        const nKind =
          nTag === 'ol' ? 'ol' : nested.getAttribute('data-type') === 'taskList' ? 'task' : 'ul';
        walkList(nested, nKind, depth + 1);
      }
    });
    if (depth === 0) lines.push('');
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || '').replace(/\u200B/g, '').trim();
      if (t) lines.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'div' && el.getAttribute('data-type') === 'date-section') {
      const heading = buildDateBlockHeaderText(el);
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      lines.push(`=== ${heading} ===`);
      Array.from(el.childNodes).forEach((child) => walk(child));
      if (lines[lines.length - 1] !== '') {
        lines.push('');
      }
      return;
    }

    if (
      tag === 'pre' ||
      (tag === 'div' &&
        el.hasAttribute('data-note-textbox') &&
        (el.getAttribute('data-code-box') === 'true' || el.getAttribute('data-code') === 'true'))
    ) {
      const codeText = tag === 'pre' ? (el.textContent || '').replace(/\u200B/g, '') : extractCodeBoxText(el);
      if (codeText.trim()) {
        lines.push(codeText);
        lines.push('');
      }
      return;
    }

    if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr'));
      for (const row of rows) {
        if (row.closest('table') !== el) continue;
        const cells = Array.from(row.children)
          .filter((c) => {
            const ct = c.tagName.toLowerCase();
            return ct === 'th' || ct === 'td';
          })
          .map((cell) => inlinePlain(cell).replace(/\s+/g, ' ').trim());
        if (cells.length > 0) {
          lines.push(cells.join(' | '));
        }
      }
      lines.push('');
      return;
    }

    if (tag === 'blockquote') {
      const inner = htmlToPlainText(el.innerHTML);
      if (inner) {
        inner.split('\n').forEach((line) => lines.push(`> ${line}`));
        lines.push('');
      }
      return;
    }

    if (tag === 'hr') {
      lines.push('---');
      lines.push('');
      return;
    }

    if (tag === 'ul' && el.getAttribute('data-type') === 'taskList') {
      walkList(el, 'task', 0);
      return;
    }

    if (tag === 'ul') {
      walkList(el, 'ul', 0);
      return;
    }

    if (tag === 'ol') {
      walkList(el, 'ol', 0);
      return;
    }

    if (tag === 'img') {
      const alt = (el.getAttribute('alt') || '').trim();
      lines.push(alt ? `[Immagine: ${alt}]` : '[Immagine]');
      return;
    }

    if (tag === 'div' && hasBlockChildren(el)) {
      Array.from(el.childNodes).forEach((child) => walk(child));
      return;
    }

    if (
      tag === 'p' ||
      tag === 'div' ||
      tag === 'h1' ||
      tag === 'h2' ||
      tag === 'h3' ||
      tag === 'h4' ||
      tag === 'h5' ||
      tag === 'h6'
    ) {
      const text = inlinePlain(el).trim();
      lines.push(text);
      return;
    }

    if (tag === 'br') {
      lines.push('');
      return;
    }

    Array.from(el.childNodes).forEach((child) => walk(child));
  };

  Array.from(doc.body.childNodes).forEach((child) => walk(child));
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('script, style').forEach((el) => el.remove());
  const lines: string[] = [];

  const inlineMd = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const alt = (el.getAttribute('alt') || 'immagine').replace(/[\[\]]/g, '');
      return src && isSafeExportUrl(src, true) ? `![${alt}](${src})` : '';
    }
    if (tag === 'code') {
      const code = (el.textContent || '').replace(/\u200B/g, '');
      if (!code) return '';
      const fence = code.includes('`') ? '``' : '`';
      const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
      return `${fence}${pad}${code}${pad}${fence}`;
    }
    const inner = Array.from(el.childNodes).map(inlineMd).join('');
    if (tag === 'a') {
      const href = (el.getAttribute('href') || '').trim();
      const label = inner.trim();
      if (href && isSafeExportUrl(href, false)) {
        return `[${label || href}](${href})`;
      }
      return label;
    }
    if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : '';
    if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : '';
    if (tag === 's' || tag === 'del' || tag === 'strike') return inner ? `~~${inner}~~` : '';
    if (tag === 'u') return inner ? `<u>${inner}</u>` : '';
    if (tag === 'br') return '  \n';
    return inner;
  };

  const walkListMd = (listEl: HTMLElement, kind: 'ul' | 'ol' | 'task', depth: number) => {
    const indent = '  '.repeat(depth);
    Array.from(listEl.children).forEach((child, idx) => {
      if (child.tagName.toLowerCase() !== 'li') return;
      const li = child as HTMLElement;
      const checked = li.getAttribute('data-checked') === 'true';
      const contentHost =
        kind === 'task'
          ? (Array.from(li.children).find((c) => c.tagName.toLowerCase() === 'div') as HTMLElement | undefined) || li
          : li;
      const nestedLists: HTMLElement[] = [];
      const textParts: string[] = [];
      for (const n of Array.from(contentHost.childNodes)) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const t = (n as HTMLElement).tagName.toLowerCase();
          if (t === 'ul' || t === 'ol') {
            nestedLists.push(n as HTMLElement);
            continue;
          }
          if (t === 'label') continue;
        }
        const chunk = inlineMd(n).trim();
        if (chunk) textParts.push(chunk);
      }
      const text = textParts.join(' ').trim();
      if (text) {
        if (kind === 'task') {
          lines.push(`${indent}- [${checked ? 'x' : ' '}] ${text}`);
        } else if (kind === 'ol') {
          lines.push(`${indent}${idx + 1}. ${text}`);
        } else if (li.hasAttribute('data-bullet-hidden') && depth === 0) {
          lines.push('', text, '');
        } else {
          lines.push(`${indent}- ${text}`);
        }
      }
      for (const nested of nestedLists) {
        const nTag = nested.tagName.toLowerCase();
        const nKind =
          nTag === 'ol' ? 'ol' : nested.getAttribute('data-type') === 'taskList' ? 'task' : 'ul';
        walkListMd(nested, nKind, depth + 1);
      }
    });
    if (depth === 0) lines.push('');
  };

  const walkBlock = (node: Node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      const t = (node.textContent || '').replace(/\u200B/g, '').trim();
      if (t) lines.push(t);
      return;
    }
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'div' && el.getAttribute('data-type') === 'date-section') {
      const heading = buildDateBlockHeaderText(el);
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      lines.push(`### ${heading}`);
      lines.push('');
      Array.from(el.childNodes).forEach((child) => walkBlock(child));
      if (lines[lines.length - 1] !== '') {
        lines.push('');
      }
      return;
    }

    if (
      tag === 'pre' ||
      (tag === 'div' &&
        el.hasAttribute('data-note-textbox') &&
        (el.getAttribute('data-code-box') === 'true' || el.getAttribute('data-code') === 'true'))
    ) {
      const rawLang = (el.getAttribute('data-code-lang') || el.getAttribute('data-language') || '').trim();
      const lang = rawLang && rawLang !== 'plain' ? rawLang : '';
      const codeText = tag === 'pre' ? (el.textContent || '').replace(/\u200B/g, '') : extractCodeBoxText(el);
      const fence = codeText.includes('```') ? '~~~~' : '```';
      lines.push(`${fence}${lang}`);
      lines.push(codeText);
      lines.push(fence);
      lines.push('');
      return;
    }

    if (tag === 'table') {
      const directRows = Array.from(el.querySelectorAll('tr')).filter(
        (r) => r.closest('table') === el
      );
      const matrix = directRows
        .map((row) =>
          Array.from(row.children)
            .filter((c) => {
              const ct = c.tagName.toLowerCase();
              return ct === 'th' || ct === 'td';
            })
            .map((cell) =>
              Array.from(cell.childNodes)
                .map(inlineMd)
                .join(' ')
                .replace(/\s+/g, ' ')
                .replace(/\|/g, '\\|')
                .trim()
            )
        )
        .filter((r) => r.length > 0);
      if (matrix.length > 0) {
        const colCount = Math.max(...matrix.map((r) => r.length));
        const padRow = (r: string[]) => {
          const padded = [...r];
          while (padded.length < colCount) padded.push('');
          return `| ${padded.join(' | ')} |`;
        };
        lines.push(padRow(matrix[0]));
        lines.push(`| ${Array(colCount).fill('---').join(' | ')} |`);
        for (let i = 1; i < matrix.length; i++) {
          lines.push(padRow(matrix[i]));
        }
        lines.push('');
      }
      return;
    }

    if (tag === 'blockquote') {
      const innerMd = htmlToMarkdown(el.innerHTML);
      if (innerMd) {
        innerMd.split('\n').forEach((line) => lines.push(line ? `> ${line}` : '>'));
        lines.push('');
      }
      return;
    }

    if (tag === 'hr') {
      lines.push('---');
      lines.push('');
      return;
    }

    if (tag === 'ul' && el.getAttribute('data-type') === 'taskList') {
      walkListMd(el, 'task', 0);
      return;
    }

    if (tag === 'ul') {
      walkListMd(el, 'ul', 0);
      return;
    }

    if (tag === 'ol') {
      walkListMd(el, 'ol', 0);
      return;
    }

    if (/^h[1-6]$/.test(tag)) {
      const hashes = '#'.repeat(Number(tag[1]));
      const text = inlineMd(el).trim();
      if (text) {
        lines.push(`${hashes} ${text}`);
        lines.push('');
      }
      return;
    }

    if (tag === 'div' && hasBlockChildren(el)) {
      Array.from(el.childNodes).forEach((child) => walkBlock(child));
      return;
    }

    const text = inlineMd(el).trim();
    if (text) {
      lines.push(text);
      lines.push('');
    }
  };

  Array.from(doc.body.childNodes).forEach((node) => walkBlock(node));

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeExportDom(root: HTMLElement): void {
  root
    .querySelectorAll('script, style, iframe, object, embed, meta, link, base, form, svg, math')
    .forEach((el) => el.remove());

  root.querySelectorAll('*').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' && !isSafeExportUrl(attr.value, false)) {
        el.removeAttribute(attr.name);
      } else if (name === 'src' && (tag !== 'img' || !isSafeExportUrl(attr.value, true))) {
        el.removeAttribute(attr.name);
      } else if (name === 'style' && /expression\s*\(|url\s*\(|@import|behavior\s*:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

function renderNoteContentHtml(html: string, accentColor: string, accentSubtle: string): string {
  const doc = new DOMParser().parseFromString(sanitizeNoteHtml(html || ''), 'text/html');
  sanitizeExportDom(doc.body);

  // Transform TipTap task lists into Word-friendly clean checklists
  doc.querySelectorAll<HTMLElement>('ul[data-type="taskList"]').forEach((ul) => {
    const table = doc.createElement('table');
    table.className = 'export-layout';
    table.setAttribute('cellpadding', '0');
    table.setAttribute('cellspacing', '0');
    table.setAttribute(
      'style',
      'border-collapse:collapse;margin:4px 0 8px 0;width:100%;border:none;'
    );
    Array.from(ul.children).forEach((li) => {
      const checked = li.getAttribute('data-checked') === 'true';
      const contentEl = li.querySelector('div') || li;
      const tr = doc.createElement('tr');

      const tdBox = doc.createElement('td');
      tdBox.setAttribute(
        'style',
        `width:22px;vertical-align:top;padding:2px 6px 2px 0;font-size:13pt;line-height:1.3;border:none;color:${
          checked ? accentColor : '#757b84'
        };`
      );
      tdBox.textContent = checked ? '☑' : '☐';

      const tdText = doc.createElement('td');
      tdText.setAttribute(
        'style',
        `vertical-align:top;padding:2px 0;font-size:10.5pt;line-height:1.45;border:none;color:${
          checked ? '#6b7280' : '#1b1d20'
        };${checked ? 'text-decoration:line-through;' : ''}`
      );
      tdText.innerHTML = contentEl.innerHTML;
      // Flatten inner <p> margin inside checklist cells
      tdText.querySelectorAll('p').forEach((p) => {
        p.setAttribute('style', 'margin:0;padding:0;');
      });

      tr.appendChild(tdBox);
      tr.appendChild(tdText);
      table.appendChild(tr);
    });
    ul.replaceWith(table);
  });

  // Transform embedded DateSectionBlocks into styled cards matching the myLife UI
  doc.querySelectorAll<HTMLElement>('div[data-type="date-section"]').forEach((block) => {
    const dateIso = block.getAttribute('data-date') || '';
    const title = (block.getAttribute('data-title') || '').trim();
    const startTime = (block.getAttribute('data-start-time') || '').trim();
    const endTime = (block.getAttribute('data-end-time') || '').trim();
    const dateLabel = dateIso ? formatDateHeadingIt(dateIso) : '';
    const timeLabel = startTime ? (endTime ? `${startTime} – ${endTime}` : startTime) : '';

    const wrapper = doc.createElement('table');
    wrapper.className = 'export-layout';
    wrapper.setAttribute('cellpadding', '0');
    wrapper.setAttribute('cellspacing', '0');
    wrapper.setAttribute(
      'style',
      `width:100%;border-collapse:collapse;margin:12px 0;background:${accentSubtle};border:1px solid #d9dce1;border-left:4px solid ${accentColor};`
    );

    const trHead = doc.createElement('tr');
    const tdHead = doc.createElement('td');
    tdHead.setAttribute(
      'style',
      `padding:8px 12px 6px 12px;border:none;border-bottom:1px solid #e2e5ea;font-family:Calibri,'Segoe UI',Arial,sans-serif;`
    );

    let headHtml = `<span style="font-size:10.5pt;font-weight:700;color:${accentColor};">${escapeHtml(
      dateLabel
    )}</span>`;
    if (timeLabel) {
      headHtml += ` <span style="display:inline-block;margin-left:8px;padding:1px 7px;background:#eef1f5;color:${accentColor};font-size:9pt;font-weight:700;">${escapeHtml(
        timeLabel
      )}</span>`;
    }
    if (title) {
      headHtml += ` <span style="margin-left:8px;font-size:10.5pt;font-weight:700;color:#1b1d20;">${escapeHtml(
        title
      )}</span>`;
    }
    tdHead.innerHTML = headHtml;
    trHead.appendChild(tdHead);
    wrapper.appendChild(trHead);

    const trBody = doc.createElement('tr');
    const tdBody = doc.createElement('td');
    tdBody.setAttribute('style', 'padding:8px 12px 10px 12px;border:none;');
    tdBody.innerHTML = block.innerHTML;
    trBody.appendChild(tdBody);
    wrapper.appendChild(trBody);

    block.replaceWith(wrapper);
  });

  // Normalize images so Word renders them cleanly within page bounds
  doc.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    const dataWidth = img.getAttribute('data-width');
    const parsedW = dataWidth ? parseInt(dataWidth, 10) : NaN;
    const widthStyle =
      !Number.isNaN(parsedW) && parsedW > 0 ? `width:${Math.min(parsedW, 560)}px;` : '';
    img.setAttribute(
      'style',
      `${widthStyle}max-width:100%;height:auto;display:block;margin:8px 0;`
    );
  });

  return doc.body.innerHTML;
}

export function exportSingleNoteTxt(note: Note, section: Section): void {
  const dateLabel = formatDateHeadingIt(note.dateIso);
  const headerLines = [
    `Titolo: ${note.title.trim() || 'Nota senza titolo'}`,
    `Sezione: ${section.name}`,
    `Data: ${dateLabel}`,
  ];
  if (note.linkedEvent) {
    const prov = note.linkedEvent.provider === 'google' ? 'Google Calendar' : 'Microsoft Teams';
    const timeStr = formatEventTimeRange(note.linkedEvent.startTime, note.linkedEvent.endTime);
    headerLines.push(`Evento: ${note.linkedEvent.title} (${prov}${timeStr ? `, ${timeStr}` : ''})`);
  }
  const body = htmlToPlainText(note.contentHtml);
  const full = `${headerLines.join('\n')}\n${'-'.repeat(48)}\n\n${body}\n`;
  const fname = `${note.dateIso}_${sanitizeFilename(note.title || 'nota')}.txt`;
  triggerDownload(fname, full, 'text/plain;charset=utf-8');
}

export function exportSingleNoteMarkdown(note: Note, section: Section): void {
  const dateLabel = formatDateHeadingIt(note.dateIso);
  const chunks: string[] = [
    `# ${note.title.trim() || 'Nota senza titolo'}`,
    '',
    `**Sezione:** ${section.name}  `,
    `**Data:** ${dateLabel}`,
  ];
  if (note.linkedEvent) {
    const prov = note.linkedEvent.provider === 'google' ? 'Google Calendar' : 'Microsoft Teams';
    const timeStr = formatEventTimeRange(note.linkedEvent.startTime, note.linkedEvent.endTime);
    chunks.push(`**Evento:** ${note.linkedEvent.title} (${prov}${timeStr ? `, ${timeStr}` : ''})`);
  }
  chunks.push('');
  chunks.push('---');
  chunks.push('');
  chunks.push(htmlToMarkdown(note.contentHtml) || '_(Nota vuota)_');
  chunks.push('');

  const fname = `${note.dateIso}_${sanitizeFilename(note.title || 'nota')}.md`;
  triggerDownload(fname, chunks.join('\n'), 'text/markdown;charset=utf-8');
}

function renderNoteDocument(note: Note, section: Section, format: 'word' | 'pdf'): string {
  const pal = SECTION_PALETTES[section.color] || SECTION_PALETTES.slate;
  const accent = pal.light.primary;
  const accentSubtle = pal.light.subtle;
  const dateLabel = formatDateHeadingIt(note.dateIso);
  const titleText = note.title.trim() || 'Nota senza titolo';
  const bodyHtml = renderNoteContentHtml(note.contentHtml || '<p></p>', accent, accentSubtle);

  let eventHtml = '';
  if (note.linkedEvent) {
    const prov = note.linkedEvent.provider === 'google' ? 'Google Calendar' : 'Microsoft Teams';
    const timeStr = formatEventTimeRange(note.linkedEvent.startTime, note.linkedEvent.endTime, true);
    eventHtml = `<p style="margin:4px 0 0 0;font-size:9.5pt;color:${accent};font-weight:600;">${escapeHtml(
      prov
    )} · ${escapeHtml(note.linkedEvent.title)}${timeStr ? ` (${escapeHtml(timeStr)})` : ''}</p>`;
  }

  const isPdf = format === 'pdf';
  const root = isPdf
    ? '<!doctype html><html lang="it">'
    : '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">';
  const wordSettings = `<!--[if gte mso 9]>
<xml>
  <w:WordDocument>
    <w:View>Print</w:View>
    <w:Zoom>100</w:Zoom>
    <w:DoNotOptimizeForBrowser/>
  </w:WordDocument>
</xml>
<![endif]-->`;
  const pdfPolicy = `<meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src data: blob: https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
  const pdfStyles = `
  @page {
    size: A4;
    @top-center { content: ""; }
    @bottom-center {
      content: counter(page) " / " counter(pages);
      font-family: Calibri, 'Segoe UI', Arial, sans-serif;
      font-size: 9pt;
      color: #5f6670;
    }
  }
  body { overflow-wrap: anywhere; print-color-adjust: exact; }
  h1, h2, h3, header { break-after: avoid; }
  p { orphans: 3; widows: 3; }
  img { max-height: 245mm; object-fit: contain; break-inside: avoid; }
  table:not(.export-layout) { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 8px 0; }
  table:not(.export-layout) > thead > tr > th,
  table:not(.export-layout) > thead > tr > td,
  table:not(.export-layout) > tbody > tr > th,
  table:not(.export-layout) > tbody > tr > td,
  table:not(.export-layout) > tfoot > tr > th,
  table:not(.export-layout) > tfoot > tr > td,
  table:not(.export-layout) > tr > th,
  table:not(.export-layout) > tr > td { border: 1px solid #d9dce1; padding: 4px; vertical-align: top; }
  pre { white-space: pre-wrap; }
`;

  return `${root}
<head>
<meta charset="utf-8" />
${isPdf ? pdfPolicy : wordSettings}
<title>${escapeHtml(titleText)}</title>
<style>
  @page { margin: 2cm; }
  body {
    font-family: Calibri, 'Segoe UI', Arial, sans-serif;
    font-size: 10.5pt;
    line-height: 1.5;
    color: #1b1d20;
    margin: 0;
  }
  p { margin: 0 0 6pt 0; }
  ul, ol { margin: 4pt 0 8pt 18pt; padding: 0; }
  li { margin: 2pt 0; }
  h1 { font-size: 18pt; margin: 0 0 8pt 0; }
  h2 { font-size: 14pt; margin: 12pt 0 6pt 0; }
  h3 { font-size: 11.5pt; margin: 10pt 0 4pt 0; }
${isPdf ? pdfStyles : ''}
</style>
</head>
<body>
  <div style="border-bottom:2px solid ${accent};padding-bottom:10px;margin-bottom:14px;">
    <p style="margin:0 0 4px 0;font-size:9pt;color:#5f6670;">
      <span style="color:${accent};font-weight:700;">● ${escapeHtml(section.name)}</span>
      &nbsp;›&nbsp;${escapeHtml(dateLabel)}
    </p>
    <h1 style="margin:0;font-size:20pt;font-weight:700;color:#111315;">${escapeHtml(titleText)}</h1>
    ${eventHtml}
  </div>
  <div>${bodyHtml}</div>
</body>
</html>`;
}

export function exportSingleNoteWord(note: Note, section: Section): void {
  const fname = `${note.dateIso}_${sanitizeFilename(note.title || 'nota')}.doc`;
  triggerDownload(fname, `\ufeff${renderNoteDocument(note, section, 'word')}`, 'application/msword;charset=utf-8');
}

export function exportSingleNotePdf(note: Note, section: Section): void {
  // Print only the note. The sandbox lets the parent invoke printing without running note scripts.
  const frame = document.createElement('iframe');
  frame.title = 'Esporta nota in PDF';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0';

  let cleanupTimer: number | null = null;
  const cleanup = () => {
    if (cleanupTimer !== null) {
      window.clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    if (frame.isConnected) frame.remove();
  };

  frame.srcdoc = renderNoteDocument(note, section, 'pdf');
  frame.addEventListener('load', () => {
    const printWindow = frame.contentWindow;
    if (!printWindow) {
      cleanup();
      return;
    }

    printWindow.addEventListener('afterprint', cleanup, { once: true });
    cleanupTimer = window.setTimeout(cleanup, 60_000);
    try {
      printWindow.print();
    } catch {
      cleanup();
    }
  }, { once: true });
  document.body.appendChild(frame);
}

export function exportSectionMarkdown(section: Section, notes: Note[]): void {
  const sorted = [...notes]
    .filter((n) => !n.deleted)
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt));

  const chunks: string[] = [
    `# ${section.name}`,
    `_Esportato da myLife il ${format(new Date(), 'd MMMM yyyy, HH:mm', { locale: it })} · ${sorted.length} note_`,
    '',
  ];

  for (const n of sorted) {
    const dateLabel = formatDateHeadingIt(n.dateIso);
    chunks.push(`---`);
    chunks.push(`## ${n.title.trim() || 'Nota senza titolo'}`);
    chunks.push(`**Data:** ${dateLabel}`);
    if (n.linkedEvent) {
      const prov = n.linkedEvent.provider === 'google' ? 'Google Calendar' : 'Microsoft Teams';
      const timeStr = formatEventTimeRange(n.linkedEvent.startTime, n.linkedEvent.endTime);
      chunks.push(
        `**Evento:** ${n.linkedEvent.title} (${prov}${timeStr ? `, ${timeStr}` : ''})`
      );
    }
    chunks.push('');
    chunks.push(htmlToMarkdown(n.contentHtml) || '_(Nota vuota)_');
    chunks.push('');
  }

  const fname = `${sanitizeFilename(section.name)}_${format(new Date(), 'yyyy-MM-dd')}.md`;
  triggerDownload(fname, chunks.join('\n'), 'text/markdown;charset=utf-8');
}

export function exportSectionTxt(section: Section, notes: Note[]): void {
  const sorted = [...notes]
    .filter((n) => !n.deleted)
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt));

  const chunks: string[] = [
    `SEZIONE: ${section.name.toUpperCase()}`,
    `Esportato il ${format(new Date(), 'd MMMM yyyy, HH:mm', { locale: it })} (${sorted.length} note)`,
    '='.repeat(60),
    '',
  ];

  for (const n of sorted) {
    const dateLabel = formatDateHeadingIt(n.dateIso);
    chunks.push(`[${dateLabel}] ${n.title.trim() || 'Nota senza titolo'}`);
    if (n.linkedEvent) {
      const prov = n.linkedEvent.provider === 'google' ? 'Google Calendar' : 'Microsoft Teams';
      const timeStr = formatEventTimeRange(n.linkedEvent.startTime, n.linkedEvent.endTime);
      chunks.push(`Evento: ${n.linkedEvent.title} (${prov}${timeStr ? `, ${timeStr}` : ''})`);
    }
    chunks.push('-'.repeat(48));
    chunks.push(htmlToPlainText(n.contentHtml) || '(Nota vuota)');
    chunks.push('');
    chunks.push('');
  }

  const fname = `${sanitizeFilename(section.name)}_${format(new Date(), 'yyyy-MM-dd')}.txt`;
  triggerDownload(fname, chunks.join('\n'), 'text/plain;charset=utf-8');
}

export function exportRecoveryNote(note: Note): void {
  // JSON retains the exact editor document, including embedded images.
  triggerDownload(`${sanitizeFilename(note.title)}_recupero.json`, JSON.stringify(note, null, 2), 'application/json');
}

import type { Node as PMNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export type CodeLanguage = 'python' | 'c' | 'cpp' | 'sql' | 'plain';

export const CODE_LANGUAGE_OPTIONS: Array<{
  value: CodeLanguage;
  label: string;
  shortLabel: string;
}> = [
  { value: 'python', label: 'Python', shortLabel: 'Python' },
  { value: 'c', label: 'C', shortLabel: 'C' },
  { value: 'cpp', label: 'C++', shortLabel: 'C++' },
  { value: 'sql', label: 'SQL', shortLabel: 'SQL' },
  { value: 'plain', label: 'Testo', shortLabel: 'Testo' },
];

export function normalizeCodeLanguage(raw: unknown): CodeLanguage {
  if (raw === 'python' || raw === 'c' || raw === 'cpp' || raw === 'sql' || raw === 'plain') {
    return raw;
  }
  return 'python';
}

export type TokenType =
  | 'comment'
  | 'string'
  | 'keyword'
  | 'type'
  | 'number'
  | 'function'
  | 'preprocessor'
  | 'decorator'
  | 'builtin';

interface CodeToken {
  start: number;
  end: number;
  type: TokenType;
}

const PYTHON_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'case',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'match',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
]);

const PYTHON_BUILTINS = new Set([
  'abs',
  'all',
  'any',
  'bool',
  'bytes',
  'chr',
  'cls',
  'dict',
  'dir',
  'enumerate',
  'filter',
  'float',
  'frozenset',
  'getattr',
  'hasattr',
  'hash',
  'help',
  'hex',
  'id',
  'input',
  'int',
  'isinstance',
  'issubclass',
  'iter',
  'len',
  'list',
  'map',
  'max',
  'min',
  'next',
  'object',
  'open',
  'ord',
  'pow',
  'print',
  'property',
  'range',
  'repr',
  'reversed',
  'round',
  'self',
  'set',
  'setattr',
  'slice',
  'sorted',
  'staticmethod',
  'str',
  'sum',
  'super',
  'tuple',
  'type',
  'vars',
  'zip',
]);

const C_KEYWORDS = new Set([
  'auto',
  'break',
  'case',
  'const',
  'continue',
  'default',
  'do',
  'else',
  'enum',
  'extern',
  'for',
  'goto',
  'if',
  'inline',
  'register',
  'restrict',
  'return',
  'sizeof',
  'static',
  'struct',
  'switch',
  'typedef',
  'union',
  'volatile',
  'while',
  'NULL',
  'true',
  'false',
]);

const C_TYPES = new Set([
  'void',
  'char',
  'short',
  'int',
  'long',
  'float',
  'double',
  'signed',
  'unsigned',
  'bool',
  '_Bool',
  'size_t',
  'ssize_t',
  'ptrdiff_t',
  'intptr_t',
  'uintptr_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'int64_t',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
  'FILE',
]);

const CPP_EXTRA_KEYWORDS = new Set([
  'alignas',
  'alignof',
  'and',
  'and_eq',
  'asm',
  'bitand',
  'bitor',
  'catch',
  'class',
  'co_await',
  'co_return',
  'co_yield',
  'compl',
  'concept',
  'const_cast',
  'consteval',
  'constexpr',
  'constinit',
  'decltype',
  'delete',
  'dynamic_cast',
  'explicit',
  'export',
  'final',
  'friend',
  'mutable',
  'namespace',
  'new',
  'noexcept',
  'not',
  'not_eq',
  'nullptr',
  'operator',
  'or',
  'or_eq',
  'override',
  'private',
  'protected',
  'public',
  'reinterpret_cast',
  'requires',
  'static_assert',
  'static_cast',
  'template',
  'this',
  'thread_local',
  'throw',
  'try',
  'typeid',
  'typename',
  'using',
  'virtual',
  'xor',
  'xor_eq',
]);

const CPP_EXTRA_TYPES = new Set([
  'wchar_t',
  'char8_t',
  'char16_t',
  'char32_t',
  'string',
  'string_view',
  'vector',
  'array',
  'deque',
  'list',
  'map',
  'unordered_map',
  'set',
  'unordered_set',
  'pair',
  'tuple',
  'optional',
  'variant',
  'span',
  'unique_ptr',
  'shared_ptr',
  'weak_ptr',
  'function',
  'istream',
  'ostream',
  'ifstream',
  'ofstream',
  'stringstream',
]);

const CPP_BUILTINS = new Set(['std', 'cout', 'cin', 'cerr', 'clog', 'endl', 'move', 'forward']);

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isHorizWs(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\u00a0';
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isHexDigit(ch: string): boolean {
  return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

interface ReadNumberOptions {
  allowUnderscore?: boolean;
  allowQuoteSep?: boolean;
  suffixRegex?: RegExp;
}

function readNumber(code: string, start: number, opts: ReadNumberOptions = {}): number {
  let i = start;
  const len = code.length;
  const allowUnderscore = Boolean(opts.allowUnderscore);
  const allowQuoteSep = Boolean(opts.allowQuoteSep);

  const isSep = (pos: number, isValidNext: (ch: string) => boolean): boolean => {
    const c = code[pos];
    if (allowUnderscore && c === '_') return true;
    if (allowQuoteSep && c === "'" && pos + 1 < len && isValidNext(code[pos + 1])) return true;
    return false;
  };

  if (code[i] === '0' && i + 1 < len && (code[i + 1] === 'x' || code[i + 1] === 'X')) {
    i += 2;
    while (i < len && (isHexDigit(code[i]) || isSep(i, isHexDigit))) i++;
  } else if (code[i] === '0' && i + 1 < len && (code[i + 1] === 'b' || code[i + 1] === 'B')) {
    i += 2;
    const isBin = (c: string) => c === '0' || c === '1';
    while (i < len && (isBin(code[i]) || isSep(i, isBin))) i++;
  } else {
    while (i < len && (isDigit(code[i]) || isSep(i, isDigit))) i++;
    if (i < len && code[i] === '.' && i + 1 < len && isDigit(code[i + 1])) {
      i++;
      while (i < len && (isDigit(code[i]) || isSep(i, isDigit))) i++;
    }
    if (i < len && (code[i] === 'e' || code[i] === 'E')) {
      let j = i + 1;
      if (j < len && (code[j] === '+' || code[j] === '-')) j++;
      if (j < len && isDigit(code[j])) {
        i = j;
        while (i < len && (isDigit(code[i]) || isSep(i, isDigit))) i++;
      }
    }
  }
  if (opts.suffixRegex) {
    while (i < len && opts.suffixRegex.test(code[i])) i++;
  }
  return i;
}

function tokenizePython(code: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = code.length;
  let i = 0;

  while (i < len) {
    const ch = code[i];

    // Line comment
    if (ch === '#') {
      const start = i;
      while (i < len && code[i] !== '\n') i++;
      tokens.push({ start, end: i, type: 'comment' });
      continue;
    }

    // String with optional prefix (f, r, b, u, fr, rf, br, rb)
    let strPrefixEnd = i;
    if (/[fFrRbBuU]/.test(ch)) {
      let p = i;
      while (p < len && p - i < 2 && /[fFrRbBuU]/.test(code[p])) p++;
      if (p < len && (code[p] === '"' || code[p] === "'")) {
        strPrefixEnd = p;
      }
    }
    if (code[strPrefixEnd] === '"' || code[strPrefixEnd] === "'") {
      const start = i;
      const quote = code[strPrefixEnd];
      const isTriple =
        code[strPrefixEnd + 1] === quote && code[strPrefixEnd + 2] === quote;
      i = strPrefixEnd + (isTriple ? 3 : 1);
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (isTriple) {
          if (code[i] === quote && code[i + 1] === quote && code[i + 2] === quote) {
            i += 3;
            break;
          }
        } else {
          if (code[i] === quote || code[i] === '\n') {
            if (code[i] === quote) i++;
            break;
          }
        }
        i++;
      }
      tokens.push({ start, end: Math.min(i, len), type: 'string' });
      continue;
    }

    // Decorator (only valid after optional leading indentation at start of line)
    if (ch === '@') {
      let lineStart = i - 1;
      while (lineStart >= 0 && isHorizWs(code[lineStart])) {
        lineStart--;
      }
      if (lineStart < 0 || code[lineStart] === '\n') {
        let j = i + 1;
        if (j < len && isIdentStart(code[j])) {
          while (j < len && (isIdentPart(code[j]) || code[j] === '.')) j++;
          tokens.push({ start: i, end: j, type: 'decorator' });
          i = j;
          continue;
        }
      }
    }

    // Number
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(code[i + 1]))) {
      const start = i;
      i = readNumber(code, i, { allowUnderscore: true, suffixRegex: /^[jJ]$/ });
      tokens.push({ start, end: i, type: 'number' });
      continue;
    }

    // Identifier / keyword / builtin / function call
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(code[i])) i++;
      const word = code.slice(start, i);
      if (PYTHON_KEYWORDS.has(word)) {
        tokens.push({ start, end: i, type: 'keyword' });
      } else if (PYTHON_BUILTINS.has(word)) {
        tokens.push({ start, end: i, type: 'builtin' });
      } else {
        // Check if followed by '(' -> function call / definition name
        let k = i;
        while (k < len && isHorizWs(code[k])) k++;
        if (k < len && code[k] === '(') {
          tokens.push({ start, end: i, type: 'function' });
        }
      }
      continue;
    }

    i++;
  }

  return tokens;
}

function tokenizeCLike(code: string, isCpp: boolean): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = code.length;
  let i = 0;

  while (i < len) {
    const ch = code[i];

    // Single-line comment //
    if (ch === '/' && i + 1 < len && code[i + 1] === '/') {
      const start = i;
      while (i < len && code[i] !== '\n') i++;
      tokens.push({ start, end: i, type: 'comment' });
      continue;
    }

    // Multi-line comment /* ... */
    if (ch === '/' && i + 1 < len && code[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len) {
        if (code[i] === '*' && i + 1 < len && code[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      tokens.push({ start, end: Math.min(i, len), type: 'comment' });
      continue;
    }

    // Preprocessor directive (#include, #define, ...)
    if (ch === '#') {
      // Check only whitespace since start of line
      let lineStart = i - 1;
      while (lineStart >= 0 && isHorizWs(code[lineStart])) {
        lineStart--;
      }
      if (lineStart < 0 || code[lineStart] === '\n') {
        const start = i;
        i++;
        while (i < len && isHorizWs(code[i])) i++;
        const wordStart = i;
        while (i < len && isIdentPart(code[i])) i++;
        const directive = code.slice(wordStart, i);
        tokens.push({ start, end: i, type: 'preprocessor' });

        // Highlight <header.h> after #include
        if (directive === 'include') {
          let k = i;
          while (k < len && isHorizWs(code[k])) k++;
          if (k < len && code[k] === '<') {
            const hStart = k;
            k++;
            while (k < len && code[k] !== '>' && code[k] !== '\n') k++;
            if (k < len && code[k] === '>') k++;
            tokens.push({ start: hStart, end: k, type: 'string' });
            i = k;
          }
        }
        continue;
      }
    }

    // String or char literal
    if (ch === '"' || ch === "'") {
      const start = i;
      const quote = ch;
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote || code[i] === '\n') {
          if (code[i] === quote) i++;
          break;
        }
        i++;
      }
      tokens.push({ start, end: Math.min(i, len), type: 'string' });
      continue;
    }

    // Number
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(code[i + 1]))) {
      const start = i;
      i = readNumber(code, i, { allowQuoteSep: isCpp, suffixRegex: /^[uUlLfF]$/ });
      tokens.push({ start, end: i, type: 'number' });
      continue;
    }

    // Identifier / keyword / type / builtin / function
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(code[i])) i++;
      const word = code.slice(start, i);
      if (C_KEYWORDS.has(word) || (isCpp && CPP_EXTRA_KEYWORDS.has(word))) {
        tokens.push({ start, end: i, type: 'keyword' });
      } else if (C_TYPES.has(word) || (isCpp && CPP_EXTRA_TYPES.has(word))) {
        tokens.push({ start, end: i, type: 'type' });
      } else if (isCpp && CPP_BUILTINS.has(word)) {
        tokens.push({ start, end: i, type: 'builtin' });
      } else {
        let k = i;
        while (k < len && isHorizWs(code[k])) k++;
        if (k < len && code[k] === '(') {
          tokens.push({ start, end: i, type: 'function' });
        }
      }
      continue;
    }

    i++;
  }

  return tokens;
}

const SQL_KEYWORDS = new Set([
  'ADD',
  'ALL',
  'ALTER',
  'ANALYZE',
  'AND',
  'AS',
  'ASC',
  'BEGIN',
  'BETWEEN',
  'BY',
  'CASE',
  'CAST',
  'CHECK',
  'COLUMN',
  'COMMIT',
  'CONSTRAINT',
  'CREATE',
  'CROSS',
  'DATABASE',
  'DEFAULT',
  'DELETE',
  'DESC',
  'DISTINCT',
  'DROP',
  'ELSE',
  'END',
  'EXCEPT',
  'EXISTS',
  'EXPLAIN',
  'FALSE',
  'FETCH',
  'FOLLOWING',
  'FOREIGN',
  'FROM',
  'FULL',
  'GRANT',
  'GROUP',
  'HAVING',
  'IF',
  'ILIKE',
  'IN',
  'INDEX',
  'INNER',
  'INSERT',
  'INTERSECT',
  'INTO',
  'IS',
  'JOIN',
  'KEY',
  'LEFT',
  'LIKE',
  'LIMIT',
  'MATCHED',
  'MERGE',
  'NOT',
  'NULL',
  'OFFSET',
  'ON',
  'OR',
  'ORDER',
  'OUTER',
  'OVER',
  'PARTITION',
  'PRECEDING',
  'PRIMARY',
  'QUALIFY',
  'RANGE',
  'RECURSIVE',
  'REFERENCES',
  'REPLACE',
  'RETURNING',
  'REVOKE',
  'RIGHT',
  'ROLLBACK',
  'ROWS',
  'SCHEMA',
  'SELECT',
  'SET',
  'SHOW',
  'TABLE',
  'TEMP',
  'TEMPORARY',
  'THEN',
  'TOP',
  'TRUE',
  'TRUNCATE',
  'UNBOUNDED',
  'UNION',
  'UNIQUE',
  'UPDATE',
  'USE',
  'USING',
  'VALUES',
  'VIEW',
  'WHEN',
  'WHERE',
  'WINDOW',
  'WITH',
]);

const SQL_TYPES = new Set([
  'ARRAY',
  'BIGINT',
  'BINARY',
  'BIT',
  'BLOB',
  'BOOL',
  'BOOLEAN',
  'BYTEA',
  'CHAR',
  'CLOB',
  'DATE',
  'DATETIME',
  'DECIMAL',
  'DOUBLE',
  'FLOAT',
  'INT',
  'INT64',
  'INTEGER',
  'INTERVAL',
  'JSON',
  'JSONB',
  'MAP',
  'NCHAR',
  'NUMERIC',
  'NVARCHAR',
  'REAL',
  'SERIAL',
  'SMALLINT',
  'STRING',
  'STRUCT',
  'TEXT',
  'TIME',
  'TIMESTAMP',
  'TINYINT',
  'UUID',
  'VARBINARY',
  'VARCHAR',
]);

const SQL_BUILTINS = new Set([
  'ABS',
  'ARRAY_AGG',
  'AVG',
  'CEIL',
  'CEILING',
  'COALESCE',
  'CONCAT',
  'CONCAT_WS',
  'COUNT',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CURRENT_TIMESTAMP',
  'DATE_ADD',
  'DATE_DIFF',
  'DATE_FORMAT',
  'DATE_SUB',
  'DATE_TRUNC',
  'DATEDIFF',
  'DENSE_RANK',
  'EXTRACT',
  'FIRST_VALUE',
  'FLOOR',
  'FORMAT_DATE',
  'GREATEST',
  'IFNULL',
  'LAG',
  'LAST_VALUE',
  'LEAD',
  'LEAST',
  'LEN',
  'LENGTH',
  'LISTAGG',
  'LOWER',
  'LTRIM',
  'MAX',
  'MIN',
  'NOW',
  'NTILE',
  'NULLIF',
  'NVL',
  'PARSE_DATE',
  'RANK',
  'REGEXP_EXTRACT',
  'REGEXP_LIKE',
  'REGEXP_REPLACE',
  'ROUND',
  'ROW_NUMBER',
  'RTRIM',
  'SPLIT',
  'STRING_AGG',
  'SUBSTR',
  'SUBSTRING',
  'SUM',
  'TO_CHAR',
  'TO_DATE',
  'TO_TIMESTAMP',
  'TRIM',
  'UPPER',
]);

function tokenizeSql(code: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = code.length;
  let i = 0;

  while (i < len) {
    const ch = code[i];

    // Single-line comment -- ...
    if (ch === '-' && i + 1 < len && code[i + 1] === '-') {
      const start = i;
      while (i < len && code[i] !== '\n') i++;
      tokens.push({ start, end: i, type: 'comment' });
      continue;
    }

    // Multi-line comment /* ... */
    if (ch === '/' && i + 1 < len && code[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len) {
        if (code[i] === '*' && i + 1 < len && code[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      tokens.push({ start, end: Math.min(i, len), type: 'comment' });
      continue;
    }

    // Single-quoted SQL string ('...' with ANSI '' escape)
    if (ch === "'") {
      const start = i;
      i++;
      while (i < len) {
        if (code[i] === "'" && i + 1 < len && code[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (code[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ start, end: Math.min(i, len), type: 'string' });
      continue;
    }

    // Backtick or double-quoted identifier (`col` or "col")
    if (ch === '`' || ch === '"') {
      const start = i;
      const quote = ch;
      i++;
      while (i < len && code[i] !== quote && code[i] !== '\n') i++;
      if (i < len && code[i] === quote) i++;
      tokens.push({ start, end: Math.min(i, len), type: 'builtin' });
      continue;
    }

    // Number
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(code[i + 1]))) {
      const start = i;
      i = readNumber(code, i, {});
      tokens.push({ start, end: i, type: 'number' });
      continue;
    }

    // Identifier / SQL keyword / type / builtin / function call (case-insensitive)
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(code[i])) i++;
      const upper = code.slice(start, i).toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        tokens.push({ start, end: i, type: 'keyword' });
      } else if (SQL_TYPES.has(upper)) {
        tokens.push({ start, end: i, type: 'type' });
      } else if (SQL_BUILTINS.has(upper)) {
        tokens.push({ start, end: i, type: 'builtin' });
      } else {
        let k = i;
        while (k < len && (code[k] === ' ' || code[k] === '\t')) k++;
        if (k < len && code[k] === '(') {
          tokens.push({ start, end: i, type: 'function' });
        }
      }
      continue;
    }

    i++;
  }

  return tokens;
}

export function tokenizeCode(code: string, lang: CodeLanguage): CodeToken[] {
  if (!code || lang === 'plain') return [];
  if (lang === 'python') return tokenizePython(code);
  if (lang === 'c') return tokenizeCLike(code, false);
  if (lang === 'sql') return tokenizeSql(code);
  return tokenizeCLike(code, true);
}

type CachedCodeTokenSpan = {
  relFrom: number;
  relTo: number;
  className: string;
};

// ProseMirror nodes are immutable persistent tree nodes, so unchanged code boxes
// keep the same object identity across transactions and can reuse their token spans.
const codeBoxTokenCache = new WeakMap<PMNode, CachedCodeTokenSpan[]>();

/**
 * Builds ProseMirror inline syntax-highlighting decorations for every `resizableTextBox`
 * node with `isCode: true` in the document.
 * Handles multi-line tokens (e.g. C/C++ block comments and Python triple-quoted strings)
 * seamlessly across paragraphs while mapping offsets back to exact ProseMirror positions.
 */
export function buildCodeBoxDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== 'resizableTextBox') return true;
    if (!node.attrs?.isCode) return false;

    const lang = normalizeCodeLanguage(node.attrs.codeLang);
    if (lang === 'plain') return false;

    let cachedSpans = codeBoxTokenCache.get(node);
    if (!cachedSpans) {
      // Collect text segments inside this code box with offsets relative to the box node start
      const segments: Array<{ textStart: number; textEnd: number; relStart: number }> = [];
      let fullText = '';
      let isFirstBlock = true;

      node.descendants((child, childRelPos) => {
        if (child.isTextblock) {
          if (!isFirstBlock) {
            fullText += '\n';
          }
          isFirstBlock = false;
          return true;
        }
        if (child.isText && child.text) {
          const textStart = fullText.length;
          fullText += child.text;
          const relStart = 1 + childRelPos;
          segments.push({ textStart, textEnd: fullText.length, relStart });
          return false;
        }
        if (child.type.name === 'hardBreak') {
          fullText += '\n';
          return false;
        }
        return true;
      });

      cachedSpans = [];
      if (fullText && segments.length > 0) {
        const tokens = tokenizeCode(fullText, lang);
        let segIdx = 0;
        for (const tok of tokens) {
          while (segIdx < segments.length && segments[segIdx].textEnd <= tok.start) {
            segIdx++;
          }
          const className = `code-tok code-tok-${tok.type}`;
          for (let j = segIdx; j < segments.length; j++) {
            const seg = segments[j];
            if (seg.textStart >= tok.end) break;
            const overlapStart = Math.max(tok.start, seg.textStart);
            const overlapEnd = Math.min(tok.end, seg.textEnd);
            if (overlapEnd > overlapStart) {
              cachedSpans.push({
                relFrom: seg.relStart + (overlapStart - seg.textStart),
                relTo: seg.relStart + (overlapEnd - seg.textStart),
                className,
              });
            }
          }
        }
      }

      codeBoxTokenCache.set(node, cachedSpans);
    }

    for (let i = 0; i < cachedSpans.length; i++) {
      const span = cachedSpans[i];
      decorations.push(
        Decoration.inline(pos + span.relFrom, pos + span.relTo, {
          class: span.className,
        })
      );
    }

    return false;
  });

  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

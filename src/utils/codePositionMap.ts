const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);
const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with', 'switch', 'catch']);
// Words a string literal may directly follow without whitespace (`return"x"`,
// `export default"x"`, `import'x'`, `as'name'`, and the quoted method names of
// minified code: `get"a-b"(){}`). After any other word, a quote is not a string start.
const STRING_PREFIX_WORDS = new Set([
  ...REGEX_PREFIX_KEYWORDS,
  'accessor',
  'as',
  'async',
  'default',
  'export',
  'extends',
  'from',
  'get',
  'import',
  'is',
  'keyof',
  'module',
  'of',
  'readonly',
  'satisfies',
  'set',
  'static',
]);

// The scanner tests every character, so ASCII is answered by char code and only
// other characters reach the equivalent Unicode regex.
function isWhitespace(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  if (code < 128) return code === 32 || (code >= 9 && code <= 13);
  return /\s/.test(char);
}

function isAsciiLetter(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isIdentifierStart(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code < 128) return isAsciiLetter(code) || code === 36 || code === 95;
  return /[$_\p{ID_Start}]/u.test(char);
}

function isIdentifierPart(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  if (code < 128) return isAsciiLetter(code) || isAsciiDigit(code) || code === 36 || code === 95;
  return /[$_\u200C\u200D\p{ID_Continue}]/u.test(char);
}

function isRegexFlag(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  if (code < 128) return isAsciiLetter(code) || isAsciiDigit(code) || code === 36 || code === 95;
  return /[$_\p{ID_Continue}]/u.test(char);
}

function isNumberPart(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 95 || code === 46;
}

function isJsxClosingTagSlash(code: string, slashIndex: number): boolean {
  if (code[slashIndex - 1] !== '<') return false;

  let cursor = slashIndex + 1;
  while (isWhitespace(code[cursor])) cursor++;
  if (code[cursor] === '>') return true;

  const tagStart = cursor;
  while (/[-:.$_\u200C\u200D\p{ID_Continue}]/u.test(code[cursor] || '')) cursor++;
  if (cursor === tagStart) return false;
  while (isWhitespace(code[cursor])) cursor++;

  return code[cursor] === '>';
}

function previousCodeChar(code: string, index: number, positions: Uint8Array): string | undefined {
  let previous = index - 1;
  while (previous >= 0 && (isWhitespace(code[previous]) || !positions[previous])) previous--;
  return previous >= 0 ? code[previous] : undefined;
}

/**
 * A quote right after a word that cannot precede a string is not a string start:
 * an identifier followed by a string literal is a syntax error, so this is JSX
 * text such as the apostrophe in `<p>Don't</p>`.
 */
function followsNonPrefixWord(code: string, quoteIndex: number): boolean {
  if (!isIdentifierPart(code[quoteIndex - 1])) return false;
  let wordStart = quoteIndex - 1;
  while (wordStart > 0 && isIdentifierPart(code[wordStart - 1])) wordStart--;
  return !STRING_PREFIX_WORDS.has(code.slice(wordStart, quoteIndex));
}

/**
 * End (exclusive) of the quoted string opening at `start`, or `undefined` when the
 * quote cannot open one. A JavaScript string literal cannot contain a raw line
 * break, so a quote left open at the end of its line is JSX text (`<p>Don't</p>`)
 * rather than a string; scanning on would mask everything up to the next quote of
 * the same kind, possibly at the end of the file. A JSX attribute value
 * (`title="…"`, after `=`) may span lines and keeps scanning to its closing quote,
 * or stays masked through EOF when it has none.
 */
function findQuotedStringEnd(
  code: string,
  start: number,
  positions: Uint8Array
): number | undefined {
  if (followsNonPrefixWord(code, start)) return undefined;
  const quote = code[start];
  let index = start + 1;
  let canSpanLines: boolean | undefined;
  while (index < code.length) {
    const char = code[index];
    if (char === '\\') {
      // A line continuation may be `\` followed by CRLF.
      index += code[index + 1] === '\r' && code[index + 2] === '\n' ? 3 : 2;
      continue;
    }
    if (char === quote) return index + 1;
    if (char === '\n' || char === '\r') {
      canSpanLines ??= previousCodeChar(code, start, positions) === '=';
      if (!canSpanLines) return undefined;
    }
    index++;
  }
  // The end of the file ends the line too.
  canSpanLines ??= previousCodeChar(code, start, positions) === '=';
  return canSpanLines ? code.length : undefined;
}

const JSX_NAME_PART = String.raw`[$_\p{ID_Start}][-$‌‍\p{ID_Continue}]*`;
const JSX_NAME_RE = new RegExp(`${JSX_NAME_PART}(?:[:.]${JSX_NAME_PART})*`, 'uy');

function readJsxName(code: string, index: number): string | undefined {
  JSX_NAME_RE.lastIndex = index;
  return JSX_NAME_RE.exec(code)?.[0];
}

/** Index after the `}` matching the `{` at `open`, skipping strings; else undefined. */
function skipBalancedBraces(code: string, open: number): number | undefined {
  let depth = 0;
  for (let index = open; index < code.length; index++) {
    const char = code[index];
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index + 1;
    else if (char === '"' || char === "'" || char === '`') {
      for (index++; index < code.length && code[index] !== char; index++) {
        if (code[index] === '\\') index++;
        else if (char !== '`' && (code[index] === '\n' || code[index] === '\r')) return undefined;
      }
    }
  }
  return undefined;
}

/**
 * The JSX opening tag (or fragment) at `<`, when it is well-formed: a name, then
 * attributes (`name`, `name="…"`, `name={…}`, `{...spread}`), then `>` or `/>`.
 * Anything else (`1 <<f`, `<T,>() =>`, `a <b)`) is not JSX.
 */
function readJsxOpeningTag(
  code: string,
  ltIndex: number
): { name: string; end: number; selfClosing: boolean } | undefined {
  const name = code[ltIndex + 1] === '>' ? '' : readJsxName(code, ltIndex + 1);
  if (name === undefined) return undefined;
  let cursor = ltIndex + 1 + name.length;
  while (cursor < code.length) {
    while (isWhitespace(code[cursor])) cursor++;
    const char = code[cursor];
    if (char === '>') return { name, end: cursor + 1, selfClosing: false };
    if (char === '/') {
      return code[cursor + 1] === '>' && name
        ? { name, end: cursor + 2, selfClosing: true }
        : undefined;
    }
    if (!name) return undefined;
    if (char === '{') {
      const end = skipBalancedBraces(code, cursor);
      if (end === undefined) return undefined;
      cursor = end;
      continue;
    }
    const attribute = readJsxName(code, cursor);
    if (!attribute) return undefined;
    cursor += attribute.length;
    while (isWhitespace(code[cursor])) cursor++;
    if (code[cursor] !== '=') continue;
    cursor++;
    while (isWhitespace(code[cursor])) cursor++;
    const value = code[cursor];
    if (value === '"' || value === "'") {
      const close = code.indexOf(value, cursor + 1);
      if (close === -1) return undefined;
      cursor = close + 1;
    } else if (value === '{') {
      const end = skipBalancedBraces(code, cursor);
      if (end === undefined) return undefined;
      cursor = end;
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** End (exclusive) of the JSX closing tag (`</name>`, `</>`) at `<`, else undefined. */
function readJsxClosingTagEnd(code: string, ltIndex: number): number | undefined {
  if (code[ltIndex + 1] !== '/') return undefined;
  let cursor = ltIndex + 2;
  while (isWhitespace(code[cursor])) cursor++;
  JSX_NAME_RE.lastIndex = cursor;
  const name = JSX_NAME_RE.exec(code)?.[0];
  if (name) cursor += name.length;
  while (isWhitespace(code[cursor])) cursor++;
  return code[cursor] === '>' ? cursor + 1 : undefined;
}

type ScanContext =
  /** Inside `${…}` of the template literal that starts at `start`. */
  | { kind: 'template'; start: number; braceDepth: number }
  /** Inside a JSX `{…}` (attribute value, spread or child). */
  | { kind: 'jsxExpression'; braceDepth: number }
  /** Between `<name` and the `>` or `/>` that ends the opening tag. */
  | { kind: 'jsxTag'; name: string }
  /** Between an opening tag and its closing tag. */
  | { kind: 'jsxChildren' };

/**
 * Whether `</name>` occurs at or after `index`. Searches are cached per name in
 * `found`, so the file is scanned about once per element name.
 */
function hasClosingTagAfter(
  code: string,
  name: string,
  index: number,
  found: Map<string, number>
): boolean {
  const cached = found.get(name);
  if (cached !== undefined && (cached === -1 || cached >= index)) return cached !== -1;
  const pattern = new RegExp(`</\\s*${name.replace(/[$.]/g, '\\$&')}\\s*>`, 'g');
  pattern.lastIndex = index;
  const next = pattern.exec(code)?.index ?? -1;
  found.set(name, next);
  return next !== -1;
}

/**
 * `<name` in expression position is JSX only if the element can end: its tag
 * self-closes, or `</name>` follows somewhere. TypeScript generics (`<T,>() =>`)
 * and type assertions (`<T>value`) have no closing tag, so they stay code.
 * Pushes the tag context and returns the index after the tag name, or -1.
 */
function enterJsxElement(
  code: string,
  ltIndex: number,
  contexts: ScanContext[],
  closingTags: Map<string, number>
): number {
  const tag = readJsxOpeningTag(code, ltIndex);
  if (!tag || (!tag.selfClosing && !hasClosingTagAfter(code, tag.name, tag.end, closingTags))) {
    return -1;
  }
  contexts.push({ kind: 'jsxTag', name: tag.name });
  return ltIndex + 1 + tag.name.length;
}

/**
 * Mark comments, string/template literals, regular expressions and JSX text as
 * non-code.
 */
export function createCodePositionMap(
  code: string,
  onComment?: (start: number, end: number) => void
): Uint8Array {
  const positions = new Uint8Array(code.length).fill(1);
  const mask = (start: number, end: number) => {
    positions.fill(0, start, end);
  };
  let canStartRegex = true;
  let pendingControlParen: string | undefined;
  const controlParens: boolean[] = [];
  let templateStart: number | undefined;
  const contexts: ScanContext[] = [];

  // Earliest `</name>` at or after the last search, per element name (-1: none).
  const closingTags = new Map<string, number>();

  for (let index = 0; index < code.length;) {
    const char = code[index];
    const next = code[index + 1];

    if (templateStart !== undefined) {
      if (char === '\\') {
        index += 2;
      } else if (char === '`') {
        mask(templateStart, ++index);
        templateStart = undefined;
        canStartRegex = false;
      } else if (char === '$' && next === '{') {
        contexts.push({ kind: 'template', start: templateStart, braceDepth: 0 });
        templateStart = undefined;
        canStartRegex = true;
        index += 2;
      } else {
        index++;
      }
      continue;
    }

    const context = contexts.length ? contexts[contexts.length - 1] : undefined;
    if (context?.kind === 'jsxChildren') {
      if (char === '{') {
        contexts.push({ kind: 'jsxExpression', braceDepth: 0 });
        canStartRegex = true;
        index++;
        continue;
      }
      if (char === '<') {
        const closingEnd = readJsxClosingTagEnd(code, index);
        if (closingEnd !== undefined) {
          contexts.pop();
          index = closingEnd;
          // The parent's children continue, or the element was an operand.
          canStartRegex = false;
          continue;
        }
        const tagNameEnd = enterJsxElement(code, index, contexts, closingTags);
        if (tagNameEnd !== -1) {
          index = tagNameEnd;
          continue;
        }
      }
      // JSX text: quotes, `//` and `/*` in it are text.
      mask(index, index + 1);
      index++;
      continue;
    }

    if (isWhitespace(char)) {
      index++;
      continue;
    }
    if (char === '/' && next === '/') {
      const start = index;
      index += 2;
      while (index < code.length && code[index] !== '\n' && code[index] !== '\r') index++;
      mask(start, index);
      onComment?.(start, index);
      continue;
    }
    if (char === '/' && next === '*') {
      const start = index;
      index += 2;
      while (index < code.length && !(code[index] === '*' && code[index + 1] === '/')) index++;
      index = Math.min(code.length, index + 2);
      mask(start, index);
      onComment?.(start, index);
      continue;
    }
    if (context?.kind === 'jsxTag') {
      if (char === '"' || char === "'") {
        // A JSX attribute string has no escapes and may span lines.
        const close = code.indexOf(char, index + 1);
        const end = close === -1 ? code.length : close + 1;
        mask(index, end);
        index = end;
      } else if (char === '{') {
        contexts.push({ kind: 'jsxExpression', braceDepth: 0 });
        canStartRegex = true;
        index++;
      } else if (char === '/' && code[index + 1] === '>') {
        contexts.pop();
        index += 2;
        canStartRegex = false;
      } else if (char === '>') {
        contexts.pop();
        index++;
        if (hasClosingTagAfter(code, context.name, index, closingTags)) {
          contexts.push({ kind: 'jsxChildren' });
        } else {
          // Not JSX after all (`<T>value`, `<T,>() => …`): `>` was an operator.
          canStartRegex = true;
        }
      } else {
        index++;
      }
      continue;
    }
    const controlKeyword = pendingControlParen;
    pendingControlParen = undefined;
    if (char === '<' && next === '<') {
      // A shift operator; JSX cannot start inside it.
      index += 2;
      canStartRegex = true;
      continue;
    }
    if (char === '<' && canStartRegex) {
      const tagNameEnd = enterJsxElement(code, index, contexts, closingTags);
      if (tagNameEnd !== -1) {
        index = tagNameEnd;
        continue;
      }
    }
    if (char === '`') {
      templateStart = index++;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = findQuotedStringEnd(code, index, positions);
      if (end === undefined) {
        // Not a string literal: JSX text such as `<p>Don't</p>`. Treat the quote
        // as an ordinary character so it cannot mask the code that follows.
        index++;
        canStartRegex = false;
        continue;
      }
      mask(index, end);
      index = end;
      canStartRegex = false;
      continue;
    }
    if (char === '/' && canStartRegex && !isJsxClosingTagSlash(code, index)) {
      const start = index;
      let cursor = index + 1;
      let escaped = false;
      let inCharacterClass = false;
      let closed = false;
      for (; cursor < code.length; cursor++) {
        const regexChar = code[cursor];
        if (regexChar === '\n' || regexChar === '\r') break;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (regexChar === '\\') {
          escaped = true;
          continue;
        }
        if (regexChar === '[') {
          inCharacterClass = true;
          continue;
        }
        if (regexChar === ']' && inCharacterClass) {
          inCharacterClass = false;
          continue;
        }
        if (regexChar === '/' && !inCharacterClass) {
          cursor++;
          while (isRegexFlag(code[cursor])) cursor++;
          closed = true;
          break;
        }
      }
      if (closed) {
        mask(start, cursor);
        index = cursor;
        canStartRegex = false;
        continue;
      }
    }
    if (isIdentifierStart(char)) {
      const start = index++;
      while (isIdentifierPart(code[index])) index++;
      const word = code.slice(start, index);
      const isControlParen = CONTROL_PAREN_KEYWORDS.has(word);
      canStartRegex = REGEX_PREFIX_KEYWORDS.has(word);
      if (isControlParen || canStartRegex) {
        let previous = start - 1;
        while (previous >= 0 && (isWhitespace(code[previous]) || !positions[previous])) previous--;
        // A property named `if`/`else`/etc. is not a keyword: `a.else / 2` is a division.
        // A spread (`...await /re/`) keeps the keyword.
        if (code[previous] === '.' && code[previous - 1] !== '.') canStartRegex = false;
        else if (isControlParen) pendingControlParen = word;
        else if (word === 'await' && controlKeyword === 'for') pendingControlParen = controlKeyword;
      }
      continue;
    }
    if (isAsciiDigit(char.charCodeAt(0))) {
      index++;
      while (isNumberPart(code[index])) index++;
      canStartRegex = false;
      continue;
    }
    if ((char === '+' || char === '-') && next === char) {
      index += 2;
      continue;
    }
    if (char === '!' && next !== '=') {
      index++;
      continue;
    }
    // Here the innermost context, if any, is a template or JSX expression.
    if (context && char === '{') {
      (context as { braceDepth: number }).braceDepth++;
    } else if (context && char === '}') {
      const expression = context as Extract<ScanContext, { braceDepth: number }>;
      if (expression.braceDepth === 0) {
        contexts.pop();
        if (expression.kind === 'template') templateStart = expression.start;
        else canStartRegex = false;
        index++;
        continue;
      }
      expression.braceDepth--;
    }
    if (char === '(') {
      controlParens.push(controlKeyword !== undefined);
      canStartRegex = true;
    } else if (char === ')') {
      // A control condition is followed by a statement, which may start with a regex.
      canStartRegex = controlParens.pop() === true;
    } else if (char === ']' || char === '}') {
      canStartRegex = false;
    } else if (char !== '.') {
      canStartRegex = true;
    }
    index++;
  }

  // Keep an unterminated template or interpolation masked through EOF.
  const unfinishedTemplateStart =
    contexts.find((context) => context.kind === 'template')?.start ?? templateStart;
  if (unfinishedTemplateStart !== undefined) mask(unfinishedTemplateStart, code.length);

  return positions;
}

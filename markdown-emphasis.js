const MARKERS = ['***', '___', '**', '__', '~~', '*', '_'];
const HORIZONTAL_SPACE = /[\t \u00a0]/;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

function isEscaped(source, index) {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function markerRunLength(source, index, marker) {
  const character = marker[0];
  let start = index;
  let end = index;
  while (start > 0 && source[start - 1] === character) start -= 1;
  while (end < source.length && source[end] === character) end += 1;
  return { start, end, length: end - start };
}

function isWordCharacter(character) {
  return Boolean(character && /[\p{L}\p{N}]/u.test(character));
}

function underscoreBoundaryIsValid(source, index, marker, closing = false) {
  if (!marker.startsWith('_')) return true;
  const before = source[index - 1] || '';
  const after = source[index + marker.length] || '';
  if (closing) return !isWordCharacter(after);
  return !isWordCharacter(before);
}

function isListBullet(source, index, marker) {
  if (marker !== '*') return false;
  return /^[\t \u00a0]*$/.test(source.slice(0, index)) && HORIZONTAL_SPACE.test(source[index + 1] || '');
}

function exactUnescapedMarker(source, index, marker, closing = false) {
  const run = markerRunLength(source, index, marker);
  return run.start === index && run.length === marker.length
    && !isEscaped(source, index)
    && underscoreBoundaryIsValid(source, index, marker, closing);
}

function splitLines(source) {
  return source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)?.filter(Boolean) || [];
}

function createProtection(source) {
  let prefix = 'ITSUKIPROTECTED';
  while (source.includes(prefix)) prefix += 'X';
  const values = [];
  return {
    values,
    add(value) {
      const token = `${prefix}${values.length}TOKEN`;
      values.push({ token, value });
      return token;
    },
  };
}

function isClosingFence(line, character, minimumLength) {
  const indent = line.match(/^ */)?.[0].length || 0;
  if (indent > 3 || line.slice(indent, indent + minimumLength).split('').some((item) => item !== character)) return false;
  let end = indent;
  while (line[end] === character) end += 1;
  return end - indent >= minimumLength && /^[\t ]*$/.test(line.slice(end));
}

function protectFencedCode(source, protection) {
  const output = [];
  let fence = null;
  for (const line of splitLines(source)) {
    const body = line.replace(/(?:\r\n|\r|\n)$/, '');
    if (!fence) {
      const opening = body.match(FENCE_LINE);
      if (!opening) { output.push(line); continue; }
      fence = { character: opening[1][0], length: opening[1].length, lines: [line] };
      continue;
    }
    fence.lines.push(line);
    if (isClosingFence(body, fence.character, fence.length)) {
      output.push(protection.add(fence.lines.join('')));
      fence = null;
    }
  }
  if (fence) output.push(protection.add(fence.lines.join('')));
  return output.join('');
}

function findBacktickRun(source, from, length) {
  let cursor = from;
  while (cursor < source.length) {
    const index = source.indexOf('`', cursor);
    if (index < 0) return -1;
    let end = index;
    while (source[end] === '`') end += 1;
    if (!isEscaped(source, index) && end - index === length) return index;
    cursor = end;
  }
  return -1;
}

function protectInlineCode(source, protection) {
  let output = '';
  let cursor = 0;
  while (cursor < source.length) {
    if (source[cursor] !== '`' || isEscaped(source, cursor)) {
      output += source[cursor];
      cursor += 1;
      continue;
    }
    let end = cursor;
    while (source[end] === '`') end += 1;
    const runLength = end - cursor;
    const closing = findBacktickRun(source, end, runLength);
    if (closing < 0) {
      output += source.slice(cursor, end);
      cursor = end;
      continue;
    }
    let closingEnd = closing;
    while (source[closingEnd] === '`') closingEnd += 1;
    output += protection.add(source.slice(cursor, closingEnd));
    cursor = closingEnd;
  }
  return output;
}

function findMathEnd(source, from, type, delimiter) {
  if (type === 'dollar') {
    let cursor = from;
    while (cursor < source.length) {
      const index = source.indexOf('$', cursor);
      if (index < 0) return -1;
      let end = index;
      while (source[end] === '$') end += 1;
      if (!isEscaped(source, index) && end - index === delimiter.length) {
        if (delimiter.length === 2 || !/[\r\n]/.test(source.slice(from, index))) return index;
      }
      cursor = end;
    }
    return -1;
  }
  let cursor = from;
  while (cursor < source.length) {
    const index = source.indexOf(delimiter, cursor);
    if (index < 0) return -1;
    if (!isEscaped(source, index)) return index;
    cursor = index + delimiter.length;
  }
  return -1;
}

function protectMath(source, protection) {
  let output = '';
  let cursor = 0;
  while (cursor < source.length) {
    let opening = '';
    let closing = '';
    let type = '';
    if (!isEscaped(source, cursor) && source.startsWith('\\[', cursor)) {
      opening = '\\['; closing = '\\]'; type = 'bracket';
    } else if (!isEscaped(source, cursor) && source.startsWith('\\(', cursor)) {
      opening = '\\('; closing = '\\)'; type = 'paren';
    } else if (source[cursor] === '$' && !isEscaped(source, cursor)) {
      let end = cursor;
      while (source[end] === '$') end += 1;
      if (end - cursor === 1 || end - cursor === 2) { opening = source.slice(cursor, end); closing = opening; type = 'dollar'; }
    }
    if (!opening) { output += source[cursor]; cursor += 1; continue; }
    const closingIndex = findMathEnd(source, cursor + opening.length, type, closing);
    if (closingIndex < 0) { output += opening; cursor += opening.length; continue; }
    output += protection.add(source.slice(cursor, closingIndex + closing.length));
    cursor = closingIndex + closing.length;
  }
  return output;
}

function lastVisibleCharacter(source) {
  if (!source || HORIZONTAL_SPACE.test(source.at(-1) || '')) return '';
  let cursor = source.length - 1;
  while (cursor >= 0 && '*_~'.includes(source[cursor])) {
    let start = cursor;
    while (start > 0 && source[start - 1] === source[cursor]) start -= 1;
    if (isEscaped(source, start)) return source[cursor];
    cursor = start - 1;
  }
  return source[cursor] || '';
}

function firstVisibleCharacter(source) {
  if (!source || HORIZONTAL_SPACE.test(source[0] || '')) return '';
  let cursor = 0;
  while (cursor < source.length && '*_~'.includes(source[cursor])) {
    const character = source[cursor];
    let end = cursor;
    while (source[end] === character) end += 1;
    if (isEscaped(source, cursor)) return source[cursor];
    cursor = end;
  }
  return source[cursor] || '';
}

function normalizeLineForMarker(line, marker) {
  let output = '';
  let copyFrom = 0;
  let cursor = 0;
  while (cursor < line.length) {
    const opening = line.indexOf(marker, cursor);
    if (opening < 0) break;
    if (!exactUnescapedMarker(line, opening, marker) || isListBullet(line, opening, marker)) {
      cursor = opening + marker.length;
      continue;
    }

    let closing = line.indexOf(marker, opening + marker.length);
    let found = -1;
    while (closing >= 0) {
      if (exactUnescapedMarker(line, closing, marker, true)) {
        const inner = line.slice(opening + marker.length, closing);
        if (inner.trim()) { found = closing; break; }
      }
      closing = line.indexOf(marker, closing + marker.length);
    }
    if (found < 0) {
      cursor = opening + marker.length;
      continue;
    }

    const inner = line.slice(opening + marker.length, found);
    const content = inner.replace(/^[\t \u00a0]+|[\t \u00a0]+$/g, '');
    if (content === inner) {
      cursor = found + marker.length;
      continue;
    }

    const leadingSpace = inner.match(/^[\t \u00a0]+/)?.[0] || '';
    const trailingSpace = inner.match(/[\t \u00a0]+$/)?.[0] || '';
    const prefix = line.slice(0, opening);
    const suffix = line.slice(found + marker.length);
    const separatorBefore = leadingSpace && isWordCharacter(lastVisibleCharacter(prefix)) ? ' ' : '';
    const separatorAfter = trailingSpace && isWordCharacter(firstVisibleCharacter(suffix)) ? ' ' : '';

    output += line.slice(copyFrom, opening) + separatorBefore + marker + content + marker + separatorAfter;
    copyFrom = found + marker.length;
    cursor = copyFrom;
  }
  return output + line.slice(copyFrom);
}

/**
 * Repairs whitespace immediately inside paired Markdown emphasis delimiters without
 * losing a word separator. Code spans, fenced code, math, and escaped markers are
 * temporarily protected so their literal contents are never rewritten.
 */
export function normalizeMarkdownEmphasisWhitespace(source) {
  const original = String(source ?? '');
  const protection = createProtection(original);
  let text = protectFencedCode(original, protection);
  text = protectInlineCode(text, protection);
  text = protectMath(text, protection);
  text = text.split(/(\r\n|\r|\n)/).map((part) => {
    if (/^(?:\r\n|\r|\n)$/.test(part)) return part;
    let normalized = part;
    for (const marker of MARKERS) normalized = normalizeLineForMarker(normalized, marker);
    return normalized;
  }).join('');
  for (const item of protection.values) text = text.replace(item.token, () => item.value);
  return text;
}

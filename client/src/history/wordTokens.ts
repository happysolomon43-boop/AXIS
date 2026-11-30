export type WordToken = { text: string; start: number; end: number };

// The Axis Words convention is a fixed set of UTF-16 code units, not JS whitespace.
export function isWordSpaceUnit(unit: number): boolean {
  return Number.isInteger(unit) && (
    (unit >= 0x0009 && unit <= 0x000d) || unit === 0x0020 ||
    unit === 0x0085 || unit === 0x00a0 || unit === 0x1680 ||
    (unit >= 0x2000 && unit <= 0x200a) || unit === 0x2028 ||
    unit === 0x2029 || unit === 0x202f || unit === 0x205f || unit === 0x3000
  );
}

export function tokenizeWords(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (isWordSpaceUnit(text.charCodeAt(i))) { i++; continue; }
    const start = i++;
    while (i < text.length && !isWordSpaceUnit(text.charCodeAt(i))) i++;
    tokens.push({ text: text.slice(start, i), start, end: i });
  }
  return tokens;
}

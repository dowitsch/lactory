// Markdown reply → plain text worth reading aloud (T-090). Pure: no DOM, no Node APIs.
// Shared by the browser voice client (speechSynthesis fallback) and factory/server/voice.mjs (ElevenLabs TTS).

/** A sentence end before this many characters is too early to cut at. */
export const MIN_SENTENCE_CUT = 200;

const SENTENCE_END = /[.!?…:;]$/;

/**
 * @param {string} markdown
 * @param {number} [max=400] max characters (code points) of the result
 * @returns {string}
 */
export function speakable(markdown, max = 400) {
  let t = String(markdown ?? '').replace(/\r\n?/g, '\n');
  t = t.replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(\n[ \t]*\2[^\n]*|$)/g, '$1code omitted.\n'); // fenced code
  t = t.replace(/`([^`\n]*)`/g, '$1'); // inline code: keep the words, drop the backticks
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1'); // images → alt text
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); // links → link text
  t = t.replace(/<?\bhttps?:\/\/[^\s<>)\]]+>?/gi, 'link'); // bare URLs
  t = t.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/[︎️‍⃣]/g, '');

  const lines = [];
  for (let line of t.split('\n')) {
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) continue; // table separator row
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue; // horizontal rule
    line = line
      .replace(/^\s*>+\s?/, '') // quotes
      .replace(/^\s*#{1,6}\s+/, '') // headings
      .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '') // list bullets
      .replace(/^\s*\[[ xX]\]\s+/, '') // task boxes
      .replace(/\|/g, ' ')
      .replace(/(\*\*|__|~~)/g, '')
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s.,;:!?)]|$)/g, '$1$2') // *em* / _em_
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;
    lines.push(SENTENCE_END.test(line) ? line : `${line}.`);
  }
  return cut(lines.join(' ').replace(/\s+/g, ' ').trim(), max);
}

/**
 * SpeechText::forSynthesis: at most `max` characters, cut at the last sentence end when that keeps at least
 * MIN_SENTENCE_CUT characters, else at the last space — never mid-word.
 */
export function cut(text, max = 400) {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const head = chars.slice(0, max).join('');
  const end = Math.max(...['.', '!', '?', '…'].map((c) => head.lastIndexOf(c)));
  if (end >= 0 && Array.from(head.slice(0, end + 1)).length >= MIN_SENTENCE_CUT) return head.slice(0, end + 1).trim();
  const space = head.lastIndexOf(' ');
  return space === -1 ? head : head.slice(0, space).trimEnd();
}

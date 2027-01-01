// Does a migration remove data when it goes live? Used by scripts/backup-before-drop.sh.
// Everything except down() counts, also helper methods: a backup too many is cheap, one too few is not.
import fs from 'node:fs'; import { fileURLToPath } from 'node:url';

/** Splits PHP into pieces of code, string and comment, so a brace or a word in a string or comment can't fool the search. */
function pieces(src) {
  const re = /\/\*[\s\S]*?(?:\*\/|$)|(?:\/\/|#(?!\[))[^\n]*|<<<[ \t]*(["']?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;
  const out = []; let at = 0;
  for (const m of src.matchAll(re)) { out.push({ kind: 'code', text: src.slice(at, m.index) }, { kind: /^(\/|#)/.test(m[0]) ? 'comment' : 'string', text: m[0] }); at = m.index + m[0].length; }
  out.push({ kind: 'code', text: src.slice(at) }); return out;
}

/** The source without comments and without the body of down(). */
export function withoutDown(src) {
  const parts = pieces(src).filter((p) => p.kind !== 'comment'); const text = parts.map((p) => p.text).join('');
  const mask = parts.map((p) => (p.kind === 'string' ? ' '.repeat(p.text.length) : p.text)).join('');
  const m = /\bfunction\s+down\s*\(/i.exec(mask); const open = m ? mask.indexOf('{', m.index) : -1; if (open < 0) return text;
  let depth = 0; let end = open; for (; end < mask.length; end++) { if (mask[end] === '{') depth++; else if (mask[end] === '}' && --depth === 0) break; }
  return text.slice(0, m.index) + text.slice(end + 1);
}

const LOSS = [
  // dropForeign, dropIndex, dropUnique, dropPrimary and the like lose no data.
  /(?:->|::)\s*(?:drop|dropIfExists|dropColumns?|dropColumnIfExists|dropAllTables|dropTimestamps(?:Tz)?|dropSoftDeletes(?:Tz)?|dropMorphs|dropRememberToken|dropConstrainedForeignId(?:For)?|truncate|delete|deleteQuietly|forceDelete|destroy)\s*\(/i,
  /\bDROP\s+(?:TABLE|COLUMN|SCHEMA|DATABASE)\b/i,
  /\bALTER\s+TABLE\b[^;]*?\bDROP\s+(?!CONSTRAINT\b|INDEX\b|NOT\b|DEFAULT\b|IDENTITY\b|EXPRESSION\b)["\w]/i,
  /\bDELETE\s+FROM\b/i, /\bTRUNCATE\s+(?:TABLE\s+)?["\w]/i,
];
export const losesData = (src) => { const code = withoutDown(src); return LOSS.some((re) => re.test(code)); };

// node data-loss.mjs <file>… prints the files that remove data
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) for (const f of process.argv.slice(2)) if (losesData(fs.readFileSync(f, 'utf8'))) console.log(f);

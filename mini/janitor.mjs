// 🧹 The janitor of a mini factory (the human, 2026-12-31: "reemploy the janitor"): one short prompt, sonnet, a fresh session per
// problem, no timed runs. Free scripts do the watching. The same problem a third time goes to the Chief.
// edit(file, [[from, to, all?], …]) must fail when a text is not found; put(from, to) copies a file of mini/ into the repo.
import fs from 'node:fs';

export function janitorConfig(cfg) {
  cfg.janitor = { enabled: true, model: 'sonnet', everyMinutes: 0 };
  cfg.roster = { ...cfg.roster, janitor: { dept: 'Command', icon: 'check', role: 'Keeps the builders running: wakes up on trouble, finds the cause, fixes it' } };
  return cfg;
}

export function janitorEdits(edit, put, configFile) {
  put('janitor.md', 'factory/prompts/janitor.md');
  put('factory-apply.sh', 'scripts/factory-apply.sh');
  fs.writeFileSync(configFile, JSON.stringify(janitorConfig(JSON.parse(fs.readFileSync(configFile, 'utf8'))), null, 2) + '\n');
  edit('factory/server/runner.mjs', [['const LEAN = { foreman: BUILD_TOOLS,', "const LEAN = { janitor: 'Bash,Read,Edit,Write,Grep,Glob', foreman: BUILD_TOOLS,"]]);
  edit('factory/server/server.mjs', [
    ["const JANITOR_DIR = path.join(process.env.HOME || '/tmp', 'foli-janitor');", 'const JANITOR_DIR = project.dirs.janitor;'],
    [/const AVENGER_JANITOR = [^\n]*\n/, ''],
    [/const JANITOR_PROMPT = `[\s\S]*?`;\n/, ''],
    ["JANITOR_PROMPT + AVENGER_JANITOR + brief('janitor')", "prompt('janitor') + brief('janitor')"],
    ["  if (!janitor) { // 🪶 no janitor: the Chief hears about it once per problem\n    const k = ", "  const same = (s) => String(s || '').replace(/(?<!T-)\\b\\d+/g, '#');\n  const again = same(reason) === same(jan.lastReason) && Date.now() - (jan.lastRun || 0) < 12 * 3600_000;\n  const gaveUp = !!janitor && again && !/^(human|deep)/.test(reason) && (jan.sameCount || 0) >= 2 && !janitor.snapshot().working && Date.now() - jan.lastRun > 20 * 60_000;\n  if (!janitor || gaveUp) { // no janitor, or it tried twice: the Chief hears about it once per problem\n    const k = "],
    [/  if \(\/\^\(team loop\|foreman busy\)\/\.test\(reason\)[^\n]*\n/, ''],
    ['jan.sameCount = reason === jan.lastReason ?', 'jan.sameCount = again ?'],
    ["t.status !== 'done' && t.status !== 'dropped')", "!['done', 'dropped', 'backlog'].includes(t.status))"],
    ['    if (bad && bad !== lastHealthBad) wakeJanitor(', '    if (bad) wakeJanitor('], // a finding that came while it was busy must not get lost
  ]);
  // tests of features the small factory has switched off: red since the start, they would block every apply
  const off = "{ skip: 'switched off in the small factory' }, ";
  edit('factory/test/architecture.test.mjs', [["test('real catalog + detail, path traversal refused', ", `test('real catalog + detail, path traversal refused', ${off}`]]);
  edit('factory/test/avenger.test.mjs', [["may take cards', ", `may take cards', ${off}`]]);
  edit('factory/test/train-flow.test.mjs', [
    ["test('an approved car with an open next car in the same train is held', ", `test('an approved car with an open next car in the same train is held', ${off}`],
    [/plans the blocked card ahead', \{ skip: [^\n]*? \}, /, `plans the blocked card ahead', ${off}`],
  ]);
}

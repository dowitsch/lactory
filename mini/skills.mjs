#!/usr/bin/env node
// 📚 Five skills instead of 19 generic ones (the human, 2026-12-31: "keep about five that fit Foli: Laravel, Vue/design, testing,
// floorplan and TV. Then turn on the Skill tool"). The app's own rule books (factory/rules) BECOME the skills: one source, loaded on demand.
// Measured at session start: no Skill tool 9.2k tokens · 19 skills + Claude's built-in ones 16.1k · 19 without the built-in ones 13.5k.
// Usage alone, inside a clean checkout: node mini/skills.mjs <repo>   (apply.mjs calls skillsEdits as its last step)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEAD = {
  laravel: ['Foli backend rules. Use before writing or changing PHP: routes, controllers, FormRequests, policies, models, migrations, queue jobs, scheduler, cache, Claude API or any other outside service.', `# Laravel in Foli
Read this page whole. Then read ONLY the topic file next to it that your card touches, or \`grep -rin '<word>' .claude/skills/laravel/\`.`],
  vue: ['Foli frontend and design rules. Use before writing or changing anything in resources/js or resources/css: pages, components, sheets, forms, Tailwind classes, icons, layout, wording on the screen.', `# Vue and design in Foli

## Design
- Screens: the iPad on the wall first, then phones (390×844), then the Galaxy Tab A7. Breakpoints: \`sm\` 600 px, \`lg\` 960 px, plus \`short-landscape\`, \`tiny-landscape\`, \`hub-lite\` for weak devices.
- Look: calm paper calendar. Light only, never \`dark:\`. Colours come from the tokens in \`resources/css/app.css\` (cream, ink, ink-soft, accent-ink, ok, warn, due), never a hex value. Pastels belong to PEOPLE and services, not to decoration.
- One main action per screen. Show what a person needs at a glance; rarely used things go into \`expert-fold\` or a detail sheet.
- Before building a part, look in \`resources/js/components/ui/\` (button, card, sheet, setting-row, expert-fold, saved-toast, skeleton …) and use it.
- Every screen also has its empty, loading and error state. German, short, without technical words.

## Rules learned here`],
  testing: ['Foli test rules for Pest and Vitest. Use before writing or fixing a test, and when make ci or a ship fails on a test.', `# Tests in Foli
- One file while you build: \`make test ARGS="tests/Feature/X.php"\`; Vitest: \`make test-js\`; everything the card affects: \`make ci\`.
- Test what a person or the API sees, plus the ways it can fail. Pure TS logic gets a \`*.test.ts\` next to it.`],
  floorplan: ['Foli house plan rules. Use for anything in resources/js/lib/geometry, components/house, the plan editor, the live house map, furniture or the 3D view.', '# House plan in Foli'],
  tv: ['Foli TV rules (LG webOS). Use for resources/js/tv, /tv routes, TvService and TvClient, make tv-*, the photo frame or the TV app.', '# TV in Foli'],
};
const TOPICS = ['db', 'http', 'integrations', 'ops'];

export function skillsEdits(edit, root) {
  const at = (p) => path.join(root, p);
  const book = (p) => fs.readFileSync(at(`factory/rules/${p}.md`), 'utf8');
  const body = (txt) => { // without its title; a rule that is there twice (same card, same first words) stays once
    const seen = new Set();
    return txt.replace(/^# [^\n]*\n/, '').split('\n').filter((l) => {
      const card = l.startsWith('- ') && l.match(/\(T-\d+\)/)?.[0]; if (!card) return true;
      const key = card + l.slice(l.indexOf(card) + card.length).trim().slice(0, 40);
      return !seen.has(key) && seen.add(key);
    }).join('\n').trim();
  };
  const paths = (s) => s.replaceAll('factory/rules/laravel/', '.claude/skills/laravel/').replace(/see laravel\.md/g, 'see the skills laravel and testing').replace(/see vue\.md/g, 'see the skill vue');
  const text = {
    laravel: body(book('laravel')).replace(/^Read this file whole\.[^\n]*\n+/, '').replace(/^- \*\*testing\.md\*\*[^\n]*\n/m, '- Tests: the skill `testing`\n'),
    vue: body(book('vue')), testing: body(book('laravel/testing')), tv: body(book('tv')),
    floorplan: body(book('floorplan').replaceAll('Plan stage (T-167):', '(T-167)')).replace(/^> [^\n]*\n(?:> [^\n]*\n)*/m, ''),
  };
  const topics = Object.fromEntries(TOPICS.map((t) => [t, paths(book(`laravel/${t}`))]));

  fs.rmSync(at('.claude/skills'), { recursive: true, force: true });
  for (const [name, [description, head]] of Object.entries(HEAD)) {
    fs.mkdirSync(at(`.claude/skills/${name}`), { recursive: true });
    fs.writeFileSync(at(`.claude/skills/${name}/SKILL.md`), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n${head}\n${paths(text[name]).trim()}\n`);
  }
  for (const [t, s] of Object.entries(topics)) fs.writeFileSync(at(`.claude/skills/laravel/${t}.md`), s);
  fs.rmSync(at('factory/rules/laravel'), { recursive: true });
  for (const n of ['laravel', 'vue', 'floorplan', 'tv']) fs.rmSync(at(`factory/rules/${n}.md`));

  const boost = JSON.parse(fs.readFileSync(at('boost.json'), 'utf8')); boost.skills = []; // else `boost:update` brings the generic ones back
  fs.writeFileSync(at('boost.json'), JSON.stringify(boost, null, 2) + '\n');

  edit('factory/server/runner.mjs', [
    ["Grep,Glob,Agent';", "Grep,Glob,Agent,Skill';"],
    ['// 🪶 no plugins, connectors, skills list', "// 🪶 no plugins or connectors; the builders' skills = the five in .claude/skills"],
    ["CLAUDE_CODE_AUTO_COMPACT_WINDOW: '120000',", "CLAUDE_CODE_AUTO_COMPACT_WINDOW: '120000', CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1',"],
  ]);
  edit('factory/lib/architecture.mjs', [
    ["  return ['factory/learnings.md', ...files]", "  try { files.push(...fs.readdirSync(path.join(root, '.claude/skills'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => `.claude/skills/${f}`)); } catch {}\n  return ['factory/learnings.md', ...files]"],
  ]);
  edit('factory/lib/design-store.mjs', [["'factory/rules', 'factory/config.json'", "'factory/rules', '.claude/skills', 'factory/config.json'"]]);
  edit('factory/bin/fold-learnings.mjs', [
    ["  const dir = path.join(path.dirname(HERE), 'rules');\n  for (", "  for (const dir of [path.join(path.dirname(HERE), 'rules'), path.join(path.dirname(HERE), '../.claude/skills')]) for ("],
    ['factory/rules/<area>.md', '.claude/skills/<area>', true],
  ]);
  edit('factory/bin/factory.mjs', [['area rules go to factory/rules/<area>.md', 'area rules go to .claude/skills/<area>/']]);
  let l = fs.readFileSync(at('factory/learnings.md'), 'utf8');
  l = l.replaceAll('factory/rules/{laravel,vue,tv,homelab}.md', '.claude/skills/{laravel,vue,testing,floorplan,tv} and factory/rules/homelab.md').replaceAll('factory/rules/laravel.md', 'skill laravel or testing').replace(/(?<!skills\/)rules\/laravel\/(ops|http)\.md/g, '.claude/skills/laravel/$1.md').replace(/rules\/vue\.md/g, 'skill vue').replace(/-> vue\.md/g, '-> skill vue').replace(/-> tv\.md/g, '-> skill tv');
  fs.writeFileSync(at('factory/learnings.md'), l);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] || '');
  if (!fs.existsSync(path.join(root, 'factory/rules/laravel/testing.md'))) { console.error('usage: skills.mjs <repo with factory/rules>'); process.exit(1); }
  skillsEdits((file, pairs) => {
    let s = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [a, b, all] of pairs) { if (!s.includes(a)) { console.error(`✖ ${file}: not found: ${a.slice(0, 100)}`); process.exit(1); } s = all ? s.split(a).join(b) : s.replace(a, () => b); }
    fs.writeFileSync(path.join(root, file), s);
  }, root);
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'CLAUDE.md'), path.join(root, 'CLAUDE.md'));
  console.log('✅ five skills in', root);
}

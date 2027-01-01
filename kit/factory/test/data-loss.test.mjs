// A migration that removes data never goes live without a good production backup. All with a fake backup command.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync, execFileSync } from 'node:child_process';
import { losesData } from '../lib/data-loss.mjs';
const SCRIPTS = new URL('../../scripts/', import.meta.url).pathname;
const php = (up, down = "Schema::dropIfExists('a');", more = '') => `<?php\nreturn new class extends Migration\n{\n    public function up(): void\n    {\n        ${up}\n    }\n\n    public function down(): void\n    {\n        ${down}\n    }\n${more}};\n`;
const PLAIN = php("Schema::create('a', function (Blueprint $table) { $table->id(); $table->foreignId('b_id')->constrained()->cascadeOnDelete(); });");
const DROP = php("Schema::dropIfExists('a');", "Schema::create('a', fn () => null);");

test('what removes data', () => {
  for (const up of ["Schema::drop('a');", "Schema::dropIfExists('a');", "Schema::table('a', fn ($t) => $t->dropColumn('b'));", "$t->dropConstrainedForeignId('b_id');", "DB::table('a')->truncate();", "DB::table('a')->where('x', 1)->delete();", "DB::statement('DROP TABLE a');", 'DB::statement("alter table a drop column b");', 'DB::statement("ALTER TABLE a DROP b");', "DB::delete('delete from a');", "DB::statement('TRUNCATE a');", 'DB::statement(<<<SQL\n  DELETE FROM a\n  SQL);']) assert.ok(losesData(php(up)), up);
  assert.ok(losesData(php('$this->clean();', '//', "    private function clean(): void { DB::table('a')->delete(); }\n")), 'a helper of up(), written after down()');
});
test('what does not', () => {
  for (const up of ["$t->string('x');", "// Schema::drop('a')", "/* DELETE FROM a */", "$t->dropForeign(['b_id']); $t->dropIndex('i'); $t->dropUnique('u');", 'DB::statement("ALTER TABLE a DROP CONSTRAINT c");', 'DB::statement("ALTER TABLE a ALTER COLUMN b DROP NOT NULL");', "$t->foreign('b')->onDelete('cascade');"]) assert.ok(!losesData(php(up)), up);
  assert.ok(!losesData(PLAIN), 'only down() drops'); assert.ok(!losesData(php('$x = 1;', "$a = '}'; if ($a) { $b = \"}\"; } // }\n        Schema::drop('a');")), 'braces in strings and comments of down()');
});
test('dropping = backup first, plain = none, no good backup = stop', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-')); const sh = (c) => execFileSync('bash', ['-c', c], { cwd: dir, encoding: 'utf8' }).trim(); const ran = path.join(dir, 'ran');
  const add = (branch, files) => { sh(`git checkout -q main && git checkout -qb ${branch}`); for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } sh('git add database && git commit -qm x'); };
  const go = (cmd) => { fs.rmSync(ran, { force: true }); const r = spawnSync('bash', [path.join(SCRIPTS, 'backup-before-drop.sh'), 'main'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PROD_SSH: '', SHIP_BACKUP_CMD: `touch ${ran}; ${cmd}` } }); return { code: r.status, out: r.stdout + r.stderr, ran: fs.existsSync(ran) }; };
  const gz = path.join(dir, 'foli-1.sql.gz'); const good = `echo 'create table' | gzip > ${gz}; echo ${gz}; echo ${dir}/foli-storage-1.tar.gz`;
  try {
    sh('git init -q -b main && git config user.name t && git config user.email t@t'); fs.mkdirSync(path.join(dir, 'database/migrations'), { recursive: true }); fs.writeFileSync(path.join(dir, 'database/migrations/1_old_drop.php'), DROP); sh('git add database && git commit -qm x');
    add('plain', { 'database/migrations/2_create.php': PLAIN }); let r = go(good); assert.deepEqual([r.code, r.ran, r.out], [0, false, ''], 'a plain migration, and a drop that is live already');
    add('other', { 'database/seeders/S.php': DROP }); assert.equal(go(good).ran, false, 'not a migration');
    add('dropping', { 'database/migrations/2_create.php': PLAIN, 'database/migrations/3_drop.php': DROP });
    r = go(good); assert.deepEqual([r.code, r.ran], [0, true], r.out); assert.ok(r.out.includes(`backup: ${gz}`), r.out); assert.match(r.out, /3_drop\.php/); assert.doesNotMatch(r.out, /2_create/);
    r = go('echo no space left; exit 1'); assert.equal(r.code, 1); assert.match(r.out, /^✖ production backup failed: no space left .*nothing deployed$/m);
    r = go(`: | gzip > ${gz}; echo ${gz}`); assert.equal(r.code, 1); assert.match(r.out, /✖ production backup is empty/);
    r = go(`: > ${gz}; echo ${gz}`); assert.equal(r.code, 1); assert.match(r.out, /✖ production backup is (damaged|empty)/);
    fs.rmSync(gz); r = go(`echo ${gz}`); assert.equal(r.code, 1); assert.match(r.out, /✖ production backup file is missing/);
    r = go('echo ok'); assert.equal(r.code, 1); assert.match(r.out, /named no \.sql\.gz/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('the ship script asks before it goes live, and stops on a no', () => {
  const s = fs.readFileSync(path.join(SCRIPTS, 'ship.sh'), 'utf8'); const at = s.search(/^if ! PROD_SSH="\$PROD_SSH" "\$HERE\/backup-before-drop\.sh" "\$OLD"; then\n[^\n]*\n {2}exit 9\nfi$/m);
  assert.ok(at > 0, 'the check is there'); assert.ok(at < s.indexOf('make -s deploy'), 'before the deploy');
});

// 🧱 Which Claude models a factory may run. The human, 2026-12-31: "no fable anymore" (one card on Fable cost half of a 5-hour
// limit window). `availableModels` in the session settings is enforced by the CLI itself, for the session AND its subagents:
// whatever a card, design, prompt or agent file asks for, a model outside this list does not run.
import fs from 'node:fs';

export const ALLOWED_MODELS = ['opus', 'sonnet', 'haiku'];
/** A saved model name that is no longer allowed becomes opus (old cards, designs, runner state). Empty and inherit stay. Pure. */
export const allowedModel = (m) => (!m || m === 'inherit' || ALLOWED_MODELS.some((a) => String(m).includes(a)) ? m : 'opus');

/** CLI args with the wall in them. A session that already brings --settings (Bob's guard hook) keeps them: merged, never doubled. */
export function withModelWall(args) {
  const out = args.map((a, i) => (args[i - 1] === '--model' ? allowedModel(a) : a));
  const i = out.indexOf('--settings');
  if (i < 0) return [...out, '--settings', JSON.stringify({ availableModels: ALLOWED_MODELS })];
  const cur = String(out[i + 1] || '');
  const own = JSON.parse(cur.trim().startsWith('{') ? cur : fs.readFileSync(cur, 'utf8')); // unreadable = throw: never start without the guard
  out[i + 1] = JSON.stringify({ ...own, availableModels: ALLOWED_MODELS });
  return out;
}

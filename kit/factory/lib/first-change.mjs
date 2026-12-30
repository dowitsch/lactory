// The change a new local app suggests, so its owner sees the loop once: describe → preview → approve → Live. Pure.
export function firstChange({ local, runner, tasks, title }) {
  if (!local || !runner || tasks.length) return null;
  return {
    title: 'Put my name and style on the homepage',
    why: `The owner's very first change, so keep it small and finish it without questions. Replace the starter-kit homepage with a simple one for "${title}": `
      + 'the name as heading, one sentence saying what the app does and for whom, and colours that fit. Take both from factory/vision.md; decide yourself what it leaves open. '
      + 'Keep the links to log in and register. Homepage only: no new pages, features or packages.',
  };
}

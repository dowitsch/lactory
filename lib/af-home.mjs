// Where the HQ keeps its state: ~/.lactory, or ~/.agent-factory on machines set up before the rename. AF_HOME overrides.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** `base` in `home`, unless the pre-rename folder is there and `base` doesn't hold the real data (`marker`) yet: a stray new
 *  folder must never hide an existing install. Same rule as af_state_dir in lib/host-env.sh. */
export function stateDir(home, base = '.lactory', old = '.agent-factory', marker = 'projects.json') {
  const has = (...f) => fs.existsSync(path.join(home, ...f));
  return has(old) && !has(base, marker) ? path.join(home, old) : path.join(home, base);
}

export const AF_HOME = process.env.AF_HOME || stateDir(process.env.HOME || os.homedir());

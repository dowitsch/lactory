// Where the HQ keeps its state: ~/.lactory, or ~/.agent-factory on machines set up before the rename. AF_HOME overrides.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** `base` in `home`, unless only the pre-rename folder exists there. */
export function stateDir(home, base = '.lactory', old = '.agent-factory', exists = fs.existsSync) {
  return !exists(path.join(home, base)) && exists(path.join(home, old)) ? path.join(home, old) : path.join(home, base);
}

export const AF_HOME = process.env.AF_HOME || stateDir(process.env.HOME || os.homedir());

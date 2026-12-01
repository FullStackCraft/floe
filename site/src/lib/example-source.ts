import fs from 'node:fs';
import path from 'node:path';

export const PACKAGE = '@fullstackcraftllc/floe';
const examples = path.join(process.cwd(), 'src/examples/pnl');

/** A P&L example file as readers see it: imports from './floe' become the published package name. */
export function readExample(file: string) {
  return fs.readFileSync(path.join(examples, file), 'utf8').replaceAll("from './floe'", `from '${PACKAGE}'`);
}

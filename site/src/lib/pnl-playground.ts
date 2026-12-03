import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { PACKAGE, readExample } from './example-source';

type SandpackFile = string | { code: string; hidden?: boolean; active?: boolean; readOnly?: boolean };
export interface PlaygroundExample {
  title: string;
  description: string;
  template?: 'vanilla-ts' | 'react-ts';
  code?: string;
  files?: Record<string, SandpackFile>;
  dependencies?: Record<string, string>;
  visual?: boolean;
}

const library = path.resolve(/* turbopackIgnore: true */ process.cwd(), '../src');

/**
 * Serve this checkout's library to Sandpack as `node_modules/@fullstackcraftllc/floe`, transpiled to
 * CommonJS at build time. The visible example code imports the real package name, so it copies cleanly.
 */
function localPackage(): Record<string, SandpackFile> {
  const files: Record<string, SandpackFile> = {};
  const add = (relative: string, source: string) => {
    const { outputText } = ts.transpileModule(source, {
      fileName: relative,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: true },
    });
    files[`/node_modules/${PACKAGE}/${relative.replace(/\.ts$/, '.js')}`] = { code: outputText, hidden: true };
  };
  const modules: Record<string, string[] | undefined> = {
    pnl: undefined,
    metrics: undefined,
    blackscholes: undefined,
    types: undefined,
    utils: ['statistics.ts'],
    hedgeflow: ['regime.ts', 'types.ts'],
  };
  for (const [dir, only] of Object.entries(modules)) {
    for (const file of fs.readdirSync(path.join(library, dir))) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts') || (only && !only.includes(file))) continue;
      add(`${dir}/${file}`, fs.readFileSync(path.join(library, dir, file), 'utf8'));
    }
  }
  add(
    'index.ts',
    "export * from './pnl';\nexport * from './metrics';\nexport * from './types';\nexport * from './blackscholes';\n"
  );
  files[`/node_modules/${PACKAGE}/package.json`] = {
    code: JSON.stringify({ name: PACKAGE, version: '0.0.0-local', main: './index.js' }),
    hidden: true,
  };
  return files;
}

/**
 * Assemble the playground entries from the same sources the examples page renders. Sandpack always runs
 * this checkout's library as the package, so the entries match the code the site was built from.
 */
export function pnlPlayground(): Record<string, PlaygroundExample> {
  const dependencies = {};
  const source = (file: string, options: { active?: boolean; as?: string } = {}) => ({
    [options.as ?? '/' + file]: { code: readExample(file), ...(options.active ? { active: true } : {}) },
  });
  const tsconfig = {
    '/tsconfig.json': {
      hidden: true,
      code: JSON.stringify({
        compilerOptions: {
          strict: true,
          target: 'es2020',
          lib: ['es2020', 'dom', 'dom.iterable'],
          module: 'esnext',
          moduleResolution: 'node',
          esModuleInterop: true,
          jsx: 'react-jsx',
          downlevelIteration: true,
        },
      }),
    },
  };
  const common = { ...localPackage(), ...tsconfig, ...source('strategies.ts'), ...source('quote.ts') };
  const consoleExample = (title: string, description: string, file: string): PlaygroundExample => ({
    title,
    description,
    dependencies,
    files: { ...common, ...source(file, { as: '/index.ts', active: true }) },
  });
  const visual = { ...common, ...source('model.ts'), ...source('chart.ts') };
  const simulatorDescription =
    'Explore illustrative positions around the latest AAPL price. Hover over the chart to read P&L at any price, and change time, implied volatility and smile assumptions.';
  return {
    'pnl-basic': consoleExample(
      'Basic P&L Calculations',
      'Value one long call today and at expiration, with its exact break-even and bounds.',
      'basic.ts'
    ),
    'pnl-multi': consoleExample(
      'Multi-Leg Strategy Analysis',
      'Iron condor break-evens and risk regions, then a calendar at its front expiration.',
      'multi-leg.ts'
    ),
    'pnl-batch': consoleExample(
      'Batch P&L — 100 Positions',
      'Time 100 screener curves with performance.now() and inspect the packed Float64Array.',
      'batch.ts'
    ),
    'trade-metrics': consoleExample(
      'Trade Metrics & Probabilities',
      'Lognormal finishing probabilities, POP, expected value, Kelly fraction, reward-to-risk and annualized returns.',
      'metrics.ts'
    ),
    'margin-requirements': consoleExample(
      'Margin Requirements — Reg T & Cash',
      'Compare Cboe / Reg T strategy-based margin, cash-account rules, index spreads and leveraged ETFs.',
      'margin.ts'
    ),
    'pnl-vanilla': {
      title: 'Interactive P&L Simulator — Vanilla TypeScript',
      description: simulatorDescription,
      template: 'vanilla-ts',
      visual: true,
      dependencies,
      files: {
        ...visual,
        ...source('vanilla.ts', { active: true }),
        ...source('mount.ts', { as: '/index.ts' }),
        '/index.html': '<!DOCTYPE html>\n<html>\n  <body>\n    <main id="app" style="font-family: system-ui, sans-serif"></main>\n    <script src="./index.ts"></script>\n  </body>\n</html>\n',
      },
    },
    'pnl-react': {
      title: 'Interactive P&L Simulator — React',
      description: simulatorDescription,
      template: 'react-ts',
      visual: true,
      dependencies,
      files: { ...visual, ...source('react.tsx', { active: true }), ...source('App.tsx') },
    },
  };
}

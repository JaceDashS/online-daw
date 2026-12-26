import './ports';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { environment, serveApp, workDir } from './harness';
import { runLongSession } from './long-session';
import { runBackground, runLoad, runReconnect, runSelfCheck, type RunOptions, type RunResult } from './scenarios';
import { aggregate, parseDuration, type Aggregate } from './stats';

const USAGE = `Usage: npm run bench -- <scenario> [options]

Scenarios
  load        one project size (--tracks, --notes)
  matrix      10/50/100 tracks x 1k/10k/100k notes
  meters      level meters on, level meters off, mixer hidden
  background  minimize the window during playback and return (headed only)
  reconnect   cut and restore a collaboration connection during playback
  session     long session (--duration, --interval, --edit-every, --restart-every, --pause-every)
  selfcheck   inject main thread blocks and require them to show up

Options
  --tracks N --notes N   project size (notes are the total of all tracks)
  --repeats N            runs per value, median is reported (default 3; fewer only for smoke runs)
  --seconds N            playback window per run (default 8)
  --hidden-seconds N     hidden time in the background scenario (default 10)
  --headless             run without a window
  --skip-build           reuse the last benchmark build`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tracks: { type: 'string' },
    notes: { type: 'string' },
    repeats: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '8' },
    'hidden-seconds': { type: 'string', default: '10' },
    duration: { type: 'string', default: '3h' },
    interval: { type: 'string', default: '60s' },
    'edit-every': { type: 'string', default: '30s' },
    'restart-every': { type: 'string', default: '240s' },
    'pause-every': { type: 'string', default: '90s' },
    headless: { type: 'boolean', default: false },
    'skip-build': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
const scenario = positionals[0];
const scenarios = ['load', 'matrix', 'meters', 'background', 'reconnect', 'session', 'selfcheck'];
if (values.help || !scenarios.includes(scenario)) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

const positive = (name: string, text: string) => {
  const value = Number(text);
  if (!(value > 0)) throw new Error(`--${name} must be a positive number`);
  return value;
};
const size = (tracks: number, notes: number) => ({
  tracks: values.tracks ? positive('tracks', values.tracks) : tracks,
  notes: values.notes ? positive('notes', values.notes) : notes,
});
const repeats = positive('repeats', values.repeats);
if (repeats < 3 && scenario !== 'selfcheck') console.warn('Fewer than 3 repeats: use for smoke runs only.');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(workDir, 'results', `${stamp}-${scenario}`);
mkdirSync(outDir, { recursive: true });

const format = (value: Aggregate) => value.median === null ? '-'
  : value.min === value.max ? String(value.median) : `${value.median} (${value.min}..${value.max})`;

function printTable(columns: Record<string, Record<string, Aggregate>>): void {
  const names = Object.keys(columns);
  const keys = [...new Set(names.flatMap((name) => Object.keys(columns[name])))];
  const rows = [['metric', ...names], ...keys.map((key) =>
    [key, ...names.map((name) => columns[name][key] ? format(columns[name][key]) : '-')])];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) console.log(row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd());
}

const stopServer = await serveApp(values['skip-build']);
let ok = true;
try {
  if (scenario === 'session') {
    const output = path.join(outDir, 'samples.jsonl');
    console.log(`Writing ${path.relative(process.cwd(), output)}`);
    ok = await runLongSession({
      project: size(10, 1000),
      durationSeconds: parseDuration(values.duration),
      intervalSeconds: parseDuration(values.interval),
      editSeconds: parseDuration(values['edit-every']),
      restartSeconds: parseDuration(values['restart-every']),
      pauseSeconds: parseDuration(values['pause-every']),
      headless: values.headless,
      output,
    });
  } else {
    const base: Omit<RunOptions, 'project'> = {
      headless: values.headless,
      mute: true,
      playSeconds: positive('seconds', values.seconds),
      hiddenSeconds: positive('hidden-seconds', values['hidden-seconds']),
    };
    const variants: [string, () => Promise<RunResult>][] = [];
    const add = (name: string, run: (options: RunOptions) => Promise<RunResult>, project: RunOptions['project']) =>
      variants.push([name, () => run({ ...base, project })]);

    if (scenario === 'load') {
      const project = size(10, 1000);
      add(`${project.tracks}x${project.notes}`, (options) => runLoad(options), project);
    } else if (scenario === 'matrix') {
      for (const tracks of [10, 50, 100]) {
        for (const notes of [1000, 10_000, 100_000]) add(`${tracks}x${notes}`, (options) => runLoad(options), { tracks, notes });
      }
    } else if (scenario === 'meters') {
      const project = size(50, 10_000);
      add('metersOn', (options) => runLoad(options, 'on'), project);
      add('metersOff', (options) => runLoad(options, 'off'), project);
      add('mixerHidden', (options) => runLoad(options, 'hidden'), project);
    } else if (scenario === 'background') {
      add('background', runBackground, size(10, 1000));
    } else if (scenario === 'reconnect') {
      add('reconnect', runReconnect, size(10, 1000));
    } else {
      add('selfcheck', runSelfCheck, size(10, 10_000));
    }

    const columns: Record<string, Record<string, Aggregate>> = {};
    const raw: Record<string, unknown> = {};
    let env: ReturnType<typeof environment> | null = null;
    const collected = new Map(variants.map(([name]) => [name, { runs: [] as RunResult[], errors: [] as string[] }]));
    // 자체 점검은 판정이 목적이라 한 번이면 된다.
    for (let i = 0; i < (scenario === 'selfcheck' ? 1 : repeats); i++) {
      // 기기 상태의 흐름이 한 변형에만 쌓이지 않도록 변형을 번갈아 잰다.
      for (const [name, run] of variants) {
        const { runs, errors } = collected.get(name)!;
        const started = Date.now();
        try {
          const result = await run();
          runs.push(result);
          env ??= environment(result.browserVersion, values.headless);
          console.log(`${name} run ${i + 1}: ${Math.round((Date.now() - started) / 1000)}s`);
        } catch (error) {
          // 한 조합이 실패해도 나머지 측정은 계속하고, 실패는 결과에 남긴다.
          ok = false;
          errors.push(String(error));
          console.error(`${name} run ${i + 1} failed: ${String(error).split('\n')[0]}`);
        }
        columns[name] = aggregate(runs.map((item) => item.metrics));
        raw[name] = { completedRuns: runs.length, errors, summary: columns[name], runs };
        writeFileSync(path.join(outDir, 'raw.json'), JSON.stringify({ scenario, environment: env, options: values, results: raw }));
      }
    }
    console.log('');
    console.log(env);
    printTable(columns);
    console.log(`\nRaw data: ${path.relative(process.cwd(), path.join(outDir, 'raw.json'))}`);

    if (scenario === 'selfcheck' && ok) {
      const value = (key: string) => columns.selfcheck[key].median ?? 0;
      const checks: [string, boolean][] = [
        ['200 ms block appears as a long task', value('block200.longTaskMaxMs') >= 200],
        ['200 ms block appears as a frame interval', value('block200.frameMaxMs') >= 200],
        ['200 ms block adds dropped frames', value('block200.droppedFrames') > value('baseline.droppedFrames')],
        ['1500 ms block appears as a long task', value('block1500.longTaskMaxMs') >= 1500],
        ['1500 ms block appears as late sources', value('block1500.lateSources') > value('baseline.lateSources')],
        ['1500 ms block appears as lateness', value('block1500.maxLatenessMs') >= 100],
        ['1500 ms block appears as dropped notes', value('block1500.droppedSampledNotes') > value('baseline.droppedSampledNotes')],
      ];
      for (const [name, passed] of checks) console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}`);
      ok = checks.every(([, passed]) => passed);
    }
  }
} finally {
  await stopServer();
}
process.exit(ok ? 0 : 1);

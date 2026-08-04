#!/usr/bin/env node
/**
 * Entry point: resolve config, warm the bank, start the local server, open a browser.
 */
import { spawn } from 'node:child_process';
import { QuestionBank } from '../bank/store.js';
import { detectRuntimes } from '../exec/languages.js';
import { USAGE, UsageError, parseArgs, readVersion } from '../config.js';
import { examsDir } from '../paths.js';
import { buildApp } from './app.js';
import { ExamStore } from './examStore.js';
import { describeProviders } from '../ai/provider.js';

async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`mockgca: ${err.message}\n${USAGE}`);
      process.exit(2);
    }
    throw err;
  }

  if (parsed.kind === 'help') {
    console.log(USAGE.trim());
    return;
  }
  if (parsed.kind === 'version') {
    console.log(readVersion());
    return;
  }

  const { config } = parsed;

  const bank = new QuestionBank(config.bankDir);
  const report = await bank.init();

  const exams = new ExamStore(examsDir(config.dataDir));
  await exams.init();

  const app = await buildApp({ config, bank, exams });
  const address = await app.listen({ port: config.port, host: config.host });

  const [runtimes, providers] = await Promise.all([detectRuntimes(), describeProviders(config)]);
  const counts = bank.countsBySlot();
  const missingSlots = ([1, 2, 3, 4] as const).filter((slot) => counts[slot] === 0);

  console.log(`
  mockGCA v${config.version}

  ${address}

  Bank        ${bank.dir}
              ${report.loaded} question(s)  ·  slots  1:${counts[1]}  2:${counts[2]}  3:${counts[3]}  4:${counts[4]}
  Data        ${config.dataDir}
  Languages   ${[...runtimes].map(([id, r]) => `${id} (${r.version})`).join(', ') || 'none detected'}
  AI          ${providers.map((p) => `${p.id}${p.available ? '' : ' (unavailable)'}`).join(', ')}
`);

  if (report.skipped.length > 0) {
    console.warn(`  ${report.skipped.length} question file(s) could not be loaded:`);
    for (const { file, reason } of report.skipped.slice(0, 5)) {
      console.warn(`    ${file}\n      ${reason.split('\n')[0]}`);
    }
    console.warn('');
  }

  if (missingSlots.length > 0) {
    console.warn(
      `  Slot(s) ${missingSlots.join(', ')} have no validated question, so an exam can't be drawn yet.\n` +
        '  Use "Find new questions" in the app to generate some.\n',
    );
  }

  if (runtimes.size === 0) {
    console.warn('  No language runtime was detected. Install Python 3 to run solutions.\n');
  }

  if (config.open) openBrowser(address);

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/** Best-effort browser launch; never fatal, since the URL is printed anyway. */
function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];

  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* the user can click the printed URL */
  }
}

await main();

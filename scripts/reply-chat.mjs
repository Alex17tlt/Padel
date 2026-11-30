import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs the live chat reply flow once: evaluate, then generate and send.
 *
 *   npm run reply -- Сегодня ракетка меня не слушалась
 *   npm run reply -- --as Иван Сегодня ракетка меня не слушалась
 *
 * Uses tsx when this checkout has dev dependencies. Otherwise runs the built
 * file, or the app container when this machine only has Docker.
 */

const args = process.argv.slice(2);
const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
const dist = path.resolve('dist/server/reply-once.js');
const hasSqlite = fs.existsSync(path.resolve('node_modules/better-sqlite3'));

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (fs.existsSync(tsxCli)) {
  run(process.execPath, [tsxCli, 'server/reply-once.ts', ...args]);
}

if (hasSqlite && fs.existsSync(dist)) {
  run(process.execPath, [dist, ...args]);
}

run('docker', ['exec', '-i', 'padel-club', 'node', 'dist/server/reply-once.js', ...args]);

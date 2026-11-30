import 'dotenv/config';
import { runManualChatReply } from './telegram.js';

function parseArgs(argv: string[]): { text: string; senderName: string } {
  let senderName = 'Тест';
  const parts: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--as' && argv[i + 1]) {
      senderName = argv[++i];
      continue;
    }
    parts.push(argv[i]);
  }
  return { text: parts.join(' ').trim(), senderName };
}

const { text, senderName } = parseArgs(process.argv.slice(2));

try {
  await runManualChatReply(text || undefined, text ? senderName : undefined);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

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
if (!text) {
  console.error('Укажите текст сообщения.');
  console.error('  npm run reply -- Сегодня ракетка меня не слушалась');
  console.error('  npm run reply -- --as Иван Сегодня ракетка меня не слушалась');
  process.exit(1);
}

try {
  await runManualChatReply(text, senderName);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

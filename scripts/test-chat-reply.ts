import 'dotenv/config';
import { db } from '../server/db.js';
import { previewChatReply } from '../server/telegram.js';

/**
 * Dry-run tester for generateChatReply (and optionally evaluateShouldReply).
 * Nothing is sent to Telegram and nothing is written to the database.
 *
 * Examples:
 *   npm run reply:preview
 *   npm run reply:preview -- --eval
 *   npm run reply:preview -- --as Иван Сегодня ракетка меня не слушалась
 *   npm run reply:preview -- --as Иван --n 3 --eval У меня опять спина после вчерашней игры
 *   npm run reply:preview -- --no-history --as Мария Кто заберёт мячи на четверг?
 */

interface Scenario {
  label: string;
  senderName: string;
  latestMessageText: string;
  recentLines: Array<{ author: string; text: string }>;
}

interface CliOptions {
  senderName?: string;
  message: string;
  count: number;
  withEval: boolean;
  noHistory: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  let senderName: string | undefined;
  let count = 1;
  let withEval = false;
  let noHistory = false;
  const parts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--as' && argv[i + 1]) {
      senderName = argv[++i];
    } else if (arg === '--n' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
        count = parsed;
      }
    } else if (arg === '--eval') {
      withEval = true;
    } else if (arg === '--no-history') {
      noHistory = true;
    } else {
      parts.push(arg);
    }
  }

  return {
    senderName,
    message: parts.join(' ').trim(),
    count,
    withEval,
    noHistory,
  };
}

function loadSampleNames(): [string, string, string] {
  const rows = db
    .prepare('SELECT name FROM players ORDER BY name COLLATE NOCASE ASC LIMIT 3')
    .all() as Array<{ name: string }>;
  const names = rows.map((r) => r.name.trim()).filter(Boolean);
  return [names[0] || 'Алексей', names[1] || 'Дмитрий', names[2] || 'Иван'];
}

function defaultScenarios(): Scenario[] {
  const [p1, p2, p3] = loadSampleNames();
  return [
    {
      label: 'Оправдание после поражения',
      senderName: p1,
      latestMessageText: 'У меня сегодня ракетка вообще не слушалась, да и свет на корте слепил',
      recentLines: [
        { author: p2, text: 'Ну что, потные вышли с корта?' },
        { author: p3, text: 'Второй сет вообще без шансов пролетел' },
      ],
    },
    {
      label: 'Подкол про счёт / партнёра',
      senderName: p2,
      latestMessageText: 'В следующий раз играю только с нормальным напарником, а не с тем, кто в сетку подаёт',
      recentLines: [
        { author: p1, text: 'Хорошо поиграли, почти догнали' },
      ],
    },
    {
      label: 'Опоздание / логистика',
      senderName: p3,
      latestMessageText: 'Еду на корт, навигатор рисует +15 минут, но я точно успею к разминке',
      recentLines: [
        { author: p1, text: 'Мы уже у входа, ждём всех' },
      ],
    },
    {
      label: 'Уверенная заявка на реванш',
      senderName: p1,
      latestMessageText: 'Давайте в четверг реванш, я наконец высплюсь и всех вынесу',
      recentLines: [
        { author: p2, text: 'Таблица после прошлого турнира красивая получилась' },
      ],
    },
    {
      label: 'Бытовое / финансовое (хорошо проверять с --eval)',
      senderName: p2,
      latestMessageText: 'Оплатил корт, по 750 с каждого, кидайте на карту',
      recentLines: [
        { author: p3, text: 'Забронировали на 19:00?' },
      ],
    },
  ];
}

function ensureApiKey(): void {
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.error('OPENROUTER_API_KEY не задан в .env — не могу вызвать OpenRouter.');
    process.exit(1);
  }
}

async function runScenario(scenario: Scenario, opts: CliOptions, useDbHistory: boolean): Promise<void> {
  console.log(`\n=== ${scenario.label} ===`);
  console.log(`${scenario.senderName}: «${scenario.latestMessageText}»`);

  if (scenario.recentLines.length > 0 && !opts.noHistory) {
    console.log('Контекст чата:');
    for (const line of scenario.recentLines) {
      console.log(`  ${line.author}: ${line.text}`);
    }
  }

  for (let i = 0; i < opts.count; i++) {
    const result = await previewChatReply({
      senderName: scenario.senderName,
      latestMessageText: scenario.latestMessageText,
      recentLines: opts.noHistory ? [] : useDbHistory ? undefined : scenario.recentLines,
      useDbHistory: !opts.noHistory && useDbHistory,
      withEval: opts.withEval && i === 0,
    });

    if (i === 0) {
      const ctxInfo = result.hasStandings
        ? `турнир #${result.tournamentId} (с таблицей)`
        : 'без таблицы турнира';
      console.log(`Модель: ${result.model} | Контекст: ${ctxInfo}`);
      if (result.evaluation) {
        console.log(
          `Gate (${result.evaluation.model}): shouldReply=${result.evaluation.shouldReply} | raw=${result.evaluation.raw || '(пусто)'}`
        );
      }
    }

    const prefix = opts.count > 1 ? `[${i + 1}/${opts.count}] ` : '';
    console.log(`${prefix}🎙 ${result.reply || '(пустой ответ)'}`);
    if (result.usedFacts.length > 0) {
      console.log(`${prefix}   Использованы факты: ${result.usedFacts.join(' | ')}`);
    } else if (result.usedFactIds.length > 0) {
      console.log(`${prefix}   usedFactIds: ${result.usedFactIds.join(', ')}`);
    }
  }
}

async function main(): Promise<void> {
  ensureApiKey();
  const opts = parseArgs(process.argv.slice(2));

  console.log('Dry-run: в Telegram ничего не отправляется, в базу ничего не пишется.');

  if (opts.message) {
    await runScenario(
      {
        label: 'Пользовательская реплика',
        senderName: opts.senderName || 'Тест',
        latestMessageText: opts.message,
        recentLines: [],
      },
      opts,
      true
    );
    return;
  }

  const scenarios = defaultScenarios();
  for (const scenario of scenarios) {
    await runScenario(scenario, opts, false);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

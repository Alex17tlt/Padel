import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

/**
 * One-shot check: when this bot is added to a chat, generate a short greeting
 * and send it once. The process then exits and never replies to later messages.
 *
 * Stop the app server first — Telegram allows only one getUpdates consumer.
 *
 *   npm run greet
 *   npm run greet -- --now    (send immediately to TELEGRAM_CHAT_ID)
 */

const WAIT_MS = 15 * 60 * 1000;

interface TgUser {
  id: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
}

interface TgChat {
  id: number;
  title?: string;
  type?: string;
  username?: string;
}

interface TgChatMember {
  status: string;
  user: TgUser;
}

interface TgUpdate {
  update_id: number;
  message?: {
    chat: TgChat;
    message_thread_id?: number;
    new_chat_members?: TgUser[];
  };
  my_chat_member?: {
    chat: TgChat;
    old_chat_member: TgChatMember;
    new_chat_member: TgChatMember;
  };
}

interface JoinTarget {
  chatId: number;
  title: string;
  threadId?: number;
}

function readConfig(filename: string): string {
  try {
    const filePath = path.resolve(process.cwd(), 'config', filename);
    if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf-8').trim();
  } catch (err) {
    console.warn(`Не удалось прочитать config/${filename}:`, err);
  }
  return '';
}

function jokeBullets(markdown: string): string[] {
  const plain = markdown.replace(/<!--[\s\S]*?-->/g, '');
  return plain
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^[-*]\s+(.+)$/)?.[1]?.trim() ?? '')
    .filter((line) => line.length >= 4);
}

function sampleBullets(bullets: string[], count: number): string[] {
  const copy = [...bullets];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

const FALLBACK_GREETING =
  'Всем привет, я ваш утренний комментатор. Корт ещё не открыт, а я уже на связи — и помню главное правило: проигрыш у нас всегда называется «играл слишком жёстко».';

async function generateGreeting(chatTitle: string): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    console.warn('OPENROUTER_API_KEY не задан — отправлю запасное приветствие.');
    return FALLBACK_GREETING;
  }

  const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
  const persona = readConfig('commentator-persona.md');
  const bullets = sampleBullets(jokeBullets(readConfig('inside-jokes.md')), 6);
  const facts =
    bullets.length > 0
      ? bullets.map((line) => `- ${line}`).join('\n')
      : '(локальных фактов нет)';

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'Padel Club Greeting',
    },
    body: JSON.stringify({
      model,
      temperature: 0.9,
      messages: [
        {
          role: 'system',
          content: `${persona || 'Ты ироничный, но дружелюбный комментатор утреннего падел-клуба.'}

Тебя только что добавили в рабочий Telegram-чат коллег. Напиши ОДНО короткое приветствие: 1–2 предложения, живой разговорный русский, лёгкая ирония, максимум один местный факт из списка ниже. В чате есть руководители — остроумно и уважительно, без жёстких прожарок и без пошлости. Не упоминай, что ты ИИ. Без markdown, без кавычек вокруг текста, без списков.

Местные факты (используй не больше одного, можно не использовать):
${facts}`,
        },
        {
          role: 'user',
          content: `Чат: «${chatTitle}». Поприветствуй коллег — ты только что зашёл и готов комментировать утренний падел.`,
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.warn(`OpenRouter ${res.status}: ${errText}`);
    console.warn('Отправлю запасное приветствие.');
    return FALLBACK_GREETING;
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = data.choices?.[0]?.message?.content?.trim() ?? '';
  const text = raw
    .replace(/^```(?:\w+)?\s*/i, '')
    .replace(/\s*```$/, '')
    .replace(/^["«]|["»]$/g, '')
    .trim();

  if (!text) {
    console.warn('Модель вернула пустой текст — отправлю запасное приветствие.');
    return FALLBACK_GREETING;
  }
  return text;
}

async function telegram<T>(token: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 20_000),
  });
  const data = (await res.json()) as { ok?: boolean; description?: string; result?: T };
  if (!res.ok || !data.ok) {
    const hint =
      res.status === 409
        ? ' Другой процесс уже читает обновления этого бота — остановите сервер и запустите скрипт снова.'
        : '';
    throw new Error(`Telegram ${method} (${res.status}): ${data.description || 'ошибка'}.${hint}`);
  }
  return data.result as T;
}

async function sendGreeting(token: string, target: JoinTarget, text: string): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: target.chatId,
    text,
    disable_web_page_preview: true,
  };
  if (target.threadId) payload.message_thread_id = target.threadId;
  await telegram(token, 'sendMessage', payload);
}

function detectJoin(update: TgUpdate, botId: number): JoinTarget | null {
  const membership = update.my_chat_member;
  if (membership && membership.new_chat_member.user.id === botId) {
    const next = membership.new_chat_member.status;
    const prev = membership.old_chat_member.status;
    const becameMember =
      (next === 'member' || next === 'administrator' || next === 'creator') &&
      (prev === 'left' || prev === 'kicked');
    if (!becameMember) return null;
    const chat = membership.chat;
    return {
      chatId: chat.id,
      title: chat.title || chat.username || chat.type || String(chat.id),
    };
  }

  const members = update.message?.new_chat_members;
  if (members?.some((user) => user.id === botId) && update.message) {
    const chat = update.message.chat;
    return {
      chatId: chat.id,
      title: chat.title || chat.username || chat.type || String(chat.id),
      threadId: update.message.message_thread_id,
    };
  }

  return null;
}

async function waitUntilAdded(token: string, botId: number): Promise<JoinTarget> {
  let offset = 0;
  try {
    const backlog = await telegram<TgUpdate[]>(token, 'getUpdates', {
      offset: -1,
      timeout: 0,
      allowed_updates: ['message', 'my_chat_member'],
    });
    if (backlog.length > 0) offset = backlog[backlog.length - 1].update_id + 1;
  } catch (err) {
    console.warn('Не удалось пропустить старые обновления:', err);
  }

  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const updates = await telegram<TgUpdate[]>(token, 'getUpdates', {
      offset,
      timeout: 25,
      allowed_updates: ['message', 'my_chat_member'],
    });

    for (const update of updates) {
      offset = update.update_id + 1;
      const joined = detectJoin(update, botId);
      if (joined) return joined;
    }
  }

  throw new Error('За 15 минут бота ни в один чат не добавили.');
}

async function main(): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || token.startsWith('123456789:')) {
    throw new Error('Задайте настоящий TELEGRAM_BOT_TOKEN в .env');
  }

  const me = await telegram<TgUser>(token, 'getMe');
  const botName = me.username ? `@${me.username}` : me.first_name || `id ${me.id}`;

  let target: JoinTarget;
  if (process.argv.includes('--now')) {
    const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
    if (!chatId) throw new Error('Для --now нужен TELEGRAM_CHAT_ID в .env');
    const threadRaw = process.env.TELEGRAM_THREAD_ID?.trim();
    const threadId = threadRaw ? Number(threadRaw) : undefined;
    target = {
      chatId: Number(chatId),
      title: `чат ${chatId}`,
      threadId: threadId && Number.isFinite(threadId) ? threadId : undefined,
    };
    console.log(`${botName} сразу пишет в ${target.title}. Ответов на сообщения не будет.`);
  } else {
    console.log(`${botName} ждёт, пока его добавят в чат.`);
    console.log('Добавьте бота в группу — он поприветствует её один раз и завершится.');
    console.log('Если бот уже в чате, удалите его и добавьте снова. Либо: npm run greet -- --now');
    target = await waitUntilAdded(token, me.id);
    console.log(`Бота добавили в «${target.title}». Сочиняю приветствие...`);
  }

  const greeting = await generateGreeting(target.title);
  await sendGreeting(token, target, greeting);
  console.log('Отправлено. Дальше бот молчит.');
  console.log(greeting);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

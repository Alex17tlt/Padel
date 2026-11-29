import fs from 'node:fs';
import path from 'node:path';
import { MatchRow, ParticipantRow, StandingEntry } from './engine.js';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readConfigFile(filename: string, fallback: string): string {
  try {
    const filePath = path.resolve(process.cwd(), 'config', filename);
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf-8').trim();
    }
  } catch (err) {
    console.warn(`[Config] Could not read ${filename}:`, err);
  }
  return fallback;
}

async function sendTelegramMessage(text: string, parseMode?: 'HTML'): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const threadId = process.env.TELEGRAM_THREAD_ID?.trim();

  if (!token || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID не заданы в .env');
  }

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  };
  if (parseMode) payload.parse_mode = parseMode;
  if (threadId) payload.message_thread_id = Number(threadId);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Telegram API error (${res.status}): ${errBody}`);
  }
}

async function sendTelegramTyping(): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const threadId = process.env.TELEGRAM_THREAD_ID?.trim();
  if (!token || !chatId) return;

  try {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      action: 'typing',
    };
    if (threadId) payload.message_thread_id = Number(threadId);

    await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-critical
  }
}

function buildResultsHtml(
  mode: 'americano' | 'mexicano',
  standings: StandingEntry[],
  totalGames: number
): string {
  const modeTitle = mode === 'mexicano' ? 'Mexicano' : 'Americano';
  const lines: string[] = [
    `🎾 <b>Турнир завершён!</b>`,
    `<i>${modeTitle} · сыграно игр: ${totalGames}</i>`,
    '',
  ];

  for (const s of standings) {
    const medal =
      s.place === 1 ? '🥇 ' : s.place === 2 ? '🥈 ' : s.place === 3 ? '🥉 ' : '';
    const diffStr = s.pointDiff > 0 ? `+${s.pointDiff}` : `${s.pointDiff}`;
    const guestTag = s.isGuest ? ' <i>(гость)</i>' : '';
    lines.push(
      `${medal}<b>${s.place}. ${escapeHtml(s.displayName)}</b>${guestTag} — <b>${s.avgPoints.toFixed(
        2
      )}</b> ср. <i>(${s.wins}В/${s.draws}Н/${s.losses}П, разн. ${diffStr})</i>`
    );
  }

  const appUrl = process.env.PUBLIC_APP_URL?.trim();
  if (appUrl) {
    lines.push('', `📊 <a href="${escapeHtml(appUrl)}">Открыть статистику и историю</a>`);
  }

  return lines.join('\n');
}

function buildMatchHighlights(
  participants: ParticipantRow[],
  matches: MatchRow[]
): string {
  const nameOf = new Map<number, string>();
  for (const p of participants) nameOf.set(p.id, p.display_name);

  const completed = matches.filter(
    (m) => m.completed === 1 && m.score1 !== null && m.score2 !== null
  );
  if (completed.length === 0) return 'Матчей нет.';

  let biggestBlowout: { text: string; diff: number } | null = null;
  let closestMatch: { text: string; diff: number } | null = null;

  const matchLines: string[] = [];
  completed.forEach((m, idx) => {
    const s1 = m.score1!;
    const s2 = m.score2!;
    const diff = Math.abs(s1 - s2);
    const t1 = `${nameOf.get(m.team1_p1)} и ${nameOf.get(m.team1_p2)}`;
    const t2 = `${nameOf.get(m.team2_p1)} и ${nameOf.get(m.team2_p2)}`;
    const summary = `Игра ${idx + 1}: ${t1} vs ${t2} — счёт ${s1}:${s2}`;
    matchLines.push(summary);

    if (!biggestBlowout || diff > biggestBlowout.diff) {
      biggestBlowout = { text: summary, diff };
    }
    if (!closestMatch || diff < closestMatch.diff) {
      closestMatch = { text: summary, diff };
    }
  });

  return [
    `Самый крупный разрыв в счёте: ${biggestBlowout?.text}`,
    `Самая упорная игра: ${closestMatch?.text}`,
    `Все матчи по порядку:\n${matchLines.join('\n')}`,
  ].join('\n\n');
}

async function generateHumorMessages(
  mode: 'americano' | 'mexicano',
  standings: StandingEntry[],
  participants: ParticipantRow[],
  matches: MatchRow[],
  messageCount: 1 | 2
): Promise<string[]> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return [];

  const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';

  const persona = readConfigFile(
    'commentator-persona.md',
    'Ты остроумный, слегка драматичный, но дружелюбный спортивный комментатор падел-клуба на русском языке.'
  );
  const insideJokes = readConfigFile('inside-jokes.md', '');

  const standingsText = standings
    .map(
      (s) =>
        `${s.place} место: ${s.displayName} — ср. балл ${s.avgPoints.toFixed(2)}, В/Н/П ${s.wins}/${s.draws}/${s.losses}, разница мячей ${
          s.pointDiff >= 0 ? '+' + s.pointDiff : s.pointDiff
        }`
    )
    .join('\n');

  const highlights = buildMatchHighlights(participants, matches);

  const countInstruction =
    messageCount === 2
      ? 'Напиши РОВНО 2 отдельных сообщения: первое — главный иронично-драматичный итог турнира от лица комментатора; второе — короткая добивка вдогонку («И ещё один штрих из раздевалки...» / наблюдение про конкретный матч или связку).'
      : 'Напиши РОВНО 1 яркое сообщение с иронично-драматичным комментарием по итогам турнира.';

  const systemPrompt = `${persona}

${insideJokes ? `=== ЛОКАЛЬНЫЕ ШУТКИ И ДОСЬЕ НА ИГРОКОВ ===\n${insideJokes}\n==========================================` : ''}

Верни ответ СТРОГО в формате JSON без обёрток:
{"messages": ["текст сообщения 1"${messageCount === 2 ? ', "текст сообщения 2"' : ''}]}`;

  const userPrompt = `Только что завершился турнир по паделу (режим: ${mode === 'mexicano' ? 'Mexicano' : 'Americano'}).

Итоговая таблица:
${standingsText}

Хайлайты и матчи:
${highlights}

Задание: ${countInstruction}
Не упоминай никакие глобальные или сезонные рейтинги — комментируй только сегодняшний турнир!`;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': 'Padel Club Commentator',
    },
    body: JSON.stringify({
      model,
      temperature: 0.85,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = data.choices?.[0]?.message?.content?.trim() || '';
  if (!raw) return [];

  // Parse JSON safely (even if model wrapped it in ```json ... ```)
  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { messages?: unknown };
    if (Array.isArray(parsed.messages)) {
      return parsed.messages
        .map((m) => String(m).trim())
        .filter((m) => m.length > 0)
        .slice(0, 2);
    }
  } catch {
    // Fallback if model returned plain text instead of JSON
    return [raw];
  }

  return [];
}

/**
 * Sends tournament results + 1 or 2 sarcastic commentator follow-ups to Telegram.
 */
export async function sendTournamentToTelegram(params: {
  mode: 'americano' | 'mexicano';
  standings: StandingEntry[];
  participants: ParticipantRow[];
  matches: MatchRow[];
}): Promise<{ resultsSent: boolean; humorCount: number; error?: string }> {
  const completedCount = params.matches.filter((m) => m.completed === 1).length;

  try {
    const html = buildResultsHtml(params.mode, params.standings, completedCount);
    await sendTelegramMessage(html, 'HTML');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Telegram] Failed to send results:', msg);
    return { resultsSent: false, humorCount: 0, error: msg };
  }

  // Decide randomly: 1 message (~55%) or 2 messages (~45%)
  const desiredCount: 1 | 2 = Math.random() < 0.45 ? 2 : 1;
  let humorSent = 0;

  try {
    await sendTelegramTyping();
    const [humorMessages] = await Promise.all([
      generateHumorMessages(
        params.mode,
        params.standings,
        params.participants,
        params.matches,
        desiredCount
      ),
      sleep(2500),
    ]);

    for (let i = 0; i < humorMessages.length; i++) {
      if (i > 0) {
        await sendTelegramTyping();
        await sleep(3200);
      }
      await sendTelegramMessage(`🎙 ${humorMessages[i]}`);
      humorSent += 1;
    }
  } catch (err) {
    console.error('[Telegram/OpenRouter] Humor generation failed (results were still sent):', err);
  }

  return { resultsSent: true, humorCount: humorSent };
}

/**
 * One-click verification helper for setup testing
 */
export async function sendTestIntegrationPing(): Promise<{
  telegramOk: boolean;
  aiComment?: string;
  error?: string;
}> {
  try {
    let aiLine = '';
    if (process.env.OPENROUTER_API_KEY?.trim()) {
      const model = process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash';
      const persona = readConfigFile('commentator-persona.md', '');
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: persona || 'Ты спортивный комментатор падела.' },
            {
              role: 'user',
              content:
                'Скажи в 1–2 коротких предложениях по-русски в микрофон: проверка связи в нашем падел-чате прошла успешно, корты ждут героев!',
            },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        aiLine = data.choices?.[0]?.message?.content?.trim() || '';
      }
    }

    const msg = aiLine
      ? `✅ <b>Связь с падел-приложением установлена!</b>\n\n🎙 ${escapeHtml(aiLine)}`
      : `✅ <b>Связь с падел-приложением установлена!</b>\n<i>(OpenRouter ключ ещё не указан — добавьте его в .env для шуток комментатора)</i>`;

    await sendTelegramMessage(msg, 'HTML');
    return { telegramOk: true, aiComment: aiLine };
  } catch (err) {
    return {
      telegramOk: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

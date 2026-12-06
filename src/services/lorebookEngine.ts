import type { LorebookEntry, Message } from "../types";

/** Сколько записей лорбука максимум уходит в один запрос. */
export const LOREBOOK_MAX_ENTRIES = 8;
/** Общий лимит текста активированных записей, в символах (~1000 токенов). */
export const LOREBOOK_MAX_CHARS = 3000;

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Ключ срабатывает с начала слова: «art» найдёт «Art» и «artist», но не
 * «party». Конец не проверяем намеренно: русские ключи пишут основой
 * («Москв» → «Москве», «Москвой»), и жёсткая граница слова сломала бы их.
 */
function matchesKey(haystack: string, key: string): boolean {
  const startsWithWordChar = WORD_CHAR.test(key[0]);
  let from = 0;

  while (true) {
    const index = haystack.indexOf(key, from);
    if (index === -1) return false;
    if (!startsWithWordChar || index === 0 || !WORD_CHAR.test(haystack[index - 1])) {
      return true;
    }
    from = index + 1;
  }
}

export function recentLoreText(messages: Message[], lookback = 3): string {
  return messages.slice(-lookback)
    .map((message) => message.swipes[message.currentSwipeIndex] ?? "")
    .join("\n")
    .toLowerCase();
}

export function matchesLoreKeys(haystack: string, keys: string[]): boolean {
  return keys.some((key) => {
    const clean = key.trim().toLowerCase();
    return clean.length > 0 && matchesKey(haystack, clean);
  });
}

/**
 * Сканирует последние сообщения на наличие ключевых слов lorebook
 * и возвращает активированные записи для инъекции в запрос.
 *
 * Объём ограничен (`LOREBOOK_MAX_ENTRIES`, `LOREBOOK_MAX_CHARS`): один широкий
 * ключ не должен раздувать каждый ход. Записи берутся в порядке списка, не
 * влезшая запись пропускается, а слишком длинная первая обрезается.
 */
export function activateLorebook(
  entries: LorebookEntry[],
  recentMessages: Message[],
  lookback = 3,
  budget = { entries: LOREBOOK_MAX_ENTRIES, chars: LOREBOOK_MAX_CHARS }
): LorebookEntry[] {
  const active = entries.filter((e) => e.isActive);
  if (active.length === 0) return [];

  const haystack = recentLoreText(recentMessages, lookback);
  const matched = active.filter((entry) => matchesLoreKeys(haystack, entry.keys));

  const result: LorebookEntry[] = [];
  let usedChars = 0;

  for (const entry of matched) {
    if (result.length >= budget.entries) break;

    const remaining = budget.chars - usedChars;
    if (entry.content.length <= remaining) {
      result.push(entry);
      usedChars += entry.content.length;
    } else if (result.length === 0) {
      result.push({ ...entry, content: `${entry.content.slice(0, remaining - 1).trimEnd()}…` });
      usedChars = budget.chars;
    }
  }

  return result;
}

import type { Message } from "../types";

/**
 * Окно истории, которое уходит в запрос.
 *
 * В ступенчатом режиме начало окна смещается шагом 10 сообщений, поэтому
 * между соседними ходами начало истории совпадает и может попасть в кэш
 * провайдера. Скользящий режим отрезает по одному сообщению за ход.
 */
export function getSliceForContext(
  allContextMessages: Message[],
  windowSize: number,
  steppedEnabled: boolean
): Message[] {
  if (!steppedEnabled || allContextMessages.length <= windowSize) {
    return allContextMessages.slice(-windowSize);
  }

  const step = 10;
  const overflow = allContextMessages.length - windowSize;
  const steppedStart = Math.floor(overflow / step) * step;
  return allContextMessages.slice(steppedStart);
}

/**
 * Грубая оценка числа токенов без токенизатора. Кириллица тяжелее латиницы
 * (около 2–3 символов на токен), поэтому берём заведомо осторожное значение:
 * лучше слегка недогрузить окно, чем получить отказ провайдера.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2.5);
}

/** Запас на служебные поля формата сообщений. */
const TURN_OVERHEAD_TOKENS = 4;

/** Минимум реплик, который остаётся в запросе при любой нехватке места. */
const MIN_KEPT_TURNS = 2;

/**
 * Потолок входа для облачных провайдеров, у которых окно модели неизвестно.
 * Заведомо ниже типичных 128k: срабатывает только на экстремальных историях.
 */
const CLOUD_INPUT_CEILING_TOKENS = 60_000;

/** Запас на ответ, если `maxTokens` в настройках не задан. */
const DEFAULT_REPLY_TOKENS = 4096;

/**
 * Укладывает историю в окно модели с учётом системного промпта, хвоста хода и
 * места под ответ. Для локальных моделей берётся `localNumCtx`, для облачных —
 * осторожный потолок. Хвост хода в историю не входит: его вызывающий
 * добавляет после.
 */
export function fitHistoryToContext<T extends { content: string }>(
  history: T[],
  parts: {
    system: string;
    tail: string;
    isLocal: boolean;
    numCtx?: number;
    maxTokens?: number;
  }
): T[] {
  const reply = parts.maxTokens ?? DEFAULT_REPLY_TOKENS;
  const windowTokens = parts.isLocal
    ? (parts.numCtx ?? 16384) - reply
    : CLOUD_INPUT_CEILING_TOKENS;
  const budget =
    windowTokens - estimateTokens(parts.system) - estimateTokens(parts.tail);

  // Локальное окно меньше одного системного промпта — резать историю
  // бессмысленно, оставляем минимум и даём провайдеру самому сообщить об этом.
  return trimTurnsToBudget(history, Math.max(budget, 1));
}

/**
 * Окно считается репликами, но несколько огромных сообщений способны
 * переполнить контекст модели. Если история не влезает в бюджет, с начала
 * отрезаются самые старые реплики, пока не уложимся. Последние
 * `MIN_KEPT_TURNS` не трогаем никогда: без них запрос теряет смысл.
 *
 * Возвращает тот же массив, если резать нечего (стабильный префикс для кэша
 * провайдера при этом не меняется).
 */
export function trimTurnsToBudget<T extends { content: string }>(
  turns: T[],
  budgetTokens: number
): T[] {
  if (!Number.isFinite(budgetTokens) || budgetTokens <= 0) return turns;

  const costs = turns.map((turn) => estimateTokens(turn.content) + TURN_OVERHEAD_TOKENS);
  let total = costs.reduce((sum, cost) => sum + cost, 0);
  if (total <= budgetTokens) return turns;

  let start = 0;
  while (start < turns.length - MIN_KEPT_TURNS && total > budgetTokens) {
    total -= costs[start];
    start += 1;
  }

  return turns.slice(start);
}

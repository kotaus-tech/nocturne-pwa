import { describe, expect, it } from "vitest";
import {
  LOREBOOK_MAX_CHARS,
  LOREBOOK_MAX_ENTRIES,
  activateLorebook,
} from "../src/services/lorebookEngine";
import {
  estimateTokens,
  fitHistoryToContext,
  trimTurnsToBudget,
} from "../src/services/contextWindow";
import type { LorebookEntry, Message } from "../src/types";

function say(text: string): Message {
  return {
    id: "m",
    sessionId: "s",
    sender: "user",
    swipes: [text],
    currentSwipeIndex: 0,
    timestamp: 1,
  };
}

function entry(id: string, keys: string[], content = "знание"): LorebookEntry {
  return { id, keys, content, isActive: true };
}

describe("лорбук: поиск ключей", () => {
  it("срабатывает с начала слова, но не внутри слова", () => {
    const art = entry("art", ["art"]);

    expect(activateLorebook([art], [say("Он художник, любит Art")])).toHaveLength(1);
    expect(activateLorebook([art], [say("Она artist")])).toHaveLength(1);
    expect(activateLorebook([art], [say("Мы были на party")])).toHaveLength(0);
  });

  it("ключи-основы для русского работают по склонениям", () => {
    const city = entry("city", ["москв"]);

    expect(activateLorebook([city], [say("Мы приехали в Москве")])).toHaveLength(1);
    expect(activateLorebook([city], [say("Поехали за Москву")])).toHaveLength(1);
  });

  it("ключ с небуквенным началом не требует границы слова", () => {
    expect(activateLorebook([entry("tag", ["#тайна"])], [say("это#тайна")])).toHaveLength(1);
  });

  it("неактивные записи и пустые ключи игнорируются", () => {
    const off = { ...entry("off", ["дом"]), isActive: false };
    expect(activateLorebook([off, entry("empty", ["  ", ""])], [say("дом")])).toHaveLength(0);
  });
});

describe("лорбук: бюджет", () => {
  it("не отдаёт больше записей, чем лимит", () => {
    const many = Array.from({ length: LOREBOOK_MAX_ENTRIES + 5 }, (_, i) =>
      entry(`e${i}`, ["дом"], "коротко")
    );
    expect(activateLorebook(many, [say("дом")])).toHaveLength(LOREBOOK_MAX_ENTRIES);
  });

  it("укладывается в лимит символов и пропускает не влезающую запись", () => {
    const big = entry("big", ["дом"], "x".repeat(LOREBOOK_MAX_CHARS - 10));
    const tooBig = entry("too", ["дом"], "y".repeat(500));
    const small = entry("small", ["дом"], "мало");

    const ids = activateLorebook([big, tooBig, small], [say("дом")]).map((e) => e.id);
    expect(ids).toEqual(["big", "small"]);
  });

  it("обрезает единственную слишком длинную запись, а не теряет её", () => {
    const huge = entry("huge", ["дом"], "z".repeat(LOREBOOK_MAX_CHARS * 2));
    const [result] = activateLorebook([huge], [say("дом")]);

    expect(result.content.length).toBeLessThanOrEqual(LOREBOOK_MAX_CHARS);
    expect(result.content.endsWith("…")).toBe(true);
  });
});

describe("контекст: бюджет в токенах", () => {
  const turn = (chars: number) => ({ role: "user" as const, content: "я".repeat(chars) });

  it("не трогает историю, которая влезает", () => {
    const history = [turn(100), turn(100)];
    expect(trimTurnsToBudget(history, 10_000)).toBe(history);
  });

  it("отрезает самые старые реплики и сохраняет последние", () => {
    const history = [turn(1000), turn(1000), turn(1000), turn(1000)];
    const budget = estimateTokens("я".repeat(1000)) * 2 + 20;
    const trimmed = trimTurnsToBudget(history, budget);

    expect(trimmed).toHaveLength(2);
    expect(trimmed[1]).toBe(history[3]);
  });

  it("при любой нехватке оставляет минимум две последние реплики", () => {
    const history = [turn(5000), turn(5000), turn(5000)];
    expect(trimTurnsToBudget(history, 1)).toHaveLength(2);
  });

  it("локальная модель: учитывает numCtx, системный промпт и место под ответ", () => {
    const history = Array.from({ length: 20 }, () => turn(1000));
    const fitted = fitHistoryToContext(history, {
      system: "с".repeat(2500),
      tail: "",
      isLocal: true,
      numCtx: 4096,
      maxTokens: 1024,
    });

    expect(fitted.length).toBeLessThan(history.length);
    expect(fitted.length).toBeGreaterThanOrEqual(2);
  });

  it("облачная модель: обычная история не режется", () => {
    const history = Array.from({ length: 24 }, () => turn(2000));
    const fitted = fitHistoryToContext(history, {
      system: "с".repeat(6000),
      tail: "х".repeat(2000),
      isLocal: false,
    });

    expect(fitted).toBe(history);
  });
});

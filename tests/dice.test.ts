import "fake-indexeddb/auto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FateBadge } from "../src/components/chat/FateBadge";
import { sanitizeMessage } from "../src/db";
import { messagesToTurns } from "../src/services/apiClient";
import { parseFateTag, rollFate } from "../src/services/dice";

describe("кубик судьбы", () => {
  it.each([
    [0, 1, "fail"],
    [0.249999, 5, "fail"],
    [0.25, 6, "twist"],
    [0.499999, 10, "twist"],
    [0.5, 11, "success"],
    [0.749999, 15, "success"],
    [0.75, 16, "triumph"],
    [0.999999, 20, "triumph"],
  ])("преобразует %s в грань %s с исходом %s", (random, roll, outcome) => {
    vi.spyOn(Math, "random").mockReturnValue(random);

    expect(rollFate()).toMatchObject({ roll, outcome });
  });

  it("сохраняет бросок отдельно от текста и передаёт исход модели до раскрытия", () => {
    const message = sanitizeMessage({ sender: "user", content: "Пробую открыть дверь", fate: { roll: 7, revealed: false } });

    expect(message.swipes).toEqual(["Пробую открыть дверь"]);
    expect(message.fate).toEqual({ roll: 7, revealed: false });
    expect(messagesToTurns([message])[0].content).toContain("Проверка судьбы: С нюансом");
    expect(messagesToTurns([message], undefined, { hidePendingFate: true })[0].content)
      .toBe("Пробую открыть дверь [🎲 Бросок скрыт]");
    expect(sanitizeMessage({ ...message, fate: { roll: 21, revealed: true } }).fate).toBeUndefined();
  });

  it("показывает число только после раскрытия и поддерживает старые записи", () => {
    const hidden = renderToStaticMarkup(createElement(FateBadge, { fate: { roll: 7, revealed: false } }));
    const revealed = renderToStaticMarkup(createElement(FateBadge, { fate: { roll: 7, revealed: true } }));
    const legacy = parseFateTag("Тяну за ручку. [🎲 Проверка судьбы: Провал (Действие сорвалось)]");

    expect(hidden).toContain("Бросок скрыт");
    expect(hidden).not.toContain("С нюансом");
    expect(hidden).not.toContain("Выпало 7");
    expect(revealed).toContain("С нюансом");
    expect(revealed).toContain("Выпало 7");
    expect(legacy?.cleanText).toBe("Тяну за ручку.");
    expect(renderToStaticMarkup(createElement(FateBadge, { legacy }))).toContain("Неудача");
  });
});

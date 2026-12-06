import { describe, expect, it } from "vitest";
import type { Message } from "../src/types";
import { prepareStoryMessages, renderStoryHtml, renderStoryMarkdown } from "../src/utils/storyExport";

const firstDay = new Date(2026, 11, 3, 12).getTime();
const secondDay = new Date(2026, 11, 4, 12).getTime();

function message(text: string, overrides: Partial<Message> = {}): Message {
  return {
    id: "m",
    sessionId: "s",
    sender: "assistant",
    swipes: [text],
    currentSwipeIndex: 0,
    timestamp: firstDay,
    ...overrides,
  };
}

const authors = {
  player: "Лев",
  mainId: "aya",
  characterNames: new Map([["aya", "Ая"], ["bran", "Бран"]]),
};

describe("экспорт истории для чтения и анализа", () => {
  it("оставляет только публичный текст выбранных реплик и восстанавливает авторов", () => {
    const prepared = prepareStoryMessages([
      message("скрытый канал", { channel: "secret" }),
      message("служебное сообщение", { sender: "system" }),
      message("Ключ на столе. [[тайно: У меня есть копия.]]", { sender: "user" }),
      message("ignored", {
        characterId: "bran",
        swipes: ["старый свайп", "<thought>тайная мысль</thought>\n— Спасибо."],
        currentSwipeIndex: 1,
        innerThought: "закрытое поле",
      }),
      message("— До встречи.\n\n```meta\n{bad json}\n```", { characterName: "Рин" }),
      message("Выхожу. [[тайно: незакрытая тайна", { sender: "user" }),
    ], authors);

    expect(prepared.map(({ author, text }) => [author, text])).toEqual([
      ["Лев", "Ключ на столе."],
      ["Бран", "— Спасибо."],
      ["Рин", "— До встречи."],
      ["Лев", "Выхожу."],
    ]);
  });

  it("размечает сообщения вне роли, переписку и сохраняет нумерацию фрагмента", () => {
    const messages = prepareStoryMessages([
      message("[Вне роли: Что это за ключ?]", { sender: "user" }),
      message("*Оборачивается.*\n— Это запасной ключ.", { characterId: "bran", remoteKind: "sms" }),
    ], authors);
    const md = renderStoryMarkdown({ title: "Таверна [у реки]", messages }, 7);
    expect(md).toContain("# Таверна \\[у реки\\]");
    expect(md).toContain("### 7 · Лев · Вне роли\n\n> Что это за ключ?");
    expect(md).toContain("### 8 · Бран · SMS\n\n> *Оборачивается.*\n> — Это запасной ключ.");
  });

  it("делает оглавление по датам и экранирует пользовательский текст в HTML и Markdown", () => {
    const script = '<script src="https://example.test/x"></script>';
    const messages = prepareStoryMessages([
      message(`*Оглянулась.*\n${script}`),
      message("— Я вернулся.", { sender: "user", timestamp: secondDay }),
    ], authors);
    const story = { title: "<Старая башня>", messages };
    const html = renderStoryHtml(story);
    expect(html).toContain("<title>&lt;Старая башня&gt;</title>");
    expect(html).toContain('href="#day-2"');
    expect(html).toContain('id="day-2"');
    expect(html).toContain("<em>Оглянулась.</em>");
    expect(html).toContain('&lt;script src="https://example.test/x"&gt;');
    expect(html).not.toContain("<script");
    const md = renderStoryMarkdown(story);
    expect(md).toContain("> &lt;script");
    expect(md).not.toContain("<script");
  });
});

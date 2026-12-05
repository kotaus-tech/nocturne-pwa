import { describe, expect, it } from "vitest";
import {
  findAddressQuery,
  insertAddressMention,
  rebaseAddressMention,
} from "../src/components/chat/addressMention";

describe("адресация реплики через @", () => {
  it("находит начало запроса после пробела или переноса строки", () => {
    expect(findAddressQuery("Привет\n@", 8)).toEqual({ start: 7, end: 8, query: "" });
    expect(findAddressQuery("Эй, @Мэри Д", 11)?.query).toBe("Мэри Д");
    expect(findAddressQuery("mail@example.org", 10)).toBeNull();
    expect(findAddressQuery("@ Аргумент", 10)).toBeNull();
  });

  it("заменяет имя с обеих сторон курсора и сохраняет остальную реплику", () => {
    const text = "Привет, @Нейра как дела?";
    const query = findAddressQuery(text, 11)!;
    const result = insertAddressMention(text, query, "Даша Ветрова");

    expect(query.query).toBe("Не");
    expect(result.value).toBe("Привет, @Даша Ветрова как дела?");
    expect(result.value.slice(result.caret)).toBe("как дела?");
  });

  it("сохраняет пунктуацию рядом с подставленным именем", () => {
    expect(insertAddressMention("@Да, привет", findAddressQuery("@Да, привет", 3)!, "Даша").value)
      .toBe("@Даша, привет");
    expect(insertAddressMention("@", findAddressQuery("@", 1)!, "Даша").value)
      .toBe("@Даша ");
  });

  it("переносит диапазон тега при правке до него и сбрасывает при изменении имени", () => {
    const mention = { participantId: "d", start: 0, label: "@Даша" };
    const text = "@Даша привет";
    expect(rebaseAddressMention(mention, text, "Эй, @Даша привет")?.start).toBe(4);
    expect(rebaseAddressMention(mention, text, "@Даша как ты?")).toEqual(mention);
    expect(rebaseAddressMention(mention, text, "@Даш привет")).toBeNull();
    expect(rebaseAddressMention(mention, text, "@ДашаМ привет")).toBeNull();
    expect(rebaseAddressMention(mention, text, "привет")).toBeNull();
  });
});

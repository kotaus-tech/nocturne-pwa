import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "../src/db";
import { ensureSeedData } from "../src/seed";

afterEach(async () => {
  await db.characters.clear();
});

describe("демо-персонажи при первом запуске", () => {
  it("не дублируются при параллельных вызовах", async () => {
    // Так вызывает двойной эффект React в dev или две вкладки сразу.
    await Promise.all([ensureSeedData(), ensureSeedData(), ensureSeedData()]);

    const names = (await db.characters.toArray()).map((item) => item.name).sort();
    expect(names).toEqual(["Ваэлор", "Нейра"]);
  });

  it("не трогают базу, где уже есть персонажи", async () => {
    await ensureSeedData();
    await db.characters.clear();
    await db.characters.add({
      id: "own",
      name: "Свой",
      avatarUrl: "",
      tagline: "",
      systemPrompt: "",
      firstMessage: "",
      initialStats: {
        trust: 0, affection: 0, closeness: 0, tension: 0, conflict: 0, statusTitle: "",
      },
      lorebook: [],
      createdAt: 1,
    });

    await ensureSeedData();

    expect((await db.characters.toArray()).map((item) => item.name)).toEqual(["Свой"]);
  });
});

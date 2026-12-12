import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPersona,
  db,
  ensurePersonas,
  exportBackup,
  getPersonaState,
  importBackup,
  sanitizeCharacter,
  sanitizeMessage,
  sanitizeScenarioTemplate,
  sanitizeSession,
  sanitizeStatsDelta,
  setActivePersona,
  setSetting,
} from "../src/db";
import { DEFAULT_STATS } from "../src/types";
import type { Character, ChatSession, Message, ScenarioTemplate } from "../src/types";

/**
 * Сохранность данных: новые поля персон должны переживать санитайзеры и
 * резервную копию, иначе при импорте настройки «кем играете» потеряются.
 */

const character: Character = {
  id: "char-1",
  name: "Ая",
  defaultPersonaId: "persona-2",
  avatarUrl: "",
  tagline: "Тихая",
  systemPrompt: "",
  firstMessage: "Привет.",
  initialStats: { ...DEFAULT_STATS },
  lorebook: [],
  createdAt: 1,
};

const session: ChatSession = {
  id: "session-1",
  characterId: "char-1",
  personaId: "persona-2",
  title: "Ветка",
  directorNotes: "",
  currentStats: { ...DEFAULT_STATS },
  createdAt: 1,
  updatedAt: 1,
};

const message: Message = {
  id: "original-message",
  sessionId: session.id,
  sender: "user",
  swipes: ["Войти", "Осмотреться"],
  currentSwipeIndex: 1,
  timestamp: 2,
};

const scenario: ScenarioTemplate = {
  id: "archive",
  title: "Архив",
  tagline: "Ночная смена",
  genre: "Детектив",
  tags: ["тайна"],
  mode: "single",
  safeSummary: "Дежурный встречает посетителя.",
  opening: "\n— Добрый вечер.\r\n\r\n*Открывает книгу.*\n",
  cast: [{
    key: "warden",
    character: {
      name: "Ая",
      publicSummary: "Дежурная в архиве.",
      isScenarioScoped: false,
      avatarUrl: "",
      tagline: "",
      systemPrompt: "Храни тайну.",
      firstMessage: "Привет.",
      initialStats: { ...DEFAULT_STATS },
      lorebook: [],
    },
  }],
  relations: [{ fromKey: "warden", text: "Сомневается в посетителях", visibility: "private_to_from" }],
  bible: {
    version: 1,
    title: "Архив",
    world: {
      compass: "Ночной архив",
      visiblePremise: "Ночная смена",
      playerStartingState: "Игрок только приехал",
      weatherAndAtmosphere: "Снег",
      locationNames: ["Читальный зал"],
    },
    worldLorebook: [{ id: "lore", keys: ["архив"], content: "«Читальный зал»", isActive: false }],
    rules: {
      toneAndSpeech: ["Короткие фразы"],
      pacingAndReveal: ["Постепенное раскрытие"],
      safetyAndRealism: ["Наблюдаемые последствия"],
      romanceRules: ["Взаимность"],
      nonLinearityRules: ["Свободный выбор"],
      overrideDefaultPacing: false,
    },
    knowledgeFacts: [{
      id: "F1",
      category: "personal_secret",
      holderIds: ["warden"],
      hiddenFromIds: ["player"],
      truth: "Полный авторский секрет\n".repeat(200),
      observableClue: "Сломанный замок",
      revealCondition: "Открыть шкаф",
      triggerKeys: ["замок"],
    }],
    worldThreads: [{
      id: "T1",
      title: "Шум",
      kind: "external_threat",
      truth: "Причина шума",
      surfaceClues: [{ id: "C1", text: "Шорох", triggerKeys: ["ночь"] }],
      minTurn: 0,
    }],
    recommendedSettings: {
      liveScene: false, hideNarrativeMeta: false, mysteryMode: true,
      realisticPacing: false, strictPresenceFilter: true, suspenseMode: false,
    },
  },
  rawSource: { filename: "archive.md", sourceHash: "source-hash", text: "\r\n # Архив\r\n\r\n", importedAt: 0 },
  createdAt: 1,
  updatedAt: 2,
};

afterEach(async () => {
  await db.characters.clear();
  await db.sessions.clear();
  await db.messages.clear();
  await db.kv.clear();
  await db.scenarios.clear();
});

describe("Dexie v2", () => {
  it("добавляет таблицу scenarios поверх заполненной v1 без изменения записей", async () => {
    await db.delete();
    const legacy = new Dexie(db.name);
    legacy.version(1).stores({
      characters: "id, name, createdAt",
      sessions: "id, characterId, createdAt, updatedAt",
      messages: "id, sessionId, timestamp",
      kv: "key",
    });
    const kv = { key: "test-preference", value: { enabled: false } };
    try {
      await legacy.open();
      await legacy.table("characters").add(character);
      await legacy.table("sessions").add(session);
      await legacy.table("messages").add(message);
      await legacy.table("kv").add(kv);
    } finally {
      legacy.close();
      await db.open();
    }

    expect(db.verno).toBe(2);
    expect(await db.characters.toArray()).toStrictEqual([character]);
    expect(await db.sessions.toArray()).toStrictEqual([session]);
    expect(await db.messages.toArray()).toStrictEqual([message]);
    expect(await db.kv.toArray()).toStrictEqual([kv]);
    expect(await db.scenarios.toArray()).toEqual([]);
    await db.scenarios.add(scenario);
    expect(await db.scenarios.where("title").equals(scenario.title).first()).toEqual(scenario);
  });
});

describe("санитайзеры", () => {
  it("нормализуют идентификаторы и новые настройки без сжатия авторского текста", () => {
    const { bible } = scenario;
    const sanitized = sanitizeScenarioTemplate({
      ...scenario,
      bible: {
        ...bible,
        knowledgeFacts: [
          { ...bible.knowledgeFacts[0], holderIds: [" warden ", "warden", "", null, "player"] },
          { id: "broken", category: "unknown", truth: "invalid" },
        ],
      },
    });
    expect(sanitized?.bible.knowledgeFacts).toEqual([
      { ...bible.knowledgeFacts[0], holderIds: ["warden", "player"] },
    ]);
    expect(sanitized?.rawSource).toEqual(scenario.rawSource);
    expect(sanitized?.opening).toBe(scenario.opening);
    expect(sanitizeCharacter(character).isScenarioScoped).toBeUndefined();
    expect(sanitizeSession(session).strictPresenceFilter).toBeUndefined();
    expect(sanitizeScenarioTemplate({ ...scenario, bible: { ...bible, version: 2 } })).toBeUndefined();
  });

  it("сохраняют персону персонажа и ветки", () => {
    expect(sanitizeCharacter(character).defaultPersonaId).toBe("persona-2");
    expect(sanitizeSession(session).personaId).toBe("persona-2");
  });

  it("запоминают, сколько реплик уже ушло в память", () => {
    expect(
      sanitizeSession({ ...session, memoryExtractedCount: 14 }).memoryExtractedCount
    ).toBe(14);
    expect(
      sanitizeSession({ ...session, memoryExtractedCount: Number.NaN })
        .memoryExtractedCount
    ).toBe(0);
    expect(sanitizeSession({ ...session, memoryExtractedCount: -5 }).memoryExtractedCount).toBe(0);
  });

  it("не выдумывают персону, если её не было", () => {
    const { defaultPersonaId, ...withoutPersona } = character;
    void defaultPersonaId;

    expect(sanitizeCharacter(withoutPersona).defaultPersonaId).toBeUndefined();
    expect(sanitizeSession({ ...session, personaId: undefined }).personaId).toBeUndefined();
  });

  it("сохраняют дельту шкал сообщения и чистят мусор в ней", () => {
    const delta = sanitizeStatsDelta({
      trust: 3,
      conflict: -2.4,
      affection: 0,
      tension: Number.NaN,
      customStats: { Ревность: 5, Азарт: 0 },
    });

    // Дробные округляются, нули и NaN отбрасываются, прочее сохраняется.
    expect(delta).toEqual({ trust: 3, conflict: -2, customStats: { Ревность: 5 } });

    // Мусор вместо дельты — как если бы дельты не было.
    expect(sanitizeStatsDelta(undefined)).toBeUndefined();
    expect(sanitizeStatsDelta("плюс два")).toBeUndefined();
    expect(sanitizeStatsDelta({ trust: 0 })).toBeUndefined();

    // Дельта переживает санитайзер сообщения.
    const message = sanitizeMessage({
      id: "m-1",
      sessionId: "session-1",
      sender: "assistant",
      swipes: ["Реплика"],
      statsDelta: { trust: 4 },
    });

    expect(message.statsDelta).toEqual({ trust: 4 });
  });
});

describe("резервная копия", () => {
  it("восстанавливает старый backup v2 без списка сценариев", async () => {
    await db.scenarios.add(scenario);
    await importBackup({
      version: 2, appName: "NOCTURNE", exportedAt: 1, characters: [character],
      sessions: [session], messages: [message], kv: [{ key: "legacy", value: false }],
    });

    expect(await db.characters.get(character.id)).toMatchObject(character);
    expect(await db.sessions.get(session.id)).toMatchObject(session);
    expect(await db.messages.get(message.id)).toMatchObject(message);
    expect(await db.kv.get("legacy")).toEqual({ key: "legacy", value: false });
    expect(await db.scenarios.count()).toBe(0);
  });

  it("переносит сценарии, все новые поля снимка сессии и явные false", async () => {
    const namedScenario: ScenarioTemplate = {
      ...scenario,
      cast: scenario.cast.map((member) => ({
        ...member,
        character: { ...member.character, displayName: "Ая" },
      })),
    };
    const scopedCharacter: Character = {
      ...character, publicSummary: "Дежурная", scenarioId: scenario.id, isScenarioScoped: true,
      displayName: "Ая", scenarioMemberKey: scenario.cast[0].key,
    };
    const runtime: ChatSession = {
      ...session,
      scenarioId: scenario.id,
      hiddenFromChatList: true,
      scenarioBible: {
        ...scenario.bible,
        knowledgeFacts: [{ ...scenario.bible.knowledgeFacts[0], holderIds: [character.id] }],
      },
      factState: { F1: { knownByIds: ["player"], status: "partially_surfaced", updatedAt: 0 } },
      firedClueIds: ["C1"],
      lastWorldClueTurn: 0,
      strictPresenceFilter: false,
      relations: [{ id: "relation", from: character.id, text: "Не доверяет", visibility: "private_to_from" }],
      liveScene: false,
      offscreenLifeEnabled: false,
      realisticPacing: false,
      hideNarrativeMeta: false,
      mysteryMode: false,
    };
    await db.characters.add(scopedCharacter);
    await db.sessions.add(runtime);
    await db.scenarios.add(namedScenario);

    const bundle = await exportBackup();
    expect(bundle.version).toBe(2);
    expect(bundle.scenarios).toEqual([namedScenario]);
    await db.scenarios.clear();
    await db.sessions.clear();
    await db.characters.clear();
    await importBackup(JSON.parse(JSON.stringify(bundle)));

    const restored = await db.scenarios.get(scenario.id);
    expect(restored).toMatchObject(namedScenario);
    expect(restored?.cast[0].character).not.toHaveProperty("id");
    expect(restored?.cast[0].character).not.toHaveProperty("createdAt");
    expect(await db.sessions.get(session.id)).toMatchObject(runtime);
    expect(await db.characters.get(character.id)).toMatchObject(scopedCharacter);
  });

  it("откатывает замену всех таблиц, если сценарии не записались", async () => {
    await db.scenarios.add(scenario);
    await db.characters.add(character);
    await expect(importBackup({
      characters: [], sessions: [], messages: [], kv: [],
      scenarios: [scenario, scenario],
    })).rejects.toThrow();
    expect(await db.characters.get(character.id)).toEqual(character);
    expect(await db.scenarios.get(scenario.id)).toEqual(scenario);
  });

  it("переносит персон и привязки между базами", async () => {
    await setSetting("userProfile", {
      name: "Странник",
      avatarUrl: "",
      personaDescription: "Гость",
    });
    await ensurePersonas();

    const second = await createPersona({ name: "Второй", personaDescription: "Тест" });
    await setActivePersona(second.id);

    await db.characters.add(character);
    await db.sessions.add(session);

    const bundle = await exportBackup();
    expect(bundle.kv.some((record) => record.key === "personas")).toBe(true);
    expect(bundle.characters[0].defaultPersonaId).toBe("persona-2");
    expect(bundle.sessions[0].personaId).toBe("persona-2");

    // Имитируем переустановку: чистим базу и восстанавливаем из бэкапа
    await db.characters.clear();
    await db.sessions.clear();
    await db.kv.clear();

    await importBackup(JSON.parse(JSON.stringify(bundle)));

    const restored = await getPersonaState();
    expect(restored.personas).toHaveLength(2);
    expect(restored.activePersona?.name).toBe("Второй");
    expect((await db.characters.get("char-1"))?.defaultPersonaId).toBe("persona-2");
    expect((await db.sessions.get("session-1"))?.personaId).toBe("persona-2");
  });

  it("переносит дельту шкал сообщения через экспорт и импорт", async () => {
    await db.characters.add(character);
    await db.sessions.add(session);
    await db.messages.add({
      id: "m-delta",
      sessionId: "session-1",
      sender: "assistant",
      swipes: ["Реплика"],
      currentSwipeIndex: 0,
      statsDelta: { trust: 4, conflict: -1, customStats: { Ревность: 2 } },
      timestamp: 1,
    });

    const bundle = await exportBackup();
    expect(bundle.messages[0].statsDelta).toEqual({
      trust: 4,
      conflict: -1,
      customStats: { Ревность: 2 },
    });

    await db.characters.clear();
    await db.sessions.clear();
    await db.messages.clear();
    await db.kv.clear();

    await importBackup(JSON.parse(JSON.stringify(bundle)));

    expect((await db.messages.get("m-delta"))?.statsDelta).toEqual({
      trust: 4,
      conflict: -1,
      customStats: { Ревность: 2 },
    });
  });

  it("отклоняет повреждённый файл", async () => {
    await expect(importBackup({ characters: [] })).rejects.toThrow(/повреждён/i);
    await expect(importBackup(null)).rejects.toThrow(/Некорректный формат/i);
  });
});

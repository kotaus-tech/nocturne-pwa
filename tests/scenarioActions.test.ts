import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/db";
import { DEFAULT_STATS, type Character, type ScenarioTemplate } from "../src/types";
import {
  copyScenarioCharacter,
  deleteScenario,
  isCatalogCharacter,
  saveAndStartScenario,
  startScenario,
  updateScenarioAvatar,
} from "../src/utils/scenarioActions";

const character: Omit<Character, "id" | "createdAt"> = {
  name: "Рин", avatarUrl: "", tagline: "Смотрительница", systemPrompt: "Говори кратко.",
  firstMessage: "Добрый вечер.", initialStats: DEFAULT_STATS, lorebook: [],
};
const template = (): ScenarioTemplate => ({
  id: "template", title: "Архив", mode: "group", safeSummary: "Ночная смена.", opening: " *Зажглась лампа.*  \r\n— Уже пора.",
  cast: [{ key: "rin", character }, { key: "mira", character: { ...character, name: "Мира" } }],
  relations: [{ fromKey: "rin", toKey: "mira", text: "Опасается её любопытства.", visibility: "private_to_from" }],
  bible: {
    version: 1, title: "Архив",
    world: { compass: "Старый городской архив.", visiblePremise: "Ночная смена.", locationNames: [] },
    rules: { toneAndSpeech: [], pacingAndReveal: [], safetyAndRealism: [] },
    knowledgeFacts: [{ id: "F1", category: "personal_secret", holderIds: ["rin"], hiddenFromIds: ["mira", "player"], truth: "Сейф пуст." }],
    worldLorebook: [], worldThreads: [],
  },
  rawSource: { text: "ПОЛНЫЙ_ИСХОДНИК", sourceHash: "hash", importedAt: 1 },
  createdAt: 1, updatedAt: 1,
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all([db.scenarios.clear(), db.characters.clear(), db.sessions.clear(), db.messages.clear()]);
});

describe("прохождения сценария", () => {
  it("стартует независимые ветки без сети, читает свежие аватары и сохраняет старые после удаления шаблона", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const source = template();
    const first = await saveAndStartScenario(source, true);
    const avatar = "data:image/jpeg;base64,YXZhdGFy";
    await updateScenarioAvatar(source.id, "rin", avatar);
    await db.sessions.update(first.id, {
      factState: { F1: { knownByIds: first.characterIds ?? [], status: "revealed" } },
      firedClueIds: ["C1"], lastWorldClueTurn: 9,
    });
    const second = await startScenario(source.id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(first.id).not.toBe(second.id);
    expect(first.characterId).not.toBe(second.characterId);
    expect(first.characterIds?.[0]).not.toBe(second.characterIds?.[0]);
    expect(second.factState).toEqual({});
    expect(second.firedClueIds).toEqual([]);
    expect(second.lastWorldClueTurn).toBeUndefined();
    expect(second.scenarioBible?.knowledgeFacts[0].holderIds).toEqual([second.characterId]);
    expect(second.relations?.[0].from).toBe(second.characterId);
    expect(second).toMatchObject({ mysteryMode: true, strictPresenceFilter: true, hideNarrativeMeta: true, liveScene: false });
    expect(JSON.stringify(second)).not.toContain("ПОЛНЫЙ_ИСХОДНИК");
    expect(await db.characters.get(second.characterId)).toMatchObject({ avatarUrl: avatar, isScenarioScoped: true });
    expect(await db.characters.get(first.characterId)).toMatchObject({ avatarUrl: "", isScenarioScoped: true });
    await deleteScenario(source.id);
    expect(await db.scenarios.count()).toBe(0);
    expect(await db.sessions.count()).toBe(2);
    expect(await db.messages.where("sessionId").equals(first.id).first()).toMatchObject({ swipes: [source.opening] });
    expect((await db.sessions.get(first.id))?.factState?.F1.status).toBe("revealed");
  });

  it("показывает в каталоге старые карточки и скопированную карточку, скрывая все экземпляры из прохождения", async () => {
    const source = template();
    await db.characters.add({ ...character, id: "legacy", createdAt: 1 });
    await saveAndStartScenario(source, false);
    expect((await db.characters.filter(isCatalogCharacter).toArray()).map(({ id }) => id)).toEqual(["legacy"]);
    const copy = await copyScenarioCharacter(source.id, "mira");
    expect(copy).toMatchObject({ isScenarioScoped: false, name: "Мира" });
    expect(copy.scenarioId).toBeUndefined();
    expect((await db.characters.filter(isCatalogCharacter).toArray()).map(({ id }) => id).sort()).toEqual([copy.id, "legacy"].sort());
    await db.characters.update(copy.id, { name: "Копия Миры" });
    expect((await db.scenarios.get(source.id))?.cast[1].character.name).toBe("Мира");
  });

  it("откатывает шаблон и прохождение, если ссылка графа невалидна", async () => {
    const source = template();
    source.relations[0].toKey = "missing";
    await expect(saveAndStartScenario(source, false)).rejects.toThrow("вне состава");
    expect(await db.scenarios.count()).toBe(0);
    expect(await db.characters.count()).toBe(0);
    expect(await db.sessions.count()).toBe(0);
    expect(await db.messages.count()).toBe(0);
  });

  it("запускает одиночный сценарий с тем же точным опенингом и строгим присутствием по умолчанию", async () => {
    const source = template();
    source.mode = "single";
    source.cast = source.cast.slice(0, 1);
    source.relations = [];
    source.bible.knowledgeFacts[0].hiddenFromIds = ["player"];
    const session = await saveAndStartScenario(source, false);
    expect(session).toMatchObject({ isGroup: false, characterIds: [], strictPresenceFilter: true });
    expect(await db.messages.where("sessionId").equals(session.id).first()).toMatchObject({ swipes: [source.opening] });
  });
});

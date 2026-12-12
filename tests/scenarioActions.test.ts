import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db, getChatListSessions } from "../src/db";
import { buildPromptParts } from "../src/services/promptBuilder";
import { DEFAULT_STATS, type Character, type ScenarioTemplate } from "../src/types";
import {
  copyScenarioCharacter,
  deleteScenario,
  isCatalogCharacter,
  listScenarioPlaythroughs,
  saveAndStartScenario,
  showScenarioPlaythroughInChats,
  startScenario,
  updateScenarioAvatar,
  updateScenarioDisplayName,
} from "../src/utils/scenarioActions";
import { cloneSession } from "../src/utils/sessionActions";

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

describe("Отображаемое имя персонажа сценария", () => {
  it("обновляет старое и новое прохождение и сохраняет контекст модели побайтово", async () => {
    const source = template();
    const fullName = "Рина Александровна Северова";
    source.cast[0].character = { ...character, name: fullName };
    const original = await saveAndStartScenario(source, true);
    await db.characters.update(original.characterId, { scenarioMemberKey: undefined });
    const sameNameElsewhere = await saveAndStartScenario({ ...source, id: "another" }, true);
    const copy = await copyScenarioCharacter(source.id, "rin");

    const leader = (await db.characters.get(original.characterId))!;
    const second = (await db.characters.get(original.characterIds![0]))!;
    const opening = await db.messages.where("sessionId").equals(original.id).toArray();
    const player = { name: "Игрок", avatarUrl: "", personaDescription: "" };
    const originalPrompt = buildPromptParts(leader, original, player, opening, false, { others: [second] });

    await updateScenarioDisplayName(source.id, "rin", "  Рина  ");
    const renamedLeader = (await db.characters.get(original.characterId))!;
    expect(renamedLeader).toMatchObject({ name: fullName, displayName: "Рина", scenarioMemberKey: "rin" });
    expect((await db.scenarios.get(source.id))?.cast[0].character).toMatchObject({ name: fullName, displayName: "Рина" });
    expect(await db.characters.get(second.id)).toEqual(second);
    expect((await db.characters.get(sameNameElsewhere.characterId))?.displayName).toBeUndefined();
    expect(await db.characters.get(copy.id)).toStrictEqual(copy);
    expect(await db.sessions.get(original.id)).toStrictEqual(original);
    expect(await db.messages.where("sessionId").equals(original.id).toArray()).toEqual(opening);
    const renamedPrompt = buildPromptParts(renamedLeader, original, player, opening, false, { others: [second] });
    expect(renamedPrompt).toStrictEqual(originalPrompt);

    const next = await startScenario(source.id);
    expect(await db.characters.get(next.characterId)).toMatchObject({ name: fullName, displayName: "Рина", scenarioMemberKey: "rin" });
    expect(await db.messages.where("sessionId").equals(next.id).first()).toMatchObject({ characterName: fullName });
    expect(await copyScenarioCharacter(source.id, "rin")).toMatchObject({ name: fullName, displayName: undefined });

    await updateScenarioDisplayName(source.id, "rin", " ");
    expect((await db.scenarios.get(source.id))?.cast[0].character.displayName).toBeUndefined();
    expect((await db.characters.get(original.characterId))?.displayName).toBeUndefined();
    expect((await db.characters.get(next.characterId))?.displayName).toBeUndefined();
  });

  it("различает совпадающие имена по ключу, а в старом прохождении — по профилю", async () => {
    const source = template();
    source.cast[1].character = { ...character, systemPrompt: "Другой персонаж." };
    const original = await saveAndStartScenario(source, false);
    const secondId = original.characterIds![0];
    await db.characters.update(original.characterId, { scenarioMemberKey: undefined });
    await db.characters.update(secondId, { scenarioMemberKey: undefined });
    const next = await startScenario(source.id);

    await updateScenarioDisplayName(source.id, "mira", "Мира");

    expect((await db.characters.get(original.characterId))?.displayName).toBeUndefined();
    expect((await db.characters.get(next.characterId))?.displayName).toBeUndefined();
    expect(await db.characters.get(secondId)).toMatchObject({ displayName: "Мира", scenarioMemberKey: "mira" });
    expect(await db.characters.get(next.characterIds![0])).toMatchObject({ displayName: "Мира", scenarioMemberKey: "mira" });
  });
});

describe("Список прохождений сценария", () => {
  it("находит давние и скрытые ветки, копии и старую ветку по её лидеру", async () => {
    const source = template();
    const hidden = await saveAndStartScenario(source, true, { showInChatList: false });
    await db.sessions.update(hidden.id, { createdAt: 1, updatedAt: 1, title: "Начало истории" });
    const legacy = await startScenario(source.id);
    await db.sessions.update(legacy.id, { scenarioId: undefined, title: "Старая ветка", updatedAt: 2 });
    const current = await startScenario(source.id);
    await db.sessions.update(current.id, { updatedAt: 3 });
    const copy = await cloneSession(current);
    const other = await saveAndStartScenario({ ...source, id: "another" }, true);
    const ordinaryCharacter = await copyScenarioCharacter(source.id, "rin");
    const ordinary = { ...other, id: "ordinary", scenarioId: undefined, characterId: ordinaryCharacter.id };
    await db.sessions.add(ordinary);

    expect((await listScenarioPlaythroughs(source.id)).map(({ id }) => id))
      .toEqual([copy.id, current.id, legacy.id, hidden.id]);
    expect((await listScenarioPlaythroughs("another")).map(({ id }) => id)).toEqual([other.id]);
    const listedIds = (await getChatListSessions()).map(({ id }) => id);
    expect(listedIds).not.toContain(hidden.id);
    expect(listedIds).toEqual(expect.arrayContaining([legacy.id, current.id, copy.id, other.id, ordinary.id]));
  });

  it("добавляет существующее прохождение в «Чаты» с тем же ID, историей и памятью", async () => {
    const session = await saveAndStartScenario(template(), false, { showInChatList: false });
    await db.sessions.update(session.id, { summary: "Авторский синопсис" });
    const before = (await db.sessions.get(session.id))!;
    const messages = await db.messages.where("sessionId").equals(session.id).toArray();
    expect(await getChatListSessions()).toEqual([]);

    await showScenarioPlaythroughInChats(session.id);
    await showScenarioPlaythroughInChats(session.id);

    expect(await db.sessions.count()).toBe(1);
    expect(await db.sessions.get(session.id)).toEqual({ ...before, hiddenFromChatList: undefined });
    expect(await db.messages.where("sessionId").equals(session.id).toArray()).toStrictEqual(messages);
    expect((await getChatListSessions()).map(({ id }) => id)).toEqual([session.id]);
  });

  it("оставляет доступ к скрытой ветке при удалении или отсутствии шаблона", async () => {
    const session = await saveAndStartScenario(template(), true, { showInChatList: false });
    const opening = await db.messages.where("sessionId").equals(session.id).first();

    await deleteScenario(session.scenarioId!);

    expect((await db.sessions.get(session.id))?.hiddenFromChatList).toBeUndefined();
    expect(await db.messages.where("sessionId").equals(session.id).first()).toEqual(opening);
    // Такой снимок также может прийти из отдельного JSON-экспорта чата.
    await db.sessions.update(session.id, { hiddenFromChatList: true });
    expect((await getChatListSessions()).map(({ id }) => id)).toEqual([session.id]);
  });
});

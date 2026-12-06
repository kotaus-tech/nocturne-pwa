import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { db, exportBackup, importBackup } from "../src/db";
import { DEFAULT_STATS, type Character, type ChatSession, type Message } from "../src/types";
import { parseChatBundle, saveImportedSession } from "../src/utils/chatExport";
import { parseCharacterBundle, saveImportedCharacterBundle } from "../src/utils/characterExport";
import { cloneSession, rewindToMessage } from "../src/utils/sessionActions";
import { remapSessionGraph } from "../src/utils/sessionGraph";

const leader: Character = {
  id: "leader",
  name: "Мира",
  avatarUrl: "",
  tagline: "",
  systemPrompt: "",
  firstMessage: "Привет.",
  initialStats: DEFAULT_STATS,
  lorebook: [],
  createdAt: 1,
};
const other: Character = { ...leader, id: "other", name: "Кай" };
const messages: Message[] = [
  {
    id: "m1", sessionId: "branch", sender: "user", swipes: ["Войти."],
    currentSwipeIndex: 0, timestamp: 1,
    addressedTo: leader.id, targetCharacterId: leader.id, presentCharacterIds: [leader.id, other.id],
  },
  {
    id: "m2", sessionId: "branch", sender: "assistant", swipes: ["— Привет."],
    currentSwipeIndex: 0, timestamp: 2,
    characterId: leader.id, characterName: leader.name, presentCharacterIds: [leader.id, other.id],
  },
];
const session: ChatSession = {
  id: "branch",
  characterId: leader.id,
  characterIds: [other.id],
  isGroup: true,
  activeCharacterIds: [leader.id],
  absentReasons: { [other.id]: "Ушёл за книгой" },
  participantStats: { [leader.id]: DEFAULT_STATS, [other.id]: { ...DEFAULT_STATS, trust: 71 } },
  participantMemory: {
    [leader.id]: {
      characterId: leader.id, privateNotes: ["Следил за дверью."],
      intention: { text: "Ждать.", scope: "scene", createdAtMessageId: "m1" },
      lastExtractedMessageId: "m2", absentSinceMessageId: "m1", lastTickAtMessageId: "m2",
      ticksSinceLastSignificant: 2, significantSinceLastContact: 1,
    },
  },
  relations: [{ id: "r1", from: other.id, to: leader.id, text: "Доверяет.", visibility: "private_to_from" }],
  secretJournal: [
    { id: "s1", text: "Тайный ход", sourceMessageId: "m1", createdAt: 1 },
    { id: "s2", text: "Заметка без источника", createdAt: 1 },
  ],
  summary: "Сцена в архиве.\n\nЗапись для режиссёра.",
  chronicleEntries: [
    { id: "note1", text: "Сцена в архиве.", presentCharacterIds: [leader.id, other.id], fromMessageId: "m1", toMessageId: "m2", createdAt: 3 },
    { id: "note2", text: "Запись для режиссёра.", presentCharacterIds: [], createdAt: 4 },
  ],
  scenarioId: "template",
  scenarioBible: {
    version: 1,
    title: "Сцена",
    world: { compass: "", visiblePremise: "", locationNames: [] },
    worldLorebook: [],
    rules: { toneAndSpeech: [], pacingAndReveal: [], safetyAndRealism: [] },
    knowledgeFacts: [{
      id: "F1", category: "shared_secret", holderIds: [leader.id, "player"],
      hiddenFromIds: [other.id], truth: "Скрытый факт",
    }],
    worldThreads: [],
  },
  factState: { F1: { knownByIds: [leader.id, "player"], status: "partially_surfaced" } },
  firedClueIds: ["clue"],
  lastWorldClueTurn: 3,
  strictPresenceFilter: false,
  title: "Архив",
  directorNotes: "",
  currentStats: DEFAULT_STATS,
  createdAt: 1,
  updatedAt: 2,
};

function expectGraph(
  mappedSession: ChatSession,
  mappedMessages: Message[],
  newLeaderId: string,
  newOtherId = other.id
) {
  const [user, assistant] = mappedMessages;
  expect(mappedMessages).toHaveLength(2);
  expect(mappedSession.id).not.toBe(session.id);
  expect(user.id).not.toBe(messages[0].id);
  expect(assistant.id).not.toBe(messages[1].id);
  expect(mappedSession).toMatchObject({
    characterId: newLeaderId,
    characterIds: [newOtherId],
    activeCharacterIds: [newLeaderId],
    absentReasons: { [newOtherId]: "Ушёл за книгой" },
    participantStats: { [newLeaderId]: DEFAULT_STATS, [newOtherId]: { trust: 71 } },
    participantMemory: {
      [newLeaderId]: {
        characterId: newLeaderId,
        lastExtractedMessageId: assistant.id,
        absentSinceMessageId: user.id,
        lastTickAtMessageId: assistant.id,
        intention: { createdAtMessageId: user.id },
      },
    },
    relations: [{ from: newOtherId, to: newLeaderId, visibility: "private_to_from" }],
    secretJournal: [{ id: "s1", sourceMessageId: user.id }, { id: "s2" }],
    chronicleEntries: [
      { id: "note1", presentCharacterIds: [newLeaderId, newOtherId], fromMessageId: user.id, toMessageId: assistant.id },
      { id: "note2", presentCharacterIds: [] },
    ],
    scenarioId: "template",
    scenarioBible: {
      knowledgeFacts: [{ id: "F1", holderIds: [newLeaderId, "player"], hiddenFromIds: [newOtherId] }],
    },
    factState: { F1: { knownByIds: [newLeaderId, "player"] } },
    firedClueIds: ["clue"],
    lastWorldClueTurn: 3,
    strictPresenceFilter: false,
  });
  expect(mappedSession.secretJournal?.[1].sourceMessageId).toBeUndefined();
  if (newLeaderId !== leader.id) expect(mappedSession.participantMemory?.[leader.id]).toBeUndefined();
  expect(user).toMatchObject({
    sessionId: mappedSession.id, addressedTo: newLeaderId,
    targetCharacterId: newLeaderId, presentCharacterIds: [newLeaderId, newOtherId],
  });
  expect(assistant).toMatchObject({
    sessionId: mappedSession.id, characterId: newLeaderId,
    characterName: leader.name, presentCharacterIds: [newLeaderId, newOtherId],
  });
  expect(user.characterId).toBeUndefined();
}

async function loadGraph(sessionId: string) {
  const copied = await db.sessions.get(sessionId);
  expect(copied).toBeDefined();
  if (!copied) throw new Error("Сессия не создана");
  return {
    session: copied,
    messages: await db.messages.where("sessionId").equals(sessionId).sortBy("timestamp"),
  };
}

afterEach(async () => {
  await db.messages.clear();
  await db.sessions.clear();
  await db.characters.clear();
});

describe("перепривязка графа ветки", () => {
  it("переносит все ссылки по картам без мутации исходника и сохраняет ключ player", () => {
    const snapshot = structuredClone({ session, messages });
    const graph = remapSessionGraph(session, messages, {
      newSessionId: "copy",
      characterIdMap: new Map([[leader.id, "new-leader"], [other.id, "new-other"], ["player", "not-a-character"]]),
      messageIdMap: new Map([["m1", "m3"], ["m2", "m4"]]),
    });
    expectGraph(graph.session, graph.messages, "new-leader", "new-other");
    expect({ session, messages }).toEqual(snapshot);
  });

  it("переносит граф при импорте JSON-ветки с новым лидером", async () => {
    const file = new File([JSON.stringify({ version: 2, session, character: leader, participants: [other], messages })], "chat.json");
    const preview = await parseChatBundle(file);
    const result = await saveImportedSession({ preview, targetCharacterId: leader.id, createNewCharacter: true });

    const stored = await loadGraph(result.sessionId);
    const leaderId = stored.session.characterId;
    expect(leaderId).not.toBe(leader.id);
    expect(await db.characters.get(leaderId)).toMatchObject({ name: leader.name });
    expect(await db.characters.get(other.id)).toMatchObject(other);
    expectGraph(stored.session, stored.messages, leaderId);
  });

  it("переносит историю и указатели памяти в клоне, оставляя исходную ветку", async () => {
    await db.sessions.add(session);
    await db.messages.bulkAdd(messages);
    const cloned = await cloneSession(session);
    const stored = await loadGraph(cloned.id);

    expectGraph(stored.session, stored.messages, leader.id);
    expect(await loadGraph(session.id)).toEqual({ session, messages });
  });

  it("восстанавливает разметку хроники из бэкапа и убирает обрезанный спан при перемотке", async () => {
    await db.characters.bulkAdd([leader, other]);
    await db.sessions.add(session);
    await db.messages.bulkAdd(messages);
    await importBackup(JSON.parse(JSON.stringify(await exportBackup())));

    expect((await loadGraph(session.id)).session.chronicleEntries).toEqual(session.chronicleEntries);
    await rewindToMessage(session.id, "m2", false);
    const remaining = await loadGraph(session.id);
    expect(remaining.messages.map(({ id }) => id)).toEqual(["m1"]);
    expect(remaining.session.chronicleEntries).toEqual([session.chronicleEntries![1]]);
    expect(remaining.session.summary).toBe("Запись для режиссёра.");
  });

  it("переносит граф с новым владельцем и при импорте полного архива персонажа", async () => {
    const archive = {
      type: "character_full_archive", version: 2, character: leader,
      sessions: [session], messages,
    };
    const preview = await parseCharacterBundle(new File([JSON.stringify(archive)], "character.json"));
    const result = await saveImportedCharacterBundle({ preview });
    const [saved] = await db.sessions.where("characterId").equals(result.characterId).toArray();
    const stored = await loadGraph(saved.id);

    expect(result.characterId).not.toBe(leader.id);
    expect(result.sessionsCount).toBe(1);
    expectGraph(stored.session, stored.messages, result.characterId);
  });

  it("откатывает импорт карточек и ветки при конфликте ID сообщений", async () => {
    const duplicateMessages = [messages[0], messages[0]];
    const file = new File([JSON.stringify({ session, character: leader, participants: [other], messages: duplicateMessages })], "chat.json");
    const preview = await parseChatBundle(file);

    await expect(saveImportedSession({ preview, targetCharacterId: leader.id, createNewCharacter: true })).rejects.toThrow();
    expect(await db.characters.count()).toBe(0);
    expect(await db.sessions.count()).toBe(0);
    expect(await db.messages.count()).toBe(0);
  });
});

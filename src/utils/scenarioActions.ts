import { db } from "../db";
import { emptyParticipantMemory } from "../services/groupScene";
import { mysteryModePatch } from "../services/mysteryMode";
import { validateScenarioReferences } from "../services/storyImportV2";
import type { Character, ChatSession, Message, ScenarioTemplate } from "../types";
import { normalizeCharacterDisplayName } from "./characterName";
import { newId } from "./id";
import { remapSessionGraph } from "./sessionGraph";

export function isCatalogCharacter(character: Pick<Character, "isScenarioScoped">): boolean {
  return character.isScenarioScoped !== true;
}

function requireScenario(scenario: ScenarioTemplate | undefined): ScenarioTemplate {
  if (!scenario) throw new Error("Сценарий уже удалён или недоступен.");
  return scenario;
}

/** Вызывается внутри транзакции: все записи одного прохождения появляются вместе. */
async function writePlaythrough(template: ScenarioTemplate): Promise<ChatSession> {
  validateScenarioReferences(template);
  const scenario = structuredClone(template);
  const now = Date.now();
  const characterIdMap = new Map(scenario.cast.map(({ key }) => [key, newId()]));
  const characters: Character[] = scenario.cast.map(({ key, character }) => ({
    ...character,
    id: characterIdMap.get(key)!,
    createdAt: now,
    isScenarioScoped: true,
    scenarioId: scenario.id,
    scenarioMemberKey: key,
    isFavorite: false,
    isPinned: false,
  }));
  const [leader, ...others] = scenario.cast;
  const isGroup = others.length > 0;
  const keys = scenario.cast.map(({ key }) => key);
  const settings = scenario.bible.recommendedSettings;
  const mysteryMode = settings?.mysteryMode ?? false;
  const sessionId = newId();
  const sourceSession: ChatSession = {
    id: sessionId,
    scenarioId: scenario.id,
    scenarioBible: scenario.bible,
    characterId: leader.key,
    characterIds: others.map(({ key }) => key),
    isGroup,
    activeCharacterIds: isGroup ? keys : undefined,
    relations: scenario.relations.map(({ fromKey, toKey, ...relation }) => ({
      ...relation, id: newId(), from: fromKey, to: toKey, updatedAt: now,
    })),
    participantStats: Object.fromEntries(others.map(({ key, character }) => [key, character.initialStats])),
    participantMemory: isGroup ? Object.fromEntries(keys.map((key) => [key, emptyParticipantMemory(key)])) : undefined,
    title: scenario.title,
    directorNotes: "",
    currentStats: leader.character.initialStats,
    strictPresenceFilter: settings?.strictPresenceFilter ?? true,
    liveScene: settings?.liveScene ?? !mysteryMode,
    hideNarrativeMeta: settings?.hideNarrativeMeta ?? mysteryMode,
    suspenseMode: settings?.suspenseMode,
    realisticPacing: settings?.realisticPacing,
    ...mysteryModePatch(mysteryMode),
    factState: {},
    firedClueIds: [],
    createdAt: now,
    updatedAt: now,
  };
  const opening = scenario.opening.trim() ? scenario.opening : leader.character.firstMessage;
  const messages: Message[] = opening.trim() ? [{
    id: newId(), sessionId, sender: "assistant", swipes: [opening], currentSwipeIndex: 0,
    characterId: leader.key, characterName: leader.character.name,
    presentCharacterIds: isGroup ? keys : undefined,
    statsSnapshot: leader.character.initialStats, timestamp: now,
  }] : [];
  const graph = remapSessionGraph(sourceSession, messages, {
    newSessionId: sessionId,
    characterIdMap,
    messageIdMap: new Map(),
  });
  await db.characters.bulkAdd(characters);
  await db.sessions.add(graph.session);
  if (graph.messages.length) await db.messages.bulkAdd(graph.messages);
  return graph.session;
}

export function saveAndStartScenario(template: ScenarioTemplate, mysteryMode: boolean): Promise<ChatSession> {
  const scenario: ScenarioTemplate = {
    ...template,
    bible: {
      ...template.bible,
      recommendedSettings: {
        ...template.bible.recommendedSettings,
        mysteryMode,
        ...(mysteryMode ? { hideNarrativeMeta: true, liveScene: false, strictPresenceFilter: true } : {}),
      },
    },
  };
  return db.transaction("rw", [db.scenarios, db.characters, db.sessions, db.messages], async () => {
    await db.scenarios.add(scenario);
    return writePlaythrough(scenario);
  });
}

export function startScenario(scenarioId: string): Promise<ChatSession> {
  return db.transaction("rw", [db.scenarios, db.characters, db.sessions, db.messages], async () =>
    writePlaythrough(requireScenario(await db.scenarios.get(scenarioId)))
  );
}

export function updateScenarioAvatar(scenarioId: string, key: string, avatarUrl: string): Promise<void> {
  return db.transaction("rw", db.scenarios, async () => {
    const scenario = requireScenario(await db.scenarios.get(scenarioId));
    if (!scenario.cast.some((member) => member.key === key)) throw new Error("Участник сцены недоступен.");
    await db.scenarios.update(scenarioId, {
      cast: scenario.cast.map((member) => member.key === key
        ? { ...member, character: { ...member.character, avatarUrl } }
        : member),
      updatedAt: Date.now(),
    });
  });
}

export function copyScenarioCharacter(scenarioId: string, key: string): Promise<Character> {
  return db.transaction("rw", [db.scenarios, db.characters], async () => {
    const scenario = requireScenario(await db.scenarios.get(scenarioId));
    const member = scenario.cast.find((item) => item.key === key);
    if (!member) throw new Error("Участник сцены недоступен.");
    const character: Character = {
      ...member.character, id: newId(), createdAt: Date.now(),
      isScenarioScoped: false, scenarioId: undefined, isFavorite: false, isPinned: false,
      displayName: undefined, scenarioMemberKey: undefined,
    };
    await db.characters.add(character);
    return character;
  });
}

export function updateScenarioDisplayName(scenarioId: string, key: string, name: string): Promise<void> {
  const displayName = normalizeCharacterDisplayName(name);
  return db.transaction("rw", [db.scenarios, db.characters], async () => {
    const scenario = requireScenario(await db.scenarios.get(scenarioId));
    const member = scenario.cast.find((item) => item.key === key);
    if (!member) throw new Error("Участник сцены недоступен.");

    await db.scenarios.update(scenarioId, {
      cast: scenario.cast.map((item) => item.key === key
        ? { ...item, character: { ...item.character, displayName } }
        : item),
      updatedAt: Date.now(),
    });

    // У старых прохождений ключ участника ещё не сохранён.
    const sameName = scenario.cast.filter((item) => item.character.name === member.character.name);
    const uniqueProfile = sameName.filter((item) => item.character.systemPrompt === member.character.systemPrompt).length === 1;
    await db.characters.filter((character) => {
      if (!character.isScenarioScoped || character.scenarioId !== scenarioId) return false;
      if (character.scenarioMemberKey) return character.scenarioMemberKey === key;
      return character.name === member.character.name &&
        (sameName.length === 1 || (uniqueProfile && character.systemPrompt === member.character.systemPrompt));
    }).modify({ displayName, scenarioMemberKey: key });
  });
}

export async function deleteScenario(scenarioId: string): Promise<void> {
  await db.scenarios.delete(scenarioId);
}

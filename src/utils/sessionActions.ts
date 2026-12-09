import { db } from "../db";
import { newId } from "./id";
import { remapSessionGraph } from "./sessionGraph";
import type {
  Character,
  ChatSession,
  Message,
  RelationshipStats,
  SceneRelation,
} from "../types";
import { emptyParticipantMemory } from "../services/groupScene";
import { pruneOrphanEntries } from "../services/secretChannel";
import { mysteryModePatch } from "../services/mysteryMode";
import { chronicleThroughMessages, getManualSynopsis, getSynopsisText, hasUnsyncedSynopsis, joinChronicleEntries, makeSynopsisEntry } from "../services/sceneChronicle";

/** Сохраняет единый текст и его границу в истории одним обновлением ветки. */
async function writeSessionSynopsis(session: ChatSession, summary: string): Promise<ChatSession> {
  const history = await db.messages.where("sessionId").equals(session.id).sortBy("timestamp");
  const entry = makeSynopsisEntry(session, summary, history.filter((message) => !message.isLiveSceneEcho));
  const update = {
    summary: entry.text,
    manualSynopsis: { ...entry, manual: true as const },
    chronicleEntries: [],
  };
  await db.sessions.update(session.id, update);
  return { ...session, ...update };
}

export async function saveSessionSynopsis(sessionId: string, summary: string): Promise<void> {
  await db.transaction("rw", db.sessions, db.messages, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) throw new Error("Ветка недоступна.");
    await writeSessionSynopsis(session, summary);
  });
}

/** Подхватывает ручную правку из старой версии, писавшей только поле summary. */
export async function readSessionWithSynopsis(sessionId: string): Promise<ChatSession | undefined> {
  const session = await db.sessions.get(sessionId);
  if (!session) return undefined;
  const needsRepair = (row: ChatSession) => hasUnsyncedSynopsis(row) ||
    (!row.manualSynopsis && !!getManualSynopsis(row)) ||
    (row.summary ?? "") !== getSynopsisText(row);
  if (!needsRepair(session)) return session;
  return db.transaction("rw", db.sessions, db.messages, async () => {
    const latest = await db.sessions.get(sessionId);
    if (!latest || !needsRepair(latest)) return latest;
    if (hasUnsyncedSynopsis(latest)) return writeSessionSynopsis(latest, latest.summary ?? "");
    const manual = getManualSynopsis(latest);
    const update = {
      summary: getSynopsisText(latest),
      ...(manual ? { manualSynopsis: manual, chronicleEntries: latest.chronicleEntries?.filter((entry) => !entry.manual) ?? [] } : {}),
    };
    await db.sessions.update(sessionId, update);
    return { ...latest, ...update };
  });
}

export interface CreateSessionOptions {
  /** Сохранить персонажа вместе с веткой (используется импортом Text DNA). */
  persistCharacter?: Character;
  /** Состояние тайны задаётся до первого отображения чата. */
  mysteryMode?: boolean;
  /** Общий текст, который должен попасть в контекст одиночной сцены. */
  summary?: string;
  directorNotes?: string;
}

/** Создаёт новую ветку диалога для персонажа с его стартовым сообщением. */
export async function createSession(
  character: Character,
  title?: string,
  options?: CreateSessionOptions
): Promise<ChatSession> {
  const now = Date.now();
  const session: ChatSession = {
    id: newId(),
    characterId: character.id,
    title: title ?? `Ветка ${new Date(now).toLocaleDateString("ru-RU")}`,
    directorNotes: options?.directorNotes ?? "",
    summary: options?.summary ?? "",
    currentStats: { ...character.initialStats },
    novelMode: false,
    createdAt: now,
    updatedAt: now,
    ...(options?.mysteryMode ? mysteryModePatch(true) : {}),
  };

  // Стартовое сообщение и карточка пишутся одной транзакцией. Старые вызовы
  // без options получают ровно прежнее поведение, а импорт не оставляет
  // персонажа без ветки при ошибке IndexedDB.
  const greetings = [
    character.firstMessage,
    ...(character.alternateGreetings ?? []),
  ].filter((text, index, list) => text.trim().length > 0 && list.indexOf(text) === index);

  const firstMsg: Message = {
    id: newId(),
    sessionId: session.id,
    sender: "assistant",
    swipes: greetings.length > 0 ? greetings : [character.firstMessage],
    currentSwipeIndex: 0,
    statsSnapshot: session.currentStats,
    timestamp: now,
  };

  await db.transaction("rw", db.characters, db.sessions, db.messages, async () => {
    if (options?.persistCharacter) {
      await db.characters.put(options.persistCharacter);
    }
    await db.sessions.add(session);
    await db.messages.add(firstMsg);
  });

  return session;
}

/**
 * Создаёт групповую ветку: лидер сцены + остальные участники (2–4 героя).
 *
 * Если передан общий опенинг (например, из AI-генератора группы), он становится
 * первым сообщением от лица лидера; иначе ветка открывается стартовыми
 * репликами всех участников по порядку.
 */
export async function createGroupSession(
  leader: Character,
  others: Character[],
  options?: {
    title?: string;
    opening?: string;
    summary?: string;
    directorNotes?: string;
    relations?: SceneRelation[];
    /** Состояние тайны задаётся непосредственно до первого отображения чата. */
    mysteryMode?: boolean;
    /** Сохраняется в той же транзакции, что сессия и её первый ход. */
    persistCharacters?: Character[];
  }
): Promise<ChatSession> {
  const now = Date.now();

  const rest = others.filter(
    (item, index) =>
      item &&
      item.id !== leader.id &&
      others.findIndex((other) => other.id === item.id) === index
  );

  const participants = [leader, ...rest];
  const names = participants.map((item) => item.name).join(", ");

  const participantStats: Record<string, RelationshipStats> = {};
  for (const item of rest) {
    participantStats[item.id] = { ...item.initialStats };
  }

  const participantMemory = Object.fromEntries(
    participants.map((item) => [item.id, emptyParticipantMemory(item.id)])
  );
  const participantIds = new Set(participants.map((item) => item.id));
  const relations = (options?.relations ?? [])
    .filter((relation) => {
      if (!relation || typeof relation.text !== "string") return false;
      const text = relation.text.trim();
      return Boolean(
        participantIds.has(relation.from) &&
        (!relation.to || participantIds.has(relation.to)) &&
        text
      );
    })
    .map((relation) => ({
      ...relation,
      text: relation.text.trim().slice(0, 400),
    }));

  const session: ChatSession = {
    id: newId(),
    characterId: leader.id,
    isGroup: true,
    characterIds: rest.map((item) => item.id),
    participantStats,
    participantMemory,
    title: options?.title ?? `Групповая сцена: ${names}`,
    directorNotes: options?.directorNotes ?? "",
    summary: options?.summary ?? "",
    relations,
    currentStats: { ...leader.initialStats },
    novelMode: false,
    createdAt: now,
    updatedAt: now,
    ...(options?.mysteryMode ? mysteryModePatch(true) : {}),
  };
  const messages: Message[] = [];

  if (options?.opening?.trim()) {
    messages.push({
      id: newId(),
      sessionId: session.id,
      sender: "assistant",
      characterId: leader.id,
      characterName: leader.name,
      swipes: [options.opening.trim()],
      currentSwipeIndex: 0,
      statsSnapshot: session.currentStats,
      presentCharacterIds: [leader.id, ...rest.map((item) => item.id)],
      timestamp: now,
    });
  } else {
    participants.forEach((item, index) => {
      messages.push({
        id: newId(),
        sessionId: session.id,
        sender: "assistant",
        characterId: item.id,
        characterName: item.name,
        swipes: [item.firstMessage],
        currentSwipeIndex: 0,
        statsSnapshot: participantStats[item.id] ?? { ...item.initialStats },
        presentCharacterIds: participants.map((participant) => participant.id),
        timestamp: now + index,
      });
    });
  }

  await db.transaction("rw", db.characters, db.sessions, db.messages, async () => {
    if (options?.persistCharacters?.length) {
      await db.characters.bulkPut(options.persistCharacters);
    }
    await db.sessions.add(session);
    if (messages.length > 0) await db.messages.bulkAdd(messages);
  });

  return session;
}

/** Клонирует ветку "с текущего момента" — копирует все сообщения и статы в новую сессию */
export async function cloneSession(session: ChatSession, newTitle?: string): Promise<ChatSession> {
  return db.transaction("rw", db.sessions, db.messages, async () => {
    const now = Date.now();
    const messages = await db.messages.where("sessionId").equals(session.id).sortBy("timestamp");
    const graph = remapSessionGraph(session, messages, {
      newSessionId: newId(),
      characterIdMap: new Map(),
      messageIdMap: new Map(messages.map((message) => [message.id, newId()])),
    });
    const clone = {
      ...graph.session,
      title: newTitle ?? `${session.title} (копия)`,
      createdAt: now,
      updatedAt: now,
    };
    await db.sessions.add(clone);
    if (graph.messages.length) await db.messages.bulkAdd(graph.messages);
    return clone;
  });
}

export async function deleteSessionCascade(sessionId: string): Promise<void> {
  await db.transaction("rw", db.sessions, db.messages, async () => {
    await db.messages.where("sessionId").equals(sessionId).delete();
    await db.sessions.delete(sessionId);
  });
}

export async function renameSession(sessionId: string, title: string): Promise<void> {
  await db.sessions.update(sessionId, { title });
}

export async function deleteCharacterCascade(characterId: string): Promise<void> {
  const sessions = await db.sessions.where("characterId").equals(characterId).toArray();

  // Если персонаж был участником чужой групповой сцены — убираем его из состава,
  // чтобы в ветке не оставалось «призрака» без аватара и шкал.
  const allSessions = await db.sessions.toArray();
  const groupSessions = allSessions.filter(
    (s) => s.characterId !== characterId && (s.characterIds ?? []).includes(characterId)
  );

  await db.transaction("rw", db.characters, db.sessions, db.messages, async () => {
    for (const s of sessions) {
      await db.messages.where("sessionId").equals(s.id).delete();
    }
    await db.sessions.where("characterId").equals(characterId).delete();

    for (const s of groupSessions) {
      const nextStats = { ...(s.participantStats ?? {}) };
      delete nextStats[characterId];

      // Личная память удалённого персонажа тоже вычищается из всех веток.
      const nextMemory = { ...(s.participantMemory ?? {}) };
      delete nextMemory[characterId];
      const nextReasons = { ...(s.absentReasons ?? {}) };
      delete nextReasons[characterId];
      const nextRelations = (s.relations ?? []).filter(
        (relation) =>
          relation.from !== characterId && relation.to !== characterId
      );

      await db.sessions.update(s.id, {
        characterIds: (s.characterIds ?? []).filter((id) => id !== characterId),
        activeCharacterIds: s.activeCharacterIds?.filter((id) => id !== characterId),
        absentReasons: nextReasons,
        relations: nextRelations,
        participantStats: nextStats,
        participantMemory: nextMemory,
      });
    }

    await db.characters.delete(characterId);
  });
}

/** Перематывает ветку назад: удаляет все сообщения после указанного (включительно/невключительно) */
export async function rewindToMessage(sessionId: string, messageId: string, keepMessage: boolean): Promise<void> {
  await db.transaction("rw", db.sessions, db.messages, async () => {
    const messages = await db.messages.where("sessionId").equals(sessionId).sortBy("timestamp");
    const idx = messages.findIndex((message) => message.id === messageId);
    if (idx === -1) return;
    const cutIdx = keepMessage ? idx + 1 : idx;
    const toDelete = messages.slice(cutIdx).map(({ id }) => id);
    if (!toDelete.length) return;

    await db.messages.bulkDelete(toDelete);
    const session = await db.sessions.get(sessionId);
    if (!session) return;

    const remaining = messages.slice(0, cutIdx);
    const update: Partial<ChatSession> = {};
    if (session.secretJournal?.length) {
      update.secretJournal = pruneOrphanEntries(session.secretJournal, new Set(remaining.map(({ id }) => id)));
    }
    if (session.chronicleEntries?.length || session.manualSynopsis) {
      const keptManual = session.manualSynopsis && chronicleThroughMessages([session.manualSynopsis], remaining)[0];
      if (session.manualSynopsis && !keptManual) update.manualSynopsis = undefined;
      const entries = chronicleThroughMessages(session.chronicleEntries ?? [], remaining);
      if (entries.length !== (session.chronicleEntries?.length ?? 0) || keptManual !== session.manualSynopsis) {
        update.chronicleEntries = entries;
        update.summary = joinChronicleEntries(keptManual ? [keptManual, ...entries.filter((entry) => !entry.manual)] : entries);
      }
    } else if (session.strictPresenceFilter && session.summary?.trim()) {
      // После перемотки исходные границы старой строки неизвестны.
      update.chronicleEntries = [{
        id: newId(), text: session.summary, presentCharacterIds: [], createdAt: Date.now(),
      }];
    }
    if (Object.keys(update).length) await db.sessions.update(sessionId, update);
  });
}

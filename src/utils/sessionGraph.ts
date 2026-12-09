import type { ChatSession, ChronicleEntry, Message } from "../types";

interface SessionGraphIds {
  newSessionId: string;
  characterIdMap: ReadonlyMap<string, string>;
  messageIdMap: ReadonlyMap<string, string>;
}

function remapCharacterRecord<T>(
  record: Record<string, T> | undefined,
  idFor: (id: string) => string,
  remapValue: (value: T) => T = (value) => value
): Record<string, T> | undefined {
  if (!record) return undefined;
  const mapped = new Map<string, T>();
  for (const [id, value] of Object.entries(record)) {
    const newId = idFor(id);
    // При привязке к участнику его ключ может совпасть с новым ключом лидера.
    // В таком случае состояние явно перепривязанного персонажа приоритетно.
    if (newId !== id || !mapped.has(newId)) mapped.set(newId, remapValue(value));
  }
  return Object.fromEntries(mapped);
}

/** Переносит граф ветки. ID вне карт и ссылки на тот же сценарий сохраняются. */
export function remapSessionGraph(
  session: ChatSession,
  messages: readonly Message[],
  { newSessionId, characterIdMap, messageIdMap }: SessionGraphIds
): { session: ChatSession; messages: Message[] } {
  const characterId = (id: string) => characterIdMap.get(id) ?? id;
  const messageId = (id: string) => messageIdMap.get(id) ?? id;
  const characterIds = (ids?: string[]) => ids && [...new Set(ids.map(characterId))];
  const knowledgeIds = (ids: string[]) => [
    ...new Set(ids.map((id) => id === "player" ? id : characterId(id))),
  ];
  const leaderId = characterId(session.characterId);
  const bible = session.scenarioBible;
  const remapChronicleEntry = (entry: ChronicleEntry): ChronicleEntry => ({
    ...entry,
    presentCharacterIds: characterIds(entry.presentCharacterIds),
    fromMessageId: entry.fromMessageId && messageId(entry.fromMessageId),
    toMessageId: entry.toMessageId && messageId(entry.toMessageId),
  });

  return {
    session: {
      ...session,
      id: newSessionId,
      characterId: leaderId,
      characterIds: characterIds(session.characterIds)?.filter((id) => id !== leaderId),
      activeCharacterIds: characterIds(session.activeCharacterIds),
      absentReasons: remapCharacterRecord(session.absentReasons, characterId),
      participantStats: remapCharacterRecord(session.participantStats, characterId),
      participantMemory: remapCharacterRecord(session.participantMemory, characterId, (memory) => ({
        ...memory,
        characterId: characterId(memory.characterId),
        lastExtractedMessageId: memory.lastExtractedMessageId && messageId(memory.lastExtractedMessageId),
        absentSinceMessageId: memory.absentSinceMessageId && messageId(memory.absentSinceMessageId),
        lastTickAtMessageId: memory.lastTickAtMessageId && messageId(memory.lastTickAtMessageId),
        intention: memory.intention && {
          ...memory.intention,
          createdAtMessageId: memory.intention.createdAtMessageId && messageId(memory.intention.createdAtMessageId),
        },
      })),
      relations: session.relations?.map((relation) => ({
        ...relation,
        from: characterId(relation.from),
        to: relation.to && characterId(relation.to),
      })),
      secretJournal: session.secretJournal?.map((entry) => ({
        ...entry,
        sourceMessageId: entry.sourceMessageId && messageId(entry.sourceMessageId),
      })),
      ...(session.manualSynopsis ? { manualSynopsis: remapChronicleEntry(session.manualSynopsis) } : {}),
      chronicleEntries: session.chronicleEntries?.map(remapChronicleEntry),
      scenarioBible: bible && {
        ...bible,
        knowledgeFacts: bible.knowledgeFacts.map((fact) => ({
          ...fact,
          holderIds: knowledgeIds(fact.holderIds),
          hiddenFromIds: knowledgeIds(fact.hiddenFromIds),
        })),
      },
      factState: session.factState && Object.fromEntries(
        Object.entries(session.factState).map(([id, state]) => [
          id,
          { ...state, knownByIds: knowledgeIds(state.knownByIds) },
        ])
      ),
    },
    messages: messages.map((message) => ({
      ...message,
      id: messageId(message.id),
      sessionId: newSessionId,
      characterId: message.characterId && characterId(message.characterId),
      addressedTo: message.addressedTo && characterId(message.addressedTo),
      targetCharacterId: message.targetCharacterId && characterId(message.targetCharacterId),
      presentCharacterIds: characterIds(message.presentCharacterIds),
    })),
  };
}

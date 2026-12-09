import type { ChatSession, ChronicleEntry, Message } from "../types";
import { newId } from "../utils/id";

const MAX_PROJECTED_ENTRIES = 20;
const MAX_PROJECTED_CHARS = 2500;

export function joinChronicleEntries(entries: readonly ChronicleEntry[]): string {
  return entries.map((entry) => entry.text.trim()).filter(Boolean).join("\n\n");
}

type Synopsis = Pick<ChatSession, "summary" | "manualSynopsis" | "chronicleEntries">;

export function getManualSynopsis(session: Synopsis): ChronicleEntry | undefined {
  return session.manualSynopsis ?? session.chronicleEntries?.find((entry) => entry.manual);
}

export function getSynopsisEntries(session: Synopsis): readonly ChronicleEntry[] {
  const manual = getManualSynopsis(session);
  const entries = session.chronicleEntries ?? [];
  return manual ? [manual, ...entries.filter((entry) => !entry.manual && entry.id !== manual.id)] : entries;
}

export function getSynopsisText(session: Synopsis): string {
  if (getManualSynopsis(session)) return joinChronicleEntries(getSynopsisEntries(session));
  return session.summary?.trim() ? session.summary : joinChronicleEntries(session.chronicleEntries ?? []);
}

export function sameSynopsis(a: Synopsis, b: Synopsis): boolean {
  return a.summary === b.summary && getManualSynopsis(a)?.id === getManualSynopsis(b)?.id &&
    JSON.stringify(a.chronicleEntries) === JSON.stringify(b.chronicleEntries);
}

export function hasUnsyncedSynopsis(session: Synopsis): boolean {
  const entries = session.chronicleEntries;
  const summary = session.summary?.trim();
  return !getManualSynopsis(session) && !!summary && !!entries?.length && summary !== joinChronicleEntries(entries);
}

export function firstUncoveredMessage(history: readonly Message[], coveredIds: Iterable<string | undefined>): number {
  const covered = new Set(coveredIds);
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (covered.has(history[index].id)) return index + 1;
  }
  return 0;
}

function sawSynopsisHistory(speakerId: string, history: readonly Message[]): boolean {
  return !history.some((message) =>
    message.sender !== "system" && !message.isLiveSceneEcho &&
    (message.presentCharacterIds?.includes(speakerId) === false ||
      ((message.remoteKind || message.isRemoteReply) &&
        (message.characterId ?? message.targetCharacterId ?? message.addressedTo) !== speakerId))
  );
}

/** У единого текста нет границ отдельных спанов: разрешаем его только общим свидетелям. */
export function makeSynopsisEntry(
  session: Pick<ChatSession, "characterId" | "characterIds" | "manualSynopsis" | "chronicleEntries" | "activeCharacterIds">,
  text: string,
  history: readonly Message[]
): ChronicleEntry {
  const cast = new Set([session.characterId, ...(session.characterIds ?? [])]);
  const entries = getSynopsisEntries(session);
  return {
    id: newId(),
    text: text.trim(),
    presentCharacterIds: [...cast].filter((id) =>
      session.activeCharacterIds?.includes(id) !== false && sawSynopsisHistory(id, history) &&
      entries.every((entry) => !entry.text.trim() || entry.presentCharacterIds?.includes(id) !== false)
    ),
    fromMessageId: history[0]?.id,
    toMessageId: history.at(-1)?.id,
    createdAt: Date.now(),
  };
}

/** Результат экстракции принадлежит той версии синопсиса, с которой начался запрос. */
export function appendExtractedSynopsis(
  latest: ChatSession,
  snapshot: Synopsis,
  text: string,
  messages: readonly Message[]
): Synopsis | undefined {
  const clean = text.trim();
  if (!clean || !sameSynopsis(latest, snapshot)) return undefined;
  if (!getManualSynopsis(latest) && !latest.chronicleEntries?.length) {
    return { summary: [latest.summary, clean].filter(Boolean).join("\n") };
  }
  const entry = makeSynopsisEntry({ ...latest, manualSynopsis: undefined, chronicleEntries: undefined }, clean, messages);
  const chronicleEntries = [...(latest.chronicleEntries ?? []), entry];
  return { summary: getSynopsisText({ ...latest, chronicleEntries }), chronicleEntries };
}

export function chronicleThroughMessages(entries: readonly ChronicleEntry[], messages: readonly Message[]): ChronicleEntry[] {
  const ids = new Set(messages.map((message) => message.id));
  return entries.filter((entry) =>
    (!entry.fromMessageId || ids.has(entry.fromMessageId)) &&
    (!entry.toMessageId || ids.has(entry.toMessageId))
  );
}

/** Для хроники без разметки нужна полная история до фильтрации присутствия. */
export function projectSceneChronicle(
  session: Synopsis & Pick<ChatSession, "activeCharacterIds" | "strictPresenceFilter">,
  speakerId: string,
  fullHistory?: readonly Message[],
  historyBeforeRegenerate?: readonly Message[]
): string {
  if (session.strictPresenceFilter !== true) return getSynopsisText(session).trim();

  const synopsisEntries = getSynopsisEntries(session);
  if (synopsisEntries.length) {
    const sourceHistory = historyBeforeRegenerate ?? fullHistory;
    const entries = sourceHistory
      ? chronicleThroughMessages(synopsisEntries, sourceHistory)
      : synopsisEntries;
    const recent: string[] = [];
    const manual = entries.find((entry) => entry.manual && entry.presentCharacterIds?.includes(speakerId) !== false);
    const manualText = manual?.text.trim() ?? "";
    const base = manualText.length > MAX_PROJECTED_CHARS
      ? `${manualText.slice(0, MAX_PROJECTED_CHARS - 1).trimEnd()}…`
      : manualText;
    let remaining = MAX_PROJECTED_CHARS - base.length - (base ? 2 : 0);
    const recentLimit = MAX_PROJECTED_ENTRIES - (base ? 1 : 0);
    for (let index = entries.length - 1; index >= 0 && recent.length < recentLimit; index -= 1) {
      if (entries[index].manual) continue;
      const { presentCharacterIds, text } = entries[index];
      if (presentCharacterIds && !presentCharacterIds.includes(speakerId)) continue;
      const limit = remaining - (recent.length ? 2 : 0);
      if (limit < 1) break;
      const clean = text.trim();
      if (!clean) continue;
      if (clean.length > limit) {
        if (recent.length === 0) recent.push(`${clean.slice(0, limit - 1).trimEnd()}…`);
        break;
      }
      recent.push(clean);
      remaining = limit - clean.length;
    }
    return [base, ...recent.reverse()].filter(Boolean).join("\n\n");
  }

  if (!fullHistory || historyBeforeRegenerate || session.activeCharacterIds?.includes(speakerId) === false) return "";
  return sawSynopsisHistory(speakerId, fullHistory) ? getSynopsisText(session).trim() : "";
}

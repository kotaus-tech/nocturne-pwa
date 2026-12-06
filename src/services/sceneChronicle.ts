import type { ChatSession, ChronicleEntry, Message } from "../types";

const MAX_PROJECTED_ENTRIES = 20;
const MAX_PROJECTED_CHARS = 2500;

export function joinChronicleEntries(entries: readonly ChronicleEntry[]): string {
  return entries.map((entry) => entry.text.trim()).filter(Boolean).join("\n\n");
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
  session: Pick<ChatSession, "summary" | "chronicleEntries" | "activeCharacterIds" | "strictPresenceFilter">,
  speakerId: string,
  fullHistory?: readonly Message[],
  historyBeforeRegenerate?: readonly Message[]
): string {
  if (session.strictPresenceFilter !== true) return session.summary?.trim() ?? "";

  if (session.chronicleEntries?.length) {
    const sourceHistory = historyBeforeRegenerate ?? fullHistory;
    const entries = sourceHistory
      ? chronicleThroughMessages(session.chronicleEntries, sourceHistory)
      : session.chronicleEntries;
    const recent: string[] = [];
    let remaining = MAX_PROJECTED_CHARS;
    for (let index = entries.length - 1; index >= 0 && recent.length < MAX_PROJECTED_ENTRIES; index -= 1) {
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
    return recent.reverse().join("\n\n");
  }

  if (!fullHistory || historyBeforeRegenerate || session.activeCharacterIds?.includes(speakerId) === false) return "";
  const missed = fullHistory.some((message) =>
    message.sender !== "system" && !message.isLiveSceneEcho &&
    (message.presentCharacterIds?.includes(speakerId) === false ||
      ((message.remoteKind || message.isRemoteReply) &&
        (message.characterId ?? message.targetCharacterId ?? message.addressedTo) !== speakerId))
  );
  return missed ? "" : session.summary?.trim() ?? "";
}

import type {
  Character,
  ChatSession,
  KnowledgeFact,
  KnowledgeFactRuntimeState,
  Message,
  ScenarioBible,
  SceneRelation,
} from "../types";
import { activateLorebook, matchesLoreKeys, recentLoreText } from "./lorebookEngine";

export const MIN_WORLD_CLUE_COOLDOWN = 8;
const AMBIENT_CLUE_COOLDOWN = 12;

export function safeBriefCharacter(character: Character): string {
  const source = character.publicSummary?.trim() ||
    character.tagline?.trim() ||
    character.description?.trim() ||
    "без дополнительных деталей";
  return source.length > 160 ? `${source.slice(0, 159).trimEnd()}…` : source;
}

export function filterRelationsForSpeaker(relations: SceneRelation[], speakerId: string): SceneRelation[] {
  return relations.filter((relation) => relation?.visibility !== "private_to_from" || relation.from === speakerId);
}

export function speakerKnowsFact(
  fact: KnowledgeFact,
  factState: ChatSession["factState"],
  speakerId: string
): boolean {
  return fact.holderIds.includes(speakerId) || factState?.[fact.id]?.knownByIds?.includes(speakerId) === true;
}

export function unknownFactsForSpeaker(
  session: Pick<ChatSession, "scenarioBible" | "factState">,
  speakerId: string
): { id: string; truth: string }[] {
  return (session.scenarioBible?.knowledgeFacts ?? [])
    .filter((fact) => !speakerKnowsFact(fact, session.factState, speakerId))
    .map(({ id, truth }) => ({ id, truth }));
}

export function projectKnowledgeForSpeaker(
  bible: ScenarioBible,
  factState: Record<string, KnowledgeFactRuntimeState> | undefined,
  speakerId: string,
  recentMessages: Message[]
): { knownFacts: { truth: string; revealCondition?: string }[]; observableClues: string[] } {
  const haystack = recentLoreText(recentMessages);
  const knownFacts: { truth: string; revealCondition?: string }[] = [];
  const observableClues: string[] = [];

  for (const fact of bible.knowledgeFacts) {
    if (fact.triggerKeys?.length && !matchesLoreKeys(haystack, fact.triggerKeys)) continue;

    if (speakerKnowsFact(fact, factState, speakerId)) {
      const revealCondition = fact.holderIds.includes(speakerId) ? fact.revealCondition : undefined;
      knownFacts.push(revealCondition ? { truth: fact.truth, revealCondition } : { truth: fact.truth });
    } else if (!fact.hiddenFromIds.includes(speakerId) && fact.observableClue?.trim()) {
      observableClues.push(fact.observableClue);
    }
  }

  return { knownFacts, observableClues };
}

export function activateWorldLore(bible: ScenarioBible, recentMessages: Message[]) {
  return activateLorebook(bible.worldLorebook, recentMessages, 3, { entries: 5, chars: 2000 });
}

export interface ProjectedWorldClue {
  clueId: string;
  text: string;
}

export function pickDeterministicWorldClue(
  bible: ScenarioBible,
  session: Pick<ChatSession, "lastWorldClueTurn" | "firedClueIds">,
  recentMessages: Message[],
  currentTurnIndex: number
): ProjectedWorldClue | undefined {
  if (!Number.isInteger(currentTurnIndex) || currentTurnIndex < 0) return undefined;
  const elapsed = currentTurnIndex - (session.lastWorldClueTurn ?? -99);
  if (elapsed < MIN_WORLD_CLUE_COOLDOWN) return undefined;

  const haystack = recentLoreText(recentMessages);
  const fired = new Set(session.firedClueIds);
  let ambient: ProjectedWorldClue | undefined;

  for (const thread of bible.worldThreads) {
    if ((thread.minTurn ?? 0) > currentTurnIndex) continue;

    for (const clue of thread.surfaceClues) {
      if (fired.has(clue.id) || !clue.text.trim()) continue;
      if (clue.triggerKeys?.length && matchesLoreKeys(haystack, clue.triggerKeys)) {
        return { clueId: clue.id, text: clue.text };
      }
      if (!ambient && elapsed >= AMBIENT_CLUE_COOLDOWN && (thread.kind === "ambient" || !clue.triggerKeys?.length)) {
        ambient = { clueId: clue.id, text: clue.text };
      }
    }
  }

  return ambient;
}

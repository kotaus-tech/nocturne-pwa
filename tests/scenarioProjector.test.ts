import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScenarioLayers } from "../src/components/chat/DirectorPanel";
import { buildPromptParts } from "../src/services/promptBuilder";
import {
  activateWorldLore,
  pickDeterministicWorldClue,
  projectKnowledgeForSpeaker,
  safeBriefCharacter,
} from "../src/services/scenarioProjector";
import { reduceScenePatches } from "../src/services/sessionPatch";
import { DEFAULT_STATS, type Character, type ChatSession, type Message, type ScenarioBible } from "../src/types";

const SECRET = "ЛИЧНАЯ_ТАЙНА_Б";
const RELATION = "ПРИВАТНОЕ_ПОДОЗРЕНИЕ_Б";
const CONDITION = "УСЛОВИЕ_РАСКРЫТИЯ_Б";
const WORLD_TRUTH = "СКРЫТАЯ_ПРИЧИНА_СБОЯ";
const CLUE = "В руках Б дрожит ключ.";

function makeCharacter(id: string, name: string): Character {
  return {
    id, name, avatarUrl: "", tagline: "Краткая подпись", description: "Описание",
    personality: "", systemPrompt: "", firstMessage: "", initialStats: { ...DEFAULT_STATS },
    lorebook: [], createdAt: 1,
  };
}

const a = makeCharacter("a", "Алиса");
const b = { ...makeCharacter("b", "Борис"), publicSummary: "Дежурный", personality: SECRET };
const player = { name: "Игрок", avatarUrl: "", personaDescription: "" };

const bible: ScenarioBible = {
  version: 1,
  title: "Ночной архив",
  world: {
    compass: "Береговой город", visiblePremise: "Ночная смена",
    weatherAndAtmosphere: "Сырой ветер", locationNames: ["Архив"],
  },
  rules: { toneAndSpeech: ["Короткие фразы"], pacingAndReveal: [], safetyAndRealism: [] },
  knowledgeFacts: [{
    id: "F1", category: "personal_secret", holderIds: [b.id], hiddenFromIds: [],
    truth: SECRET, observableClue: CLUE, revealCondition: CONDITION, triggerKeys: ["ключ"],
  }],
  worldLorebook: [
    { id: "L1", keys: ["архив", "смотрител"], content: "В архиве один выход.", isActive: true },
    { id: "L2", keys: ["архив"], content: "Неактивная запись", isActive: false },
  ],
  worldThreads: [
    {
      id: "T1", title: "Погода", kind: "ambient", truth: WORLD_TRUTH, minTurn: 2,
      surfaceClues: [{ id: "C1", text: "На подоконник падают крупные капли." }],
    },
    {
      id: "T2", title: "Перебой", kind: "external_threat", truth: WORLD_TRUTH, minTurn: 4,
      surfaceClues: [
        { id: "C2", text: "Свет за дверью мигнул.", triggerKeys: ["архив"] },
        { id: "C3", text: "Лампа ненадолго погасла.", triggerKeys: ["архив"] },
        { id: "C4", text: "У двери скрипнула петля." },
      ],
    },
  ],
};

const session: ChatSession = {
  id: "s", characterId: a.id, characterIds: [b.id], isGroup: true, title: bible.title,
  currentStats: { ...DEFAULT_STATS }, directorNotes: "", scenarioBible: bible,
  realisticPacing: true, naturalSpeech: true, createdAt: 1, updatedAt: 1,
  relations: [
    { id: "r1", from: b.id, to: a.id, text: RELATION, visibility: "private_to_from", updatedAt: 1 },
    { id: "r2", from: b.id, to: a.id, text: "Вместе на смене", updatedAt: 1 },
    { id: "r3", from: a.id, to: b.id, text: "Старые знакомые", visibility: "mutual", updatedAt: 1 },
  ],
};

const message = (content: string): Message => ({
  id: content, sessionId: session.id, sender: "user", swipes: [content], currentSwipeIndex: 0, timestamp: 1,
});

describe("проекция сценария в запрос говорящего", () => {
  it("исключает чужую тайну, условие, закрытую связь и причину мировой линии из обоих слоёв", () => {
    const recent = [message("Где ключ от архива?")];
    const result = buildPromptParts(a, session, player, recent, false, { others: [b], relations: session.relations }, false, 4);
    for (const layer of [result.system, result.turnContext]) {
      expect(layer).not.toContain(SECRET);
      expect(layer).not.toContain(RELATION);
      expect(layer).not.toContain(CONDITION);
      expect(layer).not.toContain(WORLD_TRUTH);
    }
    expect(result.system).toContain("Береговой город\nНочная смена\nСырой ветер");
    expect(result.system).toContain("Короткие фразы");
    expect(result.system).not.toMatch(/SLOW BURN|NATURAL SPOKEN DIALOGUE/);
    expect(result.system).not.toContain(CLUE);
    expect(result.turnContext).toContain(CLUE);
    expect(result.turnContext).toContain("Борис: Дежурный");
    expect(result.turnContext).toContain("Вместе на смене");
    expect(result.turnContext).toContain("Старые знакомые");
    expect(result.turnContext).toContain("В архиве один выход.");
    expect(result.turnContext).toContain("НАБЛЮДАЕМАЯ ДЕТАЛЬ СРЕДЫ");
    expect(result.firedClue).toEqual({ clueId: "C2", text: "Свет за дверью мигнул." });

    const owner = buildPromptParts(b, session, player, recent, false, { others: [a], relations: session.relations });
    expect(owner.turnContext).toContain(SECRET);
    expect(owner.turnContext).toContain(CONDITION);
    expect(owner.turnContext).toContain(RELATION);
    expect(owner.system).toBe(result.system);
  });

  it("лениво показывает владельцу правду и условие, а узнавшему её персонажу только правду", () => {
    const recent = [message("ключ")];
    const hiddenBible = {
      ...bible,
      knowledgeFacts: [{ ...bible.knowledgeFacts[0], hiddenFromIds: [a.id] }],
    };
    expect(projectKnowledgeForSpeaker(hiddenBible, undefined, a.id, recent))
      .toEqual({ knownFacts: [], observableClues: [] });
    expect(projectKnowledgeForSpeaker(bible, undefined, b.id, [...recent, message("1"), message("2"), message("3")]))
      .toEqual({ knownFacts: [], observableClues: [] });

    const learned = { ...session, scenarioBible: hiddenBible, factState: {
      F1: { knownByIds: [a.id], status: "partially_surfaced" as const },
    } };
    const result = buildPromptParts(a, learned, player, recent, false, { others: [b] });
    expect(result.turnContext).toContain(SECRET);
    expect(result.turnContext).not.toContain(CONDITION);
    expect(result.turnContext).not.toContain(CLUE);
  });

  it("собирает видимый сценарный мир и знания и в одиночном чате", () => {
    const solo = { ...session, characterId: b.id, isGroup: false, characterIds: [] };
    const result = buildPromptParts(b, solo, player, [message("ключ")]);
    expect(result.system).toContain("Ночная смена");
    expect(result.turnContext).toContain(CONDITION);
    expect(result.system).not.toContain("ГРУППОВАЯ СЦЕНА");
  });

  it("берёт только публичное описание ростера и ограничивает его длину", () => {
    expect(safeBriefCharacter(b)).toBe("Дежурный");
    expect(safeBriefCharacter({ ...b, publicSummary: " ", tagline: " " })).toBe("Описание");
    expect(safeBriefCharacter({ ...b, publicSummary: "я".repeat(200) })).toHaveLength(160);
  });

  it("держит мировой лорбук пустым без ключа и ограничивает его собственный бюджет", () => {
    const idle = buildPromptParts(a, session, player, [message("Привет")], false, { others: [b] });
    expect(idle.sectionChars.lorebook).toBe(0);
    expect(idle.turnContext).not.toContain("МИРОВОЙ ЛОРБУК");
    expect(activateWorldLore(bible, [message("Вижу смотрителя.")]).map(({ id }) => id)).toEqual(["L1"]);
    expect(activateWorldLore(bible, [message("подархив")])).toEqual([]);
    const largeBible = { ...bible, worldLorebook: Array.from({ length: 10 }, (_, index) => ({
      id: String(index), content: "x".repeat(390), isActive: true, keys: ["архив"],
    })) };
    expect(activateWorldLore(largeBible, [message("архив")])).toHaveLength(5);
    largeBible.worldLorebook[0].content = "x".repeat(3000);
    const [large, ...rest] = activateWorldLore(largeBible, [message("архив")]);
    expect(large.content).toHaveLength(2000);
    expect(rest).toEqual([]);
  });

  it("выбирает одну мировую деталь с приоритетом ключей и проверяет оба кулдауна", () => {
    const recent = [message("архив")];
    expect(pickDeterministicWorldClue(bible, {}, recent, 1)).toBeUndefined();
    expect(pickDeterministicWorldClue(bible, {}, recent, 2)?.clueId).toBe("C1");
    expect(pickDeterministicWorldClue(bible, { lastWorldClueTurn: 4 }, recent, 11)).toBeUndefined();
    expect(pickDeterministicWorldClue(bible, { lastWorldClueTurn: 4, firedClueIds: ["C2"] }, recent, 12)?.clueId).toBe("C3");
    expect(pickDeterministicWorldClue(bible, { lastWorldClueTurn: 4 }, [], 15)).toBeUndefined();
    expect(pickDeterministicWorldClue(bible, { lastWorldClueTurn: 4 }, [], 16)?.clueId).toBe("C1");
    expect(pickDeterministicWorldClue(bible, { firedClueIds: ["C1", "C2", "C3"] }, [], 99)?.clueId).toBe("C4");
    expect(pickDeterministicWorldClue(bible, { firedClueIds: ["C1", "C2", "C3", "C4"] }, recent, 99)).toBeUndefined();
  });

  it("сохраняет только реально доступные и ещё не использованные детали", () => {
    const fired = (clueId: string, turnIndex: number) => ({
      sourceKind: "user_turn" as const, sourceSnapshotAt: 1, firedCluePatch: { clueId, turnIndex },
    });
    const { update } = reduceScenePatches(
      session,
      [fired("C2", 3), fired("C2", 4), fired("C2", 12), fired("C3", 11), fired("несуществующий", 12), fired("C3", 12)],
      { participants: [a, b] }
    );
    expect(update.firedClueIds).toEqual(["C2", "C3"]);
    expect(update.lastWorldClueTurn).toBe(12);
    expect(session.firedClueIds).toBeUndefined();
  });

  it("показывает в режиме тайны только агрегированные сведения о слоях", () => {
    const render = (mysteryMode: boolean) => renderToStaticMarkup(createElement(ScenarioLayers, {
      session: { ...session, mysteryMode, firedClueIds: ["C2"] }, participants: [a, b], disabled: false,
    }));
    const hidden = render(true);
    expect(hidden).toContain("1 скрытых / 0 раскрытых");
    expect(hidden).not.toMatch(/ЛИЧНАЯ_ТАЙНА|УСЛОВИЕ_РАСКРЫТИЯ|Борис|Перебой|role="switch"/);
    const visible = render(false);
    expect(visible).toContain(SECRET);
    expect(visible).toContain("1 / 3 проявлений");
    expect(visible).not.toContain(WORLD_TRUTH);
  });
});

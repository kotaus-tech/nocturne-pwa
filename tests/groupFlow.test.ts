import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ScenePresenceBar } from "../src/components/chat/ScenePresenceBar";
import { buildPromptParts, composeTurnTail } from "../src/services/promptBuilder";
import { messagesToTurns, type ChatTurn } from "../src/services/apiClient";
import {
  ABSENT_HISTORY_MARKER,
  buildAssistantLabeler,
  buildCharacterIndex,
  pendingSpeakers,
  projectSceneHistory,
  resolveParticipants,
  resolveSpeakerName,
  statsForCharacter,
} from "../src/services/groupScene";
import { stripUnauthorizedOtherSpeakerTail } from "../src/services/liveSceneReactions";
import { groupMessagesByPresence, parseSegmentedChronicle, requestSegmentedChronicle } from "../src/services/participantMemory";
import { projectSceneChronicle } from "../src/services/sceneChronicle";
import { reduceScenePatches } from "../src/services/sessionPatch";
import { DEFAULT_API_CONFIG, DEFAULT_STATS } from "../src/types";
import type {
  Character,
  ChatSession,
  Message,
  RelationshipStats,
  UserProfile,
} from "../src/types";

/** Полный промпт хода для проверок содержимого: префикс + динамический хвост. */
const buildSystemPrompt = (...args: Parameters<typeof buildPromptParts>): string => {
  const parts = buildPromptParts(...args);
  return `${parts.system}\n\n${parts.turnContext}`;
};

/**
 * Сквозной контракт группового хода: собираем ровно то, что уходит в модель,
 * для каждого участника по очереди — без React и без сети. Проверяем, что
 * второй участник видит помеченную реплику первого, что свои реплики не
 * подписаны, а шкалы не путаются между персонажами.
 */

const player: UserProfile = {
  name: "Странник",
  avatarUrl: "",
  personaDescription: "гость",
};

const makeCharacter = (id: string, name: string): Character => ({
  id,
  name,
  avatarUrl: "",
  tagline: `${name} на сцене`,
  personality: `${name} держится уверенно.`,
  systemPrompt: "",
  firstMessage: "…",
  initialStats: { ...DEFAULT_STATS },
  lorebook: [],
  createdAt: 1,
});

const aya = makeCharacter("c-1", "Ая");
const mira = makeCharacter("c-2", "Мира");
const yan = makeCharacter("c-3", "Ян");

const session: ChatSession = {
  id: "s-1",
  characterId: aya.id,
  characterIds: [mira.id, yan.id],
  title: "Ветка",
  directorNotes: "",
  currentStats: { ...DEFAULT_STATS, trust: 50 },
  participantStats: { "c-2": { ...DEFAULT_STATS, trust: 20 } },
  createdAt: 1,
  updatedAt: 1,
};

const userMessage: Message = {
  id: "m-1",
  sessionId: "s-1",
  sender: "user",
  swipes: ["— Вы обе чего молчите?"],
  currentSwipeIndex: 0,
  timestamp: 1,
};

describe("первый собственный ход после возвращения", () => {
  const away: Message = {
    ...userMessage, id: "away", sender: "assistant", characterId: mira.id,
    presentCharacterIds: [mira.id], swipes: ["СКРЫТОЕ_СОБЫТИЕ"],
  };
  const back: Message = {
    ...userMessage, id: "back", presentCharacterIds: [aya.id, mira.id],
    targetCharacterId: aya.id,
  };
  const answer: Message = {
    ...away, id: "answer", characterId: aya.id, presentCharacterIds: [aya.id, mira.id],
    swipes: ["Я здесь."],
  };
  const hint = "Ты уже в сцене. С момента твоего ухода";
  const prompt = (history: Message[], before?: Message[], strict = true) => buildPromptParts(
    aya, { ...session, strictPresenceFilter: strict }, player, [], false,
    { others: [mira], chronicleHistory: history, historyBeforeRegenerate: before }
  );

  it.each([true, false])("помнит пропуск за пределами окна, пока говорят другие (strict=%s)", (strict) => {
    const history = [
      away,
      { ...back, id: "to-other", targetCharacterId: mira.id },
      { ...away, id: "other", presentCharacterIds: [aya.id, mira.id], swipes: ["Свежая реплика"] },
      { ...answer, id: "echo", isLiveSceneEcho: true },
      back,
    ];
    const parts = prompt(history, undefined, strict);
    expect(parts.turnContext).toContain(hint);
    expect(parts.turnContext).not.toContain("СКРЫТОЕ_СОБЫТИЕ");
    expect(parts.system).toBe(prompt([]).system);
    expect(prompt([...history, answer]).turnContext).not.toContain(hint);
  });

  it("при перегенерации учитывает только события до переписываемого ответа", () => {
    const history = [away, back, answer, away];
    expect(prompt(history, [away, back]).turnContext).toContain(hint);
    expect(prompt(history, [away, back, answer]).turnContext).not.toContain(hint);
    expect(prompt(history).turnContext).toContain(hint);
  });

  it("прямой вызов сразу после возврата не требует нового сообщения игрока", () => {
    expect(prompt([away]).turnContext).toContain(hint);
  });

  it("без пропущенного хода сцены подсказка не появляется", () => {
    const history: Message[] = [
      answer,
      { ...away, sender: "system" },
      { ...away, channel: "secret" },
      { ...away, sender: "user", swipes: ["[[тайно: записка]]"] },
      { ...away, remoteKind: "message" },
      { ...away, characterId: aya.id, isRemoteReply: true },
      { ...away, sender: "user", addressedTo: aya.id },
      { ...away, sender: "user", swipes: ["[OOC: поправь стиль]"] },
      { ...away, presentCharacterIds: undefined },
      back,
    ];
    expect(prompt(history).turnContext).not.toContain(hint);
  });
});

describe("строгое присутствие и авторство группового хода", () => {
  it.each([false, true])("передаёт реакцию с именем перед ответом игрока (strict=%s)", (strict) => {
    const presentCharacterIds = [aya.id, mira.id];
    const main: Message = {
      ...userMessage, id: "main", sender: "assistant", characterId: aya.id,
      characterName: aya.name, swipes: ["Всё готово."], presentCharacterIds, timestamp: 2,
    };
    const echo: Message = {
      ...main, id: "echo", characterId: mira.id, characterName: mira.name,
      swipes: ["Ключ под ковриком."], isLiveSceneEcho: true, timestamp: 3,
    };
    const reply = {
      ...userMessage, id: "reply", swipes: ["Мира, откуда ты знаешь про ключ?"],
      presentCharacterIds, timestamp: 4,
    };
    const messages = [main, echo, reply];
    const label = buildAssistantLabeler(() => aya.name);
    for (const speaker of [aya, mira]) {
      const scene = projectSceneHistory(messages, speaker.id, strict);
      expect(messagesToTurns(scene.history, label)).toEqual([
        { role: "assistant", content: "Ая: Всё готово." },
        { role: "assistant", content: "Мира: Ключ под ковриком." },
        { role: "user", content: reply.swipes[0] },
      ]);
      expect(scene.visibleMessages).toContain(echo);
    }

    if (strict) {
      const absent = projectSceneHistory([main, echo], yan.id, true);
      expect(absent.visibleMessages).toEqual([]);
      expect(messagesToTurns(absent.history, label)).toEqual([
        { role: "user", content: ABSENT_HISTORY_MARKER },
      ]);
    }
  });

  it("между уходом после #4 и возвратом на #9 отправляет один разделитель вместо сообщений #5–#8", () => {
    const messages = Array.from({ length: 9 }, (_, index): Message => {
      const number = index + 1;
      const hidden = number >= 5 && number <= 8;
      const sender = number % 2 === 0 ? "assistant" : "user";
      return {
        ...userMessage,
        id: `m-${number}`,
        sender,
        characterId: sender === "assistant" ? mira.id : undefined,
        swipes: [hidden ? `НЕСЛЫШНО_${number} про архив` : `Реплика #${number}`],
        timestamp: number,
        presentCharacterIds: hidden ? [mira.id] : [aya.id, mira.id],
        ...(number === 5 ? { fate: { roll: 12, revealed: false } } : {}),
      };
    });
    const strictSession = {
      ...session, strictPresenceFilter: true, summary: "НЕСЛЫШНО_6 в общей хронике",
    };
    const projection = projectSceneHistory(messages, aya.id, strictSession.strictPresenceFilter);
    const parts = buildPromptParts(
      { ...aya, lorebook: [{ id: "archive", isActive: true, keys: ["архив"], content: "НЕСЛЫШНЫЙ_ЛОР" }] },
      strictSession, player, projection.visibleMessages, false, { others: [mira], chronicleHistory: messages }
    );
    const turns = messagesToTurns(projection.history, buildAssistantLabeler(() => mira.name));
    turns.push({ role: "user", content: composeTurnTail(parts.turnContext) });

    expect(turns.at(-1)?.content).toContain("С момента твоего ухода");
    expect(turns.filter((turn) => turn.content === ABSENT_HISTORY_MARKER))
      .toEqual([{ role: "user", content: ABSENT_HISTORY_MARKER }]);
    expect(turns.map((turn) => turn.content).join("\n")).not.toMatch(/НЕСЛЫШНО_|НЕСЛЫШНЫЙ_ЛОР|🎲/);
    expect(turns).toContainEqual({ role: "user", content: "Реплика #9" });
    expect(turns).toContainEqual({ role: "assistant", content: "Мира: Реплика #4" });
    expect(projectSceneHistory(messages, mira.id, true).visibleMessages).toHaveLength(9);
    expect(projectSceneHistory(messages, aya.id, false).history).toBe(messages);
    expect(messages).toHaveLength(9);
  });

  it("выключенная «Живая сцена» запрещает чужие реакции в системных правилах обеих моделей", () => {
    for (const isLocal of [false, true]) {
      const result = buildPromptParts(aya, { ...session, liveScene: false }, player, [], isLocal, { others: [mira] });
      expect(result.system).toContain("Пиши ТОЛЬКО за текущего персонажа");
      expect(result.system).toContain("на кухню или на улицу вне слышимости");
      expect(result.system).not.toContain("ЖИВАЯ СЦЕНА:");
    }
  });

  it.each(["Даша: *усмехнулась* — Ну-ну", "— **Даша:** Ну-ну", "— **ДАША**: Ну-ну"])(
    "отсекает явно подписанный хвост %s",
    (tail) => {
      const main = "*Оглянулась.* — Даша, ты слышала?";
      expect(stripUnauthorizedOtherSpeakerTail(`${main}\n\n${tail}\n`, ["Даша"])).toBe(main);
      expect(stripUnauthorizedOtherSpeakerTail(`${main}\n${tail}\n— Моя следующая фраза.`, ["Даша"]))
        .toBe(`${main}\n${tail}\n— Моя следующая фраза.`);
      expect(stripUnauthorizedOtherSpeakerTail(`${main}\nНезнакомка: Ну-ну`, ["Даша"]))
        .toBe(`${main}\nНезнакомка: Ну-ну`);
    }
  );

  it("показывает статус всех участников и не даёт убрать последнего", () => {
    const html = renderToStaticMarkup(createElement(ScenePresenceBar, {
      cast: [aya, mira], present: [aya], onToggle: () => {},
    }));
    expect(html).toMatch(/aria-pressed="true"[^>]+aria-label="Ая в сцене" disabled/);
    expect(html).toMatch(/aria-pressed="false"[^>]+aria-label="Мира в сцене"/);
    expect(html).toContain("В сцене");
    expect(html).toContain("Отошёл");
  });

  it("применяет быстрые переключения к свежему составу и сохраняет минимум одного в сцене", () => {
    const leave = (id: string) => ({
      sourceKind: "user_turn" as const, sourceSnapshotAt: 1,
      presencePatch: { participant: { id, isPresent: false } },
    });
    const { update } = reduceScenePatches(session, [leave(mira.id), leave(aya.id), leave(yan.id)], {
      participants: [aya, mira, yan], lastMessageId: "m-9",
    });
    expect(update.activeCharacterIds).toEqual([yan.id]);
    expect(update.participantMemory?.[mira.id].absentSinceMessageId).toBe("m-9");
    expect(update.participantMemory?.[aya.id].absentSinceMessageId).toBe("m-9");
  });
});

describe("хроника с привязкой к присутствию", () => {
  const scene = [
    { ...userMessage, id: "opening", swipes: ["ВСТРЕЧА_В_АРХИВЕ"], presentCharacterIds: [mira.id, aya.id] },
    { ...userMessage, id: "arrival", swipes: ["Гости садятся за стол."] },
    { ...userMessage, id: "private", swipes: ["СЕКРЕТ_БЕЗ_АИ"], presentCharacterIds: [mira.id] },
    { ...userMessage, id: "return", swipes: ["АЯ_ВЕРНУЛАСЬ"], presentCharacterIds: [aya.id, mira.id, aya.id] },
  ];
  const spans = groupMessagesByPresence(scene, [aya.id, mira.id]);
  const response = JSON.stringify({ entries: [
    { spanIndex: 3, text: "АЯ_ВЕРНУЛАСЬ", presentCharacterIds: [mira.id], toMessageId: "fake" },
    { spanIndex: 1, text: "ВСТРЕЧА_В_АРХИВЕ" },
    { spanIndex: 2, text: "СЕКРЕТ_БЕЗ_АИ", presentCharacterIds: [aya.id, mira.id] },
  ] });

  it("выдаёт записи 1 и 3 вернувшемуся персонажу и сохраняет system побайтно", () => {
    expect(spans.map(({ spanIndex, presentCharacterIds, fromMessageId, toMessageId }) =>
      [spanIndex, presentCharacterIds, fromMessageId, toMessageId])).toEqual([
      [1, [aya.id, mira.id], "opening", "arrival"],
      [2, [mira.id], "private", "private"],
      [3, [aya.id, mira.id], "return", "return"],
    ]);
    const entries = parseSegmentedChronicle(response, spans);
    if (!entries) throw new Error("Не разобралась хроника");
    const { update } = reduceScenePatches(session, [{
      sourceKind: "memory_extraction", sourceSnapshotAt: 1,
      chronicleEntriesPatch: { mode: "append", entries },
    }], { participants: [aya, mira] });
    expect(update.summary).toBe("ВСТРЕЧА_В_АРХИВЕ\n\nСЕКРЕТ_БЕЗ_АИ\n\nАЯ_ВЕРНУЛАСЬ");
    const strictSession = { ...session, ...update, strictPresenceFilter: true };
    const a = buildPromptParts(aya, strictSession, player, scene.slice(-1), false, { others: [mira], chronicleHistory: scene });
    const b = buildPromptParts(mira, strictSession, player, scene.slice(-1), false, { others: [aya], chronicleHistory: scene });
    expect(a.system).toBe(b.system);
    expect(a.system).not.toMatch(/СЕКРЕТ_БЕЗ_АИ|ВСТРЕЧА_В_АРХИВЕ|АЯ_ВЕРНУЛАСЬ/);
    expect(a.turnContext).toContain("ВСТРЕЧА_В_АРХИВЕ");
    expect(a.turnContext).toContain("АЯ_ВЕРНУЛАСЬ");
    expect(a.turnContext).not.toContain("СЕКРЕТ_БЕЗ_АИ");
    expect(b.turnContext).toContain("СЕКРЕТ_БЕЗ_АИ");

    const regenerated = buildPromptParts(aya, strictSession, player, scene.slice(0, 3), false, {
      others: [mira], chronicleHistory: scene, historyBeforeRegenerate: scene.slice(0, 3),
    });
    expect(regenerated.turnContext).toContain("ВСТРЕЧА_В_АРХИВЕ");
    expect(regenerated.turnContext).not.toMatch(/СЕКРЕТ_БЕЗ_АИ|АЯ_ВЕРНУЛАСЬ/);
  });

  it("не даёт модели перенести содержание чужого спана в запись с общей видимостью", () => {
    const entries = parseSegmentedChronicle(JSON.stringify({
      entries: [{ spanIndex: 1, text: "ВСТРЕЧА_В_АРХИВЕ, а позже они узнали СЕКРЕТ_БЕЗ_АИ" }],
    }), spans);
    expect(entries).toEqual([expect.objectContaining({
      text: expect.stringContaining("ВСТРЕЧА_В_АРХИВЕ"),
      presentCharacterIds: [aya.id, mira.id],
      fromMessageId: "opening",
      toMessageId: "arrival",
    })]);
    expect(entries?.[0].text).not.toContain("СЕКРЕТ_БЕЗ_АИ");
  });

  it("разрешает старую хронику только при полном присутствии и оставляет обычный режим совместимым", () => {
    const legacy = { ...session, summary: "СТАРАЯ_ХРОНИКА", strictPresenceFilter: true };
    const build = (branch: ChatSession, history?: Message[]) =>
      buildPromptParts(aya, branch, player, scene.slice(-1), false, { others: [mira], chronicleHistory: history });
    expect(build(legacy, scene).turnContext).not.toContain("СТАРАЯ_ХРОНИКА");
    expect(build(legacy).turnContext).not.toContain("СТАРАЯ_ХРОНИКА");
    const attended = scene.filter(({ id }) => id !== "private");
    expect(build(legacy, attended).turnContext).toContain("СТАРАЯ_ХРОНИКА");
    expect(build({ ...legacy, activeCharacterIds: [mira.id] }, attended).turnContext).not.toContain("СТАРАЯ_ХРОНИКА");
    expect(build({ ...legacy, strictPresenceFilter: false, chronicleEntries: [] }, scene).turnContext).toContain("СТАРАЯ_ХРОНИКА");
    expect(build({ ...legacy, strictPresenceFilter: undefined }, scene).turnContext).toContain("СТАРАЯ_ХРОНИКА");
  });

  it("применяет белый список перед лимитом и синхронизирует summary при append и replace", () => {
    const entry = (id: string, text: string, presentCharacterIds?: string[]) =>
      ({ id, text, presentCharacterIds, createdAt: 1 });
    const first = entry("first", "ПЕРВАЯ");
    const second = entry("second", "ВТОРАЯ", [aya.id]);
    const hidden = entry("hidden", "СКРЫТАЯ", []);
    const patch = (mode: "append" | "replace", entries: NonNullable<ChatSession["chronicleEntries"]>) => ({
      sourceKind: "memory_extraction" as const, sourceSnapshotAt: 1, chronicleEntriesPatch: { mode, entries },
    });
    const { update } = reduceScenePatches(session, [
      patch("append", [first, second]), patch("append", [second, hidden]),
      patch("replace", [second, hidden]),
    ], { participants: [aya, mira] });
    expect(update.chronicleEntries).toEqual([second, hidden]);
    expect(update.summary).toBe("ВТОРАЯ\n\nСКРЫТАЯ");
    const recent = Array.from({ length: 25 }, (_, index) => entry(String(index), `Запись ${index}`));
    const visible = projectSceneChronicle({
      ...session, strictPresenceFilter: true, chronicleEntries: [...recent, hidden],
    }, aya.id);
    expect(visible.split("\n\n")).toHaveLength(20);
    expect(visible.split("\n\n")[0]).toBe("Запись 5");
    expect(visible).not.toContain("СКРЫТАЯ");
    expect(projectSceneChronicle({
      ...session, strictPresenceFilter: true, chronicleEntries: [entry("long", "л".repeat(3000))],
    }, aya.id)).toHaveLength(2500);
  });

  it("держит ручную основу в контексте после многих автоматических дополнений", () => {
    const manual = { id: "edit", text: "РУЧНАЯ_ВЕРСИЯ", manual: true as const, presentCharacterIds: [aya.id], createdAt: 1 };
    const episodes = Array.from({ length: 25 }, (_, index) => ({ id: `next-${index}`, text: `Эпизод ${index}`, createdAt: index + 2 }));
    const current = { ...session, strictPresenceFilter: true, chronicleEntries: [manual, ...episodes] };
    const seen = projectSceneChronicle(current, aya.id).split("\n\n");
    expect(seen).toHaveLength(20);
    expect(seen[0]).toBe("РУЧНАЯ_ВЕРСИЯ");
    expect(seen.at(-1)).toBe("Эпизод 24");
    expect(projectSceneChronicle(current, mira.id)).not.toContain(manual.text);
  });

  it("берёт текстовый фолбэк только для одного спана и отвергает опасные индексы", () => {
    const fallback = parseSegmentedChronicle("Они поговорили наедине.", [spans[1]]);
    expect(fallback?.[0]).toMatchObject({
      text: "Они поговорили наедине.", presentCharacterIds: [mira.id], fromMessageId: "private", toMessageId: "private",
    });
    expect(parseSegmentedChronicle("Пересказ всех спанов.", spans)).toBeNull();
    expect(parseSegmentedChronicle('{"entries":[{"spanIndex":99,"text":"лишнее"}]}', spans)).toBeNull();
    expect(parseSegmentedChronicle('{"entries":[]}', spans)).toEqual([]);
  });

  it("выполняет один HTTP-запрос на батч и не повторяет его после невалидного ответа", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ choices: [{ message: { content: "Не JSON." } }] })
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const entries = await requestSegmentedChronicle({
        ...DEFAULT_API_CONFIG, baseUrl: "https://example.test/v1", apiKey: "test", streamEnabled: false,
      }, spans);
      expect(entries).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      const supplied = JSON.parse(body.messages[1].content);
      expect(supplied.map(({ spanIndex }: { spanIndex: number }) => spanIndex)).toEqual([1, 2, 3]);
      expect(supplied[1].fragment).toContain("СЕКРЕТ_БЕЗ_АИ");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** Модель-заглушка: отвечает от имени того, чей промпт ей передали. */
function fakeModel(
  speaker: Character,
  systemPrompt: string,
  turns: ChatTurn[]
): { parsed: { text: string; stats: RelationshipStats }; turns: ChatTurn[]; prompt: string } {
  const isGroupPrompt = systemPrompt.includes("ГРУППОВАЯ СЦЕНА");
  const othersInPrompt = ["Ая", "Мира", "Ян"].filter(
    (name) => name !== speaker.name && systemPrompt.includes(`- ${name}:`)
  );

  // модель не должна видеть чужого имени в списке присутствующих, только своё
  expect(othersInPrompt).not.toContain(speaker.name);

  const statsBefore = systemPrompt.match(/Доверие: (\d+)\/100/);
  const stats = {
    ...DEFAULT_STATS,
    trust: statsBefore ? Number(statsBefore[1]) : DEFAULT_STATS.trust,
  };

  return {
    parsed: {
      text: isGroupPrompt
        ? `— ${speaker.name} пожимает плечами.`
        : `— ${speaker.name} молчит.`,
      stats,
    },
    turns,
    prompt: systemPrompt,
  };
}

describe("групповой ход: контракт запросов", () => {
  const index = buildCharacterIndex([aya, mira, yan]);

  it("каждый участник получает свой промпт, свои шкалы и подписанный контекст", () => {
    const participants = resolveParticipants(session, aya, index);
    expect(participants.map((item) => item.name)).toEqual(["Ая", "Мира", "Ян"]);

    let context: Message[] = [userMessage];
    const transcript: {
      speaker: string;
      trustInPrompt: number;
      labeledAuthors: string[];
    }[] = [];

    for (const speaker of participants) {
      const others = participants.filter((item) => item.id !== speaker.id);
      const speakerStats = statsForCharacter(session, speaker.id, index);

      const prompt = buildSystemPrompt(speaker, session, player, context, false, {
        others,
        currentStats: speakerStats,
      });
      const turns = messagesToTurns(
        context,
        buildAssistantLabeler((message) =>
          resolveSpeakerName(message, aya, index, player.name)
        )
      );

      const result = fakeModel(speaker, prompt, turns);

      transcript.push({
        speaker: speaker.name,
        trustInPrompt: result.parsed.stats.trust,
        labeledAuthors: turns
          .filter((turn) => turn.role === "assistant")
          .map((turn) => turn.content.split(":")[0]),
      });

      context = [
        ...context,
        {
          id: `m-${context.length + 1}`,
          sessionId: session.id,
          sender: "assistant",
          characterId: speaker.id,
          characterName: speaker.name,
          swipes: [result.parsed.text],
          currentSwipeIndex: 0,
          statsSnapshot: result.parsed.stats,
          timestamp: context.length + 1,
        },
      ];
    }

    // 1. Шкалы: у Аи 50 из ветки, у Миры 20 из её записи, у Яна — стартовые
    expect(transcript.map((item) => item.trustInPrompt)).toEqual([50, 20, 50]);

    // 2. Первый говорит в пустом контексте, остальные видят чужие реплики
    expect(transcript[0].labeledAuthors).toEqual([]);
    expect(transcript[1].labeledAuthors).toEqual(["Ая"]);
    expect(transcript[2].labeledAuthors).toEqual(["Ая", "Мира"]);
  });

  it("если ход оборвался после первого, дожимаются двое", () => {
    const participants = resolveParticipants(session, aya, index);
    const answered: Message[] = [
      userMessage,
      {
        id: "m-2",
        sessionId: "s-1",
        sender: "assistant",
        characterId: aya.id,
        characterName: aya.name,
        swipes: ["— Ая пожимает плечами."],
        currentSwipeIndex: 0,
        timestamp: 2,
      },
    ];

    expect(
      pendingSpeakers(answered, participants, aya.id).map((item) => item.name)
    ).toEqual(["Мира", "Ян"]);

    const retryContext: Message[] = [
      ...answered,
      {
        id: "m-3",
        sessionId: "s-1",
        sender: "assistant",
        characterId: mira.id,
        characterName: mira.name,
        swipes: ["— Мира вздыхает."],
        currentSwipeIndex: 0,
        timestamp: 3,
      },
    ];

    expect(
      pendingSpeakers(retryContext, participants, aya.id).map((item) => item.name)
    ).toEqual(["Ян"]);
  });
});

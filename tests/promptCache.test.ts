import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PromptInspectorModal } from "../src/components/chat/PromptInspectorModal";
import {
  buildPromptParts,
  composeTurnTail,
  TURN_CONTEXT_HEADER,
  type GroupSceneContext,
} from "../src/services/promptBuilder";
import { getSliceForContext } from "../src/services/contextWindow";
import {
  callLLM,
  messagesToTurns,
  requestRoleplayReply,
  type ChatTurn,
} from "../src/services/apiClient";
import { buildAssistantLabeler } from "../src/services/groupScene";
import { buildRoleplayTurnDirective, OOC_TURN_INSTRUCTION } from "../src/services/turnDirectives";
import { NARRATIVE_POV_INSTRUCTION } from "../src/services/narrativePov";
import { DEFAULT_API_CONFIG, DEFAULT_STATS } from "../src/types";
import type {
  ApiConfig,
  Character,
  ChatSession,
  Message,
  RelationshipStats,
  UserProfile,
} from "../src/types";

vi.mock("../src/components/common/Modal", () => ({
  Modal: ({ children }: { children: ReactNode }) => children,
}));

/**
 * Проверки кэшируемости промпта (ТЗ «перестановка блоков»).
 *
 * Идея: между двумя соседними ходами одного чата начало запроса
 * (системный префикс + история) должно совпадать побайтно, а изменчивый
 * контекст хода — идти ПОСЛЕ истории. Запросы перехватываются на уровне fetch,
 * поэтому проверяется реальное тело, которое уходит провайдеру.
 */

// ---------- фикстуры ----------

const character = (id: string, name: string): Character => ({
  id,
  name,
  avatarUrl: "",
  tagline: "",
  personality: `${name}: спокойная и внимательная.`,
  description: `Описание ${name}.`,
  systemPrompt: "",
  firstMessage: "…",
  initialStats: { ...DEFAULT_STATS },
  lorebook: [],
  createdAt: 1,
});

const player: UserProfile = {
  name: "Странник",
  avatarUrl: "",
  personaDescription: "гость",
};

const aya = character("c-1", "Ая");
const mira = character("c-2", "Мира");
const yan = character("c-3", "Ян");

const baseSession = (overrides: Partial<ChatSession> = {}): ChatSession => ({
  id: "s-1",
  characterId: "c-1",
  characterIds: [],
  title: "Ветка",
  directorNotes: "",
  summary: "Синопсис: герои познакомились на вокзале.",
  currentStats: { ...DEFAULT_STATS, trust: 40 },
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const userMessage = (index: number): Message => ({
  id: `u-${index}`,
  sessionId: "s-1",
  sender: "user",
  swipes: [`Реплика игрока №${index}.`],
  currentSwipeIndex: 0,
  timestamp: index,
});

const assistantMessage = (index: number, characterId = "c-1", name = "Ая"): Message => ({
  id: `a-${index}`,
  sessionId: "s-1",
  sender: "assistant",
  characterId,
  characterName: name,
  swipes: [`— Ответ №${index}, *кивает*.`],
  currentSwipeIndex: 0,
  timestamp: index,
});

/** Чередующаяся история: user, assistant, user, … длиной `count`. */
function history(count: number, start = 0): Message[] {
  return Array.from({ length: count }, (_, i) =>
    (start + i) % 2 === 0 ? userMessage(start + i) : assistantMessage(start + i)
  );
}

const WINDOW = 20;

// ---------- перехват запросов ----------

const SSE_OPENAI = `data: {"choices":[{"delta":{"content":"— Ок."}}]}\n\ndata: [DONE]\n\n`;
const SSE_GEMINI = `data: {"candidates":[{"content":{"parts":[{"text":"— Ок."}]},"finishReason":"STOP"}]}\n\n`;

let bodies: any[] = [];

beforeEach(() => {
  bodies = [];
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    const isGemini = String(_input).includes("generativelanguage");
    return new Response(isGemini ? SSE_GEMINI : SSE_OPENAI, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const openaiConfig: ApiConfig = {
  ...DEFAULT_API_CONFIG,
  mode: "openai",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: "k",
  model: "openai/gpt-4o-mini",
  streamEnabled: true,
};

const geminiConfig: ApiConfig = {
  ...DEFAULT_API_CONFIG,
  mode: "gemini",
  baseUrl: "",
  apiKey: "k",
  model: "gemini-2.5-flash",
  streamEnabled: true,
};

const localConfig: ApiConfig = {
  ...DEFAULT_API_CONFIG,
  mode: "openai",
  baseUrl: "http://localhost:11434",
  apiKey: "",
  model: "qwen",
  streamEnabled: true,
};

/**
 * Собирает запрос хода так же, как ChatView.callModelAndAppend:
 * окно истории → промпт (префикс + хвост) → история → эфемерный хвост.
 */
function soloTurn(
  messages: Message[],
  opts: { session?: ChatSession; directive?: string | null; character?: Character } = {}
) {
  const windowed = getSliceForContext(messages, WINDOW, true);
  const parts = buildPromptParts(
    opts.character ?? aya,
    opts.session ?? baseSession(),
    player,
    windowed,
    false
  );
  const turns = messagesToTurns(windowed);
  const tail = composeTurnTail(parts.turnContext, opts.directive ?? null);
  if (tail) turns.push({ role: "user", content: tail });
  return { system: parts.system, turns, tail, windowed };
}

function groupTurn(
  messages: Message[],
  speaker: Character,
  group: Omit<GroupSceneContext, "others"> & { others: Character[] },
  session: ChatSession
) {
  const windowed = getSliceForContext(messages, WINDOW, true);
  const parts = buildPromptParts(speaker, session, player, windowed, false, group);
  const labeler = buildAssistantLabeler(() => aya.name);
  const turns = messagesToTurns(windowed, labeler);
  const tail = composeTurnTail(parts.turnContext);
  if (tail) turns.push({ role: "user", content: tail });
  return { system: parts.system, turns, tail };
}

const openaiMessages = (body: any) => body.messages as { role: string; content: string }[];

describe("команды игрока вне роли", () => {
  const command = "[OOC: Напиши за меня, как я открываю дверь.]";
  const messages = [...history(6), { ...userMessage(6), swipes: [command] }];

  it("передаёт команду OOC в хвосте и сохраняет system обычного группового хода", async () => {
    const speaker = { ...aya, systemPrompt: "Никогда не действуй за игрока." };
    const session = baseSession({ isGroup: true, characterIds: [aya.id, mira.id] });
    const turn = groupTurn(messages, speaker, { others: [mira] }, session);
    const regular = buildPromptParts(speaker, session, player, messages, false, { others: [mira] }, false);

    await callLLM(openaiConfig, turn.system, turn.turns, () => {});

    const turns = openaiMessages(bodies[0]);
    expect(turns[0].role).toBe("system");
    expect(turns[0].content).toBe(regular.system);
    expect(turns[0].content).not.toContain(OOC_TURN_INSTRUCTION);
    expect(turns.at(-1)?.content).toContain(OOC_TURN_INSTRUCTION);
    expect(turns).toContainEqual({ role: "user", content: command });
  });

  it("возвращает правила обычного хода после ответа и на ручном продолжении", () => {
    const pastCommand = soloTurn([...messages, assistantMessage(7), userMessage(8)]);
    const continuePrompt = buildPromptParts(aya, baseSession(), player, messages, false, undefined, false);

    for (const tail of [pastCommand.tail, continuePrompt.turnContext]) {
      expect(tail).not.toContain(OOC_TURN_INSTRUCTION);
    }
    const activeCommand = soloTurn(messages);
    expect(activeCommand.system).toBe(continuePrompt.system);
    expect(activeCommand.system).toContain("КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО говорить, думать");
    expect(activeCommand.tail).toContain(OOC_TURN_INSTRUCTION);
  });

  it("не воспринимает OOC от персонажа как команду игрока", () => {
    const turn = soloTurn([...messages, { ...assistantMessage(7), swipes: [command] }]);
    expect(turn.tail).not.toContain(OOC_TURN_INSTRUCTION);
  });
});

describe("нарратив без чтения мыслей в запросе реплики", () => {
  it("передаёт правило в системном сообщении, а ручное отключение убирает его", async () => {
    const active = soloTurn(history(6), { session: baseSession({ mysteryMode: true }) });
    const inactive = soloTurn(history(6), {
      session: baseSession({ mysteryMode: true, hideNarrativeMeta: false }),
    });

    await callLLM(openaiConfig, active.system, active.turns, () => {});
    await callLLM(openaiConfig, inactive.system, inactive.turns, () => {});

    const [activeMessages, inactiveMessages] = bodies.map(openaiMessages);
    expect(activeMessages[0].role).toBe("system");
    expect(activeMessages[0].content).toContain(NARRATIVE_POV_INSTRUCTION);
    expect(activeMessages[0].content).toContain('"innerThought":');
    expect(activeMessages[0].content).not.toContain("Действия, мысли, жесты");
    expect(activeMessages.at(-1)?.content).not.toContain(NARRATIVE_POV_INSTRUCTION);
    expect(inactiveMessages[0].content).not.toContain(NARRATIVE_POV_INSTRUCTION);
    expect(inactiveMessages[0].content).toContain("Действия, мысли, жесты");
  });

  it("действует в локальной групповой сцене с живой речью и заметками режиссёра", () => {
    const session = baseSession({
      isGroup: true,
      characterIds: [aya.id, mira.id],
      naturalSpeech: true,
      directorNotes: "У Аи есть скрытая причина задержаться.",
      hideNarrativeMeta: true,
    });
    const parts = buildPromptParts(aya, session, player, history(6), true, { others: [mira] });

    expect(parts.system).toContain(NARRATIVE_POV_INSTRUCTION);
    expect(parts.system).toContain("META-ПРОТОКОЛ ДЛЯ ЛОКАЛЬНОЙ МОДЕЛИ");
    expect(parts.system).toContain("ЖИВАЯ СЦЕНА");
    expect(parts.system).toContain("тактильным и кинематографичным");
    expect(parts.turnContext).toContain("через поступки, детали обстановки и естественные реплики");
  });
});

// ---------- solo ----------

describe("кэш: solo-чат", () => {
  it("системный префикс и старая история совпадают побайтно между соседними ходами", async () => {
    // Окно 20 со ступенчатым шагом 10: начало истории не сдвигается на 25→27 сообщений.
    const turnA = soloTurn(history(25), {
      session: baseSession({ currentStats: { ...DEFAULT_STATS, trust: 40 } }),
    });
    const messagesB = [...history(25), assistantMessage(25), userMessage(26)];
    const turnB = soloTurn(messagesB, {
      session: baseSession({ currentStats: { ...DEFAULT_STATS, trust: 42 } }),
    });

    await callLLM(openaiConfig, turnA.system, turnA.turns, () => {});
    await callLLM(openaiConfig, turnB.system, turnB.turns, () => {});
    const [a, b] = bodies.map(openaiMessages);

    // system — одинаковый
    expect(b[0]).toEqual(a[0]);
    // всё, кроме хвоста хода A, — точный префикс запроса B
    expect(b.slice(0, a.length - 1)).toEqual(a.slice(0, -1));
    // хвосты различаются (шкалы изменились), и это единственное отличие
    expect(a.at(-1)!.content).not.toBe(b.at(-1)!.content);
    expect(a.at(-1)!.role).toBe("user");
    expect(a.at(-1)!.content.startsWith(TURN_CONTEXT_HEADER)).toBe(true);
  });

  it("изменчивые блоки уходят в хвост, а не в системный префикс", () => {
    const withLore = {
      ...aya,
      // Ключ совпадает с репликой игрока из последних сообщений окна.
      lorebook: [{ id: "lb-1", keys: ["реплика игрока"], content: "Вокзал закрывают в полночь.", isActive: true }],
    };
    const turn = soloTurn(history(6), {
      character: withLore,
      session: baseSession({ directorNotes: "Она нервничает из-за опоздания." }),
    });
    const parts = buildPromptParts(withLore, baseSession({ directorNotes: "Она нервничает из-за опоздания." }), player, history(6), false);

    for (const marker of [
      "ТЕКУЩЕЕ СОСТОЯНИЕ ОТНОШЕНИЙ",
      "АКТИВИРОВАННЫЙ LOREBOOK",
      "РЕЖИССЁРСКИЙ КОНТЕКСТ",
      "ДИРЕКТИВА СКРЫТОЙ МЫСЛИ",
      "СИНОПСИС ИСТОРИИ",
    ]) {
      expect(parts.system).not.toContain(marker);
      expect(parts.turnContext).toContain(marker);
    }
    // Стабильные блоки — в префиксе.
    expect(parts.system).toContain("ВНЕШНОСТЬ И ОБЩЕЕ ОПИСАНИЕ");
    expect(parts.system).toContain("ФУНДАМЕНТАЛЬНЫЙ ПСИХОЛОГИЧЕСКИЙ РЕАЛИЗМ");
    expect(turn.tail).toContain("Вокзал закрывают в полночь.");
  });

  it("обновление синопсиса и фактов в одиночной ветке сохраняет system", () => {
    const a = soloTurn(history(12));
    const b = soloTurn(history(12), {
      session: baseSession({
        summary: "Новый синопсис.",
        extractedFacts: [{ id: "f", content: "Свежий факт.", keys: [], createdAt: 1 }],
      }),
    });
    expect(b.system).toBe(a.system);
    expect(b.tail).toContain("Новый синопсис.");
    expect(b.tail).toContain("Свежий факт.");
  });

  it("смена заметок режиссёра меняет только хвост", async () => {
    const first = soloTurn(history(25), {
      session: baseSession({ directorNotes: "Тихий вечер." }),
    });
    const second = soloTurn([...history(25), assistantMessage(25), userMessage(26)], {
      session: baseSession({ directorNotes: "Внезапный звонок." }),
    });

    await callLLM(openaiConfig, first.system, first.turns, () => {});
    await callLLM(openaiConfig, second.system, second.turns, () => {});
    const [a, b] = bodies.map(openaiMessages);

    expect(b.slice(0, a.length - 1)).toEqual(a.slice(0, -1));
    expect(a.at(-1)!.content).toContain("Тихий вечер.");
    expect(b.at(-1)!.content).toContain("Внезапный звонок.");
  });

  it("эфемерный хвост не попадает в историю и не меняет доменные сообщения", () => {
    const messages = history(25);
    const snapshot = structuredClone(messages);
    const turn = soloTurn(messages, { directive: buildRoleplayTurnDirective("continue", "Странник", "Ая") });

    expect(messages).toEqual(snapshot);
    // В истории реплик нет ни заголовка, ни директивы.
    const historyTurns = turn.turns.slice(0, -1);
    for (const t of historyTurns) {
      expect(t.content).not.toContain(TURN_CONTEXT_HEADER);
      expect(t.content).not.toContain("Продолжение текущей сцены");
    }
    // И системный префикс хвоста не содержит.
    expect(turn.system).not.toContain(TURN_CONTEXT_HEADER);
  });

  it("детерминизм: префикс не зависит от текущего времени и Math.random", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const first = soloTurn(history(12)).system;

    vi.setSystemTime(new Date("2031-07-19T23:59:00Z"));
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const second = soloTurn(history(12)).system;

    expect(second).toBe(first);
    vi.restoreAllMocks();
  });

  it("ступенчатое окно: начало истории одно и то же в пределах шага", () => {
    const a = getSliceForContext(history(25), WINDOW, true);
    const b = getSliceForContext([...history(25), assistantMessage(25), userMessage(26)], WINDOW, true);
    expect(a[0].id).toBe(b[0].id);
  });
});

// ---------- Gemini ----------

describe("кэш: Gemini", () => {
  it("хвост уходит в contents в конце, systemInstruction содержит только префикс", async () => {
    const turn = soloTurn(history(25));
    await callLLM(geminiConfig, turn.system, turn.turns, () => {});
    const body = bodies[0];

    expect(body.systemInstruction.parts[0].text).toBe(turn.system);
    expect(body.systemInstruction.parts[0].text).not.toContain(TURN_CONTEXT_HEADER);

    const last = body.contents.at(-1);
    expect(last.role).toBe("user");
    // Последняя реплика и служебный контекст передаются отдельными частями одного user-хода.
    expect(last.parts[0].text).toBe("Реплика игрока №24.");
    expect(last.parts[1].text).toContain(TURN_CONTEXT_HEADER);
  });

  it("Gemini сохраняет текстовые части предыдущей истории при добавлении новых ходов", async () => {
    const a = soloTurn(history(25));
    const b = soloTurn([...history(25), assistantMessage(25), userMessage(26)]);
    await callLLM(geminiConfig, a.system, a.turns, () => {});
    await callLLM(geminiConfig, b.system, b.turns, () => {});
    const [ga, gb] = bodies.map((x) => x.contents as any[]);

    expect(bodies[1].systemInstruction.parts[0].text).toBe(bodies[0].systemInstruction.parts[0].text);
    const common = ga.length - 1;
    expect(gb.slice(0, common)).toEqual(ga.slice(0, common));
    expect(gb[common].parts[0]).toEqual(ga[common].parts[0]);
  });

  it("Continue: последний ход — assistant, хвост идёт отдельным user-ходом с директивой", async () => {
    const messages = [...history(25), assistantMessage(25)];
    const turn = soloTurn(messages, {
      directive: buildRoleplayTurnDirective("continue", "Странник", "Ая"),
    });
    await callLLM(geminiConfig, turn.system, turn.turns, () => {});
    const contents = bodies[0].contents as any[];

    expect(contents.at(-2).role).toBe("model");
    expect(contents.at(-1).role).toBe("user");
    expect(contents.at(-1).parts[0].text).toContain("Продолжение текущей сцены");
    expect(contents.at(-1).parts[0].text.startsWith(TURN_CONTEXT_HEADER)).toBe(true);
  });
});

// ---------- OpenAI-совместимые ----------

describe("кэш: OpenAI-совместимый путь", () => {
  it("хвост — отдельное user-сообщение в конце messages, не склеено с историей", async () => {
    const turn = soloTurn(history(25));
    await callLLM(openaiConfig, turn.system, turn.turns, () => {});
    const messages = openaiMessages(bodies[0]);

    expect(messages[0].role).toBe("system");
    expect(messages.at(-1)!.role).toBe("user");
    expect(messages.at(-1)!.content.startsWith(TURN_CONTEXT_HEADER)).toBe(true);
    // Последняя реплика истории осталась нетронутой.
    expect(messages.at(-2)!.content).toBe("Реплика игрока №24.");
  });

  it("regenerate: контекст хода без директивы", () => {
    const turn = soloTurn(history(9));
    expect(turn.tail).toBe(composeTurnTail(buildPromptParts(aya, baseSession(), player, turn.windowed, false).turnContext));
    expect(turn.tail).not.toContain("Продолжение текущей сцены");
  });
});

// ---------- группа ----------

describe("кэш: групповая сцена", () => {
  const groupSession = baseSession({
    isGroup: true,
    characterIds: ["c-2", "c-3"],
    activeCharacterIds: ["c-1", "c-2", "c-3"],
  });

  const groupMessages = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      if (i % 3 === 0) return userMessage(i);
      if (i % 3 === 1) return assistantMessage(i, "c-2", "Мира");
      return assistantMessage(i, "c-3", "Ян");
    });

  it("повторный ход одного персонажа: префикс и история совпадают, меняются только хвост-блоки", async () => {
    const speakerMemoryA = { privateNotes: ["Мира что-то скрывает."], intention: null };
    const speakerMemoryB = {
      privateNotes: ["Мира что-то скрывает.", "Ян опоздал."],
      intention: { text: "Выяснить, где Мира была вечером.", scope: "scene" as const },
    };
    const a = groupTurn(groupMessages(25), aya, {
      others: [mira, yan],
      relations: [{ from: "c-2", to: "c-3", text: "настороженно" }],
      personalMemory: speakerMemoryA,
    } as any, groupSession);
    const b = groupTurn([...groupMessages(25), userMessage(25), assistantMessage(26, "c-2", "Мира")], aya, {
      others: [mira, yan],
      absent: [],
      relations: [{ from: "c-2", to: "c-3", text: "настороженно" }],
      personalMemory: speakerMemoryB,
    } as any, groupSession);

    await callLLM(openaiConfig, a.system, a.turns, () => {});
    await callLLM(openaiConfig, b.system, b.turns, () => {});
    const [x, y] = bodies.map(openaiMessages);

    expect(y[0]).toEqual(x[0]);
    expect(y.slice(0, x.length - 1)).toEqual(x.slice(0, -1));
    expect(a.system).toContain("ГРУППОВАЯ СЦЕНА");
    expect(a.system).not.toContain("### ТВОЯ ЛИЧНАЯ ПАМЯТЬ");
    expect(a.tail).toContain("### ТВОЯ ЛИЧНАЯ ПАМЯТЬ");
    expect(b.tail).toContain("ТВОЁ ТЕКУЩЕЕ НАМЕРЕНИЕ");
  });

  it("блок присутствия («за кадром») — только в хвосте, а не в префиксе", () => {
    const withAbsence = groupTurn(groupMessages(12), aya, {
      others: [mira],
      absent: [{ character: yan, reason: "ушёл за сигаретами" }],
    }, groupSession);
    const present = groupTurn(groupMessages(12), aya, { others: [mira, yan] }, groupSession);

    expect(withAbsence.system).not.toContain("### СЦЕНИЧЕСКОЕ ПРИСУТСТВИЕ");
    expect(withAbsence.tail).toContain("### СЦЕНИЧЕСКОЕ ПРИСУТСТВИЕ");
    expect(present.tail).not.toContain("СЦЕНИЧЕСКОЕ ПРИСУТСТВИЕ");
  });

  it("изменение присутствия обновляет ростер в хвосте и сохраняет system", () => {
    const before = groupTurn(groupMessages(12), aya, { others: [mira, yan] }, groupSession);
    const after = groupTurn(groupMessages(12), aya, {
      others: [mira],
      absent: [{ character: yan }],
    }, groupSession);
    expect(after.system).toBe(before.system);
    expect(after.tail).toContain("- Мира:");
    expect(before.tail).toContain("- Ян: Описание Ян.");
    expect(after.tail).not.toContain("- Ян: Описание Ян.");
    expect(after.tail).toContain("За кадром");
  });

  it("сохраняет байты system + общей истории при смене говорящего и обновлении хроники", async () => {
    const messages = groupMessages(25);
    const forAya = groupTurn(messages, aya, { others: [mira, yan] }, groupSession);
    const forMira = groupTurn([...messages, assistantMessage(25)], mira, { others: [aya, yan] }, {
      ...groupSession, summary: "Мира добавила событие в хронику.",
    });
    expect(forMira.system).toBe(forAya.system);
    expect(forMira.tail).toContain("Мира добавила событие в хронику.");
    expect(forMira.tail).toContain("Ты отыгрываешь ТОЛЬКО Мира.");
    expect(forAya.tail).toContain("Ты отыгрываешь ТОЛЬКО Ая.");
    await callLLM(openaiConfig, forAya.system, forAya.turns, () => {});
    await callLLM(openaiConfig, forMira.system, forMira.turns, () => {});
    const [a, b] = bodies.map(openaiMessages);
    expect(JSON.stringify(b.slice(0, a.length - 1))).toBe(JSON.stringify(a.slice(0, -1)));
    expect(b.some((turn) => turn.role === "assistant" && turn.content.startsWith("Мира: "))).toBe(true);
  });

  it("локальный префикс сохраняется при смене говорящего, отсутствии и OOC", () => {
    const slice = groupMessages(12);
    const first = buildPromptParts(aya, groupSession, player, slice, true, { others: [mira, yan] });
    const second = buildPromptParts(mira, groupSession, player, slice, true, {
      others: [], absent: [{ character: aya }, { character: yan }],
    }, true);
    expect(second.system).toBe(first.system);
    expect(second.system).toContain("скрытых мыслей и эмоций персонажа");
    expect(second.turnContext).toContain("За кадром");
    expect(second.turnContext).toContain(OOC_TURN_INSTRUCTION);
  });

  it("Gemini сохраняет части группы при добавлении реплики к тому же model-ходу", async () => {
    const original = [userMessage(1), assistantMessage(2), assistantMessage(3, mira.id, mira.name)];
    const first = groupTurn(original, aya, { others: [mira, yan] }, groupSession);
    const next = groupTurn(
      [...original, assistantMessage(4, yan.id, yan.name)], mira, { others: [aya, yan] }, groupSession
    );
    await callLLM(geminiConfig, first.system, first.turns, () => {});
    await callLLM(geminiConfig, next.system, next.turns, () => {});

    expect(bodies[1].systemInstruction).toEqual(bodies[0].systemInstruction);
    const [before, after] = bodies.map((body) => body.contents[1]);
    expect(after.role).toBe("model");
    expect(after.parts.slice(0, before.parts.length)).toEqual(before.parts);
    expect(after.parts.at(-1).text).toContain("Ян: ");
  });

  it("сценарный system содержит только общие правила и видимый слой мира", () => {
    const withBible = { ...groupSession, scenarioBible: {
      version: 1 as const,
      title: "Ночной архив",
      world: { compass: "Архив", visiblePremise: "Ночная смена", locationNames: [] },
      rules: { toneAndSpeech: ["Короткие фразы"], pacingAndReveal: [], safetyAndRealism: [] },
      worldLorebook: [],
      knowledgeFacts: [{
        id: "F1", category: "personal_secret" as const, truth: "СКРЫТЫЙ_МАРКЕР",
        holderIds: [aya.id], hiddenFromIds: [mira.id],
      }],
      worldThreads: [],
    } };
    const result = groupTurn(groupMessages(12), aya, {
      others: [{ ...mira, publicSummary: "Архивистка", personality: "ДРУГОЙ_СЕКРЕТ" }],
    }, withBible);
    expect(result.system).toContain("Ночная смена");
    expect(result.system).toContain("Короткие фразы");
    expect(result.system).not.toContain("SLOW BURN");
    expect(result.tail).toContain("Мира: Архивистка");
    expect(result.system).not.toMatch(/СКРЫТЫЙ_МАРКЕР|ДРУГОЙ_СЕКРЕТ/);
    expect(result.tail).toContain("СКРЫТЫЙ_МАРКЕР");
    expect(result.tail).not.toContain("ДРУГОЙ_СЕКРЕТ");
  });
});

describe("инспектор токенов", () => {
  it("в режиме тайны рендерит только разбивку и числовые поля API", () => {
    const output = renderToStaticMarkup(createElement(PromptInspectorModal, {
      open: true,
      onClose: () => {},
      character: { ...aya, systemPrompt: "МАРКЕР_КАРТОЧКИ" },
      session: baseSession({
        mysteryMode: true,
        directorNotes: "МАРКЕР_ЗАМЕТКИ",
        secretJournal: [{ id: "secret", text: "МАРКЕР_ЖУРНАЛА", createdAt: 0 }],
      }),
      userProfile: player,
      apiConfig: openaiConfig,
      contextMessages: [{ ...userMessage(1), swipes: ["МАРКЕР_ИСТОРИИ"] }],
      lastAssistantMessage: { ...assistantMessage(2), innerThought: "МАРКЕР_МЫСЛИ" },
      lastUsage: {
        promptTokens: 100, cachedTokens: 75, completionTokens: 9, cacheWriteTokens: 3,
        model: "МАРКЕР_МОДЕЛИ", timestamp: 0,
      },
    }));
    expect(output).toContain("Лорбук");
    expect(output).toContain("Итого вход");
    expect(output).toContain("Факт API");
    expect(output).toMatch(/75\s*%/);
    expect(output).not.toMatch(/МАРКЕР_|role="tab"|Копировать/);
  });
});

// ---------- вспомогательное ----------

describe("composeTurnTail", () => {
  it("возвращает пустую строку, если хвостовать нечего", () => {
    expect(composeTurnTail("")).toBe("");
    expect(composeTurnTail("", null)).toBe("");
  });

  it("контекст хода идёт раньше директивы, оба — под одним заголовком", () => {
    const tail = composeTurnTail("### БЛОК\nтекст", "[Директива]");
    expect(tail).toBe(`${TURN_CONTEXT_HEADER}\n\n### БЛОК\nтекст\n\n[Директива]`);
  });
});

// ---------- локальная модель ----------

describe("локальная модель (Ollama): протокол тегов", () => {
  it("тег <thought>/<stats> разбирается как раньше, хвост не попадает в ответ", async () => {
    const turn = soloTurn(history(9));
    const prompt = buildPromptParts(aya, baseSession(), player, turn.windowed, true);
    expect(prompt.system).toContain("META-ПРОТОКОЛ ДЛЯ ЛОКАЛЬНОЙ МОДЕЛИ");
    expect(prompt.turnContext).toContain("ДИРЕКТИВА СКРЫТОЙ МЫСЛИ (<thought>)");
    expect(prompt.system).not.toContain("ДИРЕКТИВА СКРЫТОЙ МЫСЛИ");

    const answer =
      `<thought>Надо держать дистанцию.</thought>\n` +
      `<stats trust="+1" affection="0" tension="0" hint="настороженность" status="Знакомые"/>\n\n` +
      `— Привет.`;

    // Ollama NDJSON-поток
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      const line = JSON.stringify({ message: { content: answer } }) + "\n";
      return new Response(line, { status: 200 });
    });

    const parsed = await requestRoleplayReply(
      localConfig,
      prompt.system,
      turn.turns,
      () => {},
      { ...DEFAULT_STATS, trust: 40 } as RelationshipStats
    );

    expect(parsed.innerThought).toBe("Надо держать дистанцию.");
    expect(parsed.stats?.trust).toBe(41);
    expect(parsed.text).not.toContain("<thought>");
    expect(parsed.text).not.toContain(TURN_CONTEXT_HEADER);

    // В запросе хвост — последним user-сообщением, системное сообщение — префикс.
    const messages = openaiMessages(bodies.at(-1));
    expect(messages[0].content).toBe(prompt.system);
    expect(messages.at(-1)!.content.startsWith(TURN_CONTEXT_HEADER)).toBe(true);
  });
});

describe("история не содержит служебных меток", () => {
  it("messagesToTurns для старых сообщений даёт одинаковый результат при повторном вызове", () => {
    const messages = history(15);
    expect(messagesToTurns(messages)).toEqual(messagesToTurns(messages));
    const turns: ChatTurn[] = messagesToTurns(messages);
    expect(turns.every((t) => !t.content.includes(TURN_CONTEXT_HEADER))).toBe(true);
  });
});

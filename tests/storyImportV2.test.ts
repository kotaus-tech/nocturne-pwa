import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/db";
import { buildBlindScenarioPreview, importStoryV2, resolveParticipantRef, type StoryImportProgress } from "../src/services/storyImportV2";
import { TextDnaError } from "../src/services/textDna";
import { requestV2JsonDetailed } from "../src/services/v2/provider";
import { DEFAULT_STATS, type ApiConfig } from "../src/types";
import { saveAndStartScenario } from "../src/utils/scenarioActions";
import { readTextDnaFile } from "../src/utils/textDnaFile";

const config: ApiConfig = {
  mode: "openai", baseUrl: "https://example.test/v1", apiKey: "test-key", model: "test-model",
  temperature: 0.9, contextWindow: 20,
};
const SECRET = "Лида сама подменила ключ от сейфа.";
const WORLD_TRUTH = "Радиопередатчик прячут под полом обсерватории.";
const OPENING = "    *Волна забрызгивает перила.*  \r\n— Мы здесь одни?\r\n\r\n**Лида** молчит.";
const SOURCE = [
  "# Стеклянный мыс", "", "## ПЕРВОЕ ИГРОВОЕ СООБЩЕНИЕ", "", OPENING, "", "## Персонажи", "",
  "Лида и Ася дежурят в обсерватории.", "", "## Только для автора", "", SECRET, WORLD_TRUTH, "",
].join("\r\n");

const outline = () => ({
  title: "Стеклянный мыс", safeSummary: "Ночная смена в обсерватории.", genre: "детектив", tags: ["побережье"],
  world: { compass: "Мыс на берегу.", visiblePremise: "Ночью отключился свет.", locationNames: ["Обсерватория"] },
  rules: { toneAndSpeech: ["Короткие фразы"], pacingAndReveal: [], safetyAndRealism: [], overrideDefaultPacing: true },
  cast: [{ key: "lida", name: "Лида" }, { key: "asya", name: "Ася" }],
  opening: "",
});

const worldLore = () => ({
  worldLorebook: [{ keys: ["обсерватори"], content: "В обсерватории узкие окна. Окна выходят к морю." }],
});

const profile = (key: string) => ({
  key, publicSummary: key === "lida" ? "Сдержанная смотрительница." : "Дежурная по станции.",
  tagline: "На смене", description: "Длинное пальто.", personality: "Суховата в речи.",
  scenario: "Она ждёт у двери.", systemPrompt: "Отвечай прямо.",
  initialStats: { ...DEFAULT_STATS, trust: key === "lida" ? 33 : 44 },
  lorebook: [{ keys: ["чай"], content: "Её кружка стоит у окна." }],
  firstMessage: "— Мы здесь одни?", alternateGreetings: [],
});

const graph = () => ({
  knowledgeFacts: [{
    id: "F1", category: "personal_secret", holderIds: ["lida"], hiddenFromIds: ["asya", "player"], truth: SECRET,
    observableClue: "След на замке.", revealCondition: "При прямом вопросе о ключе.", triggerKeys: ["ключ"],
  }],
  relations: [{ fromKey: "lida", toKey: "asya", visibility: "private_to_from", text: "Не доверяет её версии." }],
  worldThreads: [{
    id: "T1", title: "Радиопомехи", kind: "external_threat", truth: WORLD_TRUTH,
    surfaceClues: [{ id: "C1", text: "Радио коротко шипит.", triggerKeys: ["радио"] }],
  }],
  recommendedSettings: { liveScene: false, strictPresenceFilter: true },
});

function answer(value: unknown): Response {
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: "stop" }] });
}

function mockPasses(...results: unknown[]) {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const result = results.shift();
    return result instanceof Response ? result : answer(result);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all([db.scenarios.clear(), db.characters.clear(), db.sessions.clear(), db.messages.clear()]);
});

describe("ссылки на участников сценария", () => {
  const cast = [
    { key: "alice", name: "Алиса", aliases: ["Рыжая", "Незнакомка"] },
    { key: "a", name: "Борис", aliases: ["ALICE", "Алиса", "Незнакомка"] },
  ];

  it("сопоставляет ключи, имена и уникальные алиасы по приоритету", () => {
    expect(resolveParticipantRef(" ALICE ", cast)).toBe("alice");
    expect(resolveParticipantRef(" аЛиСа ", cast)).toBe("alice");
    expect(resolveParticipantRef("РЫЖАЯ", cast)).toBe("alice");
    expect(resolveParticipantRef("Незнакомка", cast)).toBeUndefined();
    expect(resolveParticipantRef("Незнакомец", cast)).toBeUndefined();
  });

  it("понимает зарезервированные обозначения игрока и группы", () => {
    for (const ref of ["player", "USER", " Игрок ", "гг", "протагонист", "protagonist", "{{user}}"]) {
      expect(resolveParticipantRef(ref, cast)).toBe("player");
    }
    for (const ref of ["all", "group", "все", "Группа", " вся группа "]) {
      expect(resolveParticipantRef(ref, cast)).toBe("group");
    }
  });
});

describe("глубокий импорт сценария", () => {
  it("читает .md целиком, берёт опенинг из файла и извлекает мировой лорбук отдельным проходом", async () => {
    const fetchMock = mockPasses(outline(), worldLore(), profile("lida"), profile("asya"), graph());
    const file = new File([SOURCE], "Стеклянный мыс.md", { type: "text/markdown" });
    const progress: StoryImportProgress[] = [];
    const imported = await importStoryV2(config, await readTextDnaFile(file), {
      filename: file.name, onProgress: (item) => progress.push(item),
    });
    expect(imported.scenario.rawSource).toMatchObject({ filename: file.name, text: SOURCE });
    expect(imported.scenario.rawSource?.sourceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(imported.scenario.opening).toBe(OPENING);
    expect(imported.sections.map(({ title }) => title)).toContain("ПЕРВОЕ ИГРОВОЕ СООБЩЕНИЕ");
    expect(imported.coverage).toMatchObject({
      castNames: ["Лида", "Ася"], locationsCount: 1, worldLoreCount: 1, rulesCount: 1,
      knowledgeFactsCount: 1, worldThreadsCount: 1,
    });
    expect(imported.scenario.bible.worldLorebook[0].keys).toEqual(["обсерватори"]);
    expect(imported.scenario.bible.worldLorebook[0].content).toBe(worldLore().worldLorebook[0].content);
    expect(imported.scenario.cast[0].character.initialStats.trust).toBe(33);
    expect(progress.map(({ step }) => step)).toEqual([0, 1, 2, 3, 3, 4, 5]);
    expect(progress[2].label).toBe("Мировой лорбук");
    expect(progress.every(({ totalSteps }) => totalSteps === 6)).toBe(true);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies.map(({ temperature }) => temperature)).toEqual([0.15, 0.15, 0.2, 0.2, 0.15]);
    for (const body of bodies) {
      expect(body).toMatchObject({ max_tokens: 16384, reasoning: { enabled: false } });
      expect(body.messages[0].role).toBe("system");
      expect(body.messages[1].content.endsWith(SOURCE)).toBe(true);
    }
    const [skeletonPrompt, lorePrompt] = bodies.map(({ messages }) => messages[1].content);
    expect(skeletonPrompt).toContain('Поле "opening" верни пустой строкой "" — опенинг уже извлечён напрямую из файла');
    expect(skeletonPrompt).not.toContain('"worldLorebook"');
    expect(lorePrompt).toContain('"worldLorebook"');
    expect(lorePrompt).toContain("2–4 плотных предложений");
    expect(bodies[2].messages[1].content).toContain('только для {"key":"lida","name":"Лида"}');
    expect(bodies[3].messages[1].content).toContain('только для {"key":"asya","name":"Ася"}');
    expect(await db.scenarios.count()).toBe(0);
    expect(await db.characters.count()).toBe(0);

    const session = await saveAndStartScenario(imported.scenario, true);
    const asyaId = session.characterIds?.[0];
    const actualIds = [session.characterId, ...(session.characterIds ?? [])];
    expect(actualIds).not.toContain("lida");
    expect(actualIds).not.toContain("asya");
    expect(session.scenarioBible?.knowledgeFacts[0]).toMatchObject({
      holderIds: [session.characterId], hiddenFromIds: [asyaId, "player"],
    });
    expect(session.relations?.[0]).toMatchObject({ from: session.characterId, to: asyaId, visibility: "private_to_from" });
    const [opening] = await db.messages.where("sessionId").equals(session.id).toArray();
    expect(opening).toMatchObject({ swipes: [OPENING], presentCharacterIds: [session.characterId, asyaId] });
    expect(await db.scenarios.get(imported.scenario.id)).toMatchObject({ rawSource: { text: SOURCE } });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("очищает публичные поля и отдаёт слепому превью только разрешённые данные", async () => {
    mockPasses(
      { ...outline(), safeSummary: SECRET, tags: [WORLD_TRUTH], world: { ...outline().world, visiblePremise: SECRET } },
      worldLore(),
      { ...profile("lida"), publicSummary: SECRET },
      profile("asya"),
      graph(),
    );
    const { scenario, coverage } = await importStoryV2(config, SOURCE);
    expect(scenario.bible.knowledgeFacts[0].truth).toBe(SECRET);
    expect(scenario.bible.worldThreads[0].truth).toBe(WORLD_TRUTH);
    expect(scenario.bible.world.visiblePremise).toBe("");
    expect(scenario.cast[0].character.publicSummary).not.toContain(SECRET);
    expect(coverage.warnings).toHaveLength(4);
    const unsafe = {
      ...scenario,
      safeSummary: WORLD_TRUTH,
      title: SECRET,
      cast: scenario.cast.map((member, index) => ({
        ...member,
        character: { ...member.character, displayName: index === 0 ? SECRET : "Асенька" },
      })),
    };
    const preview = buildBlindScenarioPreview(unsafe);
    expect(preview.cast.map(({ name }) => name)).toEqual(["Лида", "Асенька"]);
    const serialized = JSON.stringify(preview);
    for (const hidden of [SECRET, WORLD_TRUTH, "holderIds", "revealCondition", "rawSource", "opening", "personality", "предупреждение"]) {
      expect(serialized).not.toContain(hidden);
    }
  });

  it("сохраняет Markdown-ограждения, CRLF и содержимое явного опенинга", async () => {
    const fence = "`".repeat(3);
    const opening = [fence + "md", "# Надпись внутри блока", "  Точный текст", fence].join("\r\n");
    const source = ["# **ПЕРВОЕ ИГРОВОЕ СООБЩЕНИЕ**", "", opening, "", "# Мир"].join("\r\n");
    mockPasses({ ...outline(), opening: "Пересказ от модели." }, worldLore(), profile("lida"), profile("asya"), graph());
    expect((await importStoryV2(config, source)).scenario.opening).toBe(opening);
  });

  it("просит модель указать точный опенинг, если в исходнике нет явного заголовка", async () => {
    const source = `Сценарий начинается ночью.\n\n${OPENING}`;
    const fetchMock = mockPasses({ ...outline(), opening: OPENING }, worldLore(), profile("lida"), profile("asya"), graph());
    expect((await importStoryV2(config, source)).scenario.opening).toBe(OPENING);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.messages[1].content).toContain("opening — дословная основная стартовая сцена из исходника");
  });

  it("заканчивает опенинг .txt перед заголовком тайного раздела и убирает дословный чужой секрет из профиля", async () => {
    const opening = " *Стучит в дверь.*\n— Кто здесь?";
    const source = `ПЕРВОЕ СООБЩЕНИЕ\n\n${opening}\n\nСЕКРЕТЫ\n${SECRET}`;
    const retained = "Отвечает спокойно и коротко.";
    mockPasses(outline(), worldLore(), { ...profile("lida"), personality: SECRET }, {
      ...profile("asya"), personality: `${retained}\n\n${SECRET}`,
    }, graph());
    const { scenario, coverage } = await importStoryV2(config, source);
    expect(scenario.opening).toBe(opening);
    expect(scenario.cast[0].character.personality).toBe(SECRET);
    expect(scenario.cast[1].character.personality).toContain(retained);
    expect(scenario.cast[1].character.personality).not.toContain(SECRET);
    expect(coverage.warnings).toContain("Убран фрагмент с возможным чужим секретом · личная карточка");
  });

  it("нормализует грязный граф, профили, правила и лор и позволяет запустить сценарий", async () => {
    const alternate = "— Всё готово. Поднимайтесь на борт.";
    const description = "Алиса работает на побережье. ".repeat(12);
    const fetchMock = mockPasses({
      ...outline(), tags: "побережье, детектив", rules: { toneAndSpeech: "Короткие фразы, без крика." },
      cast: [{ key: "alice", name: "Алиса", aliases: "Лиса" }, { key: "a", name: "Борис" }],
    }, {
      worldLorebook: [
        { keys: [], title: "Порт", content: "Порт открывается утром." }, { keys: [], content: "Без имени." }, { keys: ["маяк"] },
      ],
    }, {
      ...profile(" АЛИСА "), aliases: "Аля; Рыжая", publicSummary: " ", tagline: "", description, tags: "дежурная",
      firstMessage: "", alternateGreetings: alternate,
      initialStats: { trust: "120", closeness: " 27.5 ", tension: -5, conflict: "неизвестно" },
      lorebook: [{ keys: [], content: "На столе лежит её компас." }, null, { keys: ["чай"] }],
    }, {
      key: "A", tagline: "Дежурный порта.", description: "Держится прямо.", initialStats: null,
    }, {
      relations: [
        { fromKey: "alice", toKey: "player", text: "Связь с игроком." },
        { fromKey: "Игрок", toKey: "a", text: "Связь от игрока." },
        { fromKey: "a", toKey: "Незнакомец", text: "Связь с NPC." },
        { fromKey: "a", toKey: "a", text: "Связь с собой." },
        { fromKey: "Алиса", toKey: " Борис ", text: "Держит дистанцию.", visibility: "private_to_from" },
        { fromKey: "Аля", toKey: "вся группа", text: "Слушает команду.", visibility: "public" },
        { fromKey: "a", toKey: "", text: "Присматривает за командой.", visibility: "mutual" },
        { fromKey: "alice", toKey: false, text: "Битая ссылка вместо группы." },
        { fromKey: "a", toKey: "alice", text: null },
      ],
      knowledgeFacts: [
        { id: "F1", category: "secret", holderIds: [" Алиса ", "Игрок", "Незнакомец"], hiddenFromIds: ["Борис"], truth: SECRET },
        { id: "F1", category: "shared_secret", holderIds: ["все", "группа", "Лиса"], hiddenFromIds: "Игрок", truth: "На причале закрыт склад." },
        { category: "hidden_truth", holderIds: [], hiddenFromIds: ["все"], truth: "Груз спрятан под пирсом." },
        { id: "F2", category: "secret", holderIds: ["Рыжая"], hiddenFromIds: [], truth: "Ключ оставлен дома." },
        { id: "F6", category: "world_fact", holderIds: ["Незнакомец"], hiddenFromIds: [], truth: "В порту есть тайный тоннель." },
        { id: "F8", category: "secret" },
      ],
      worldThreads: [
        { id: "T1", kind: "mystery", truth: WORLD_TRUTH, surfaceClues: ["Радио шипит.", "Дверь скрипит.", " ", null, { id: "C1", text: "В окне горит свет.", triggerKeys: "окно" }] },
        { id: "T1", kind: "ambient", truth: "Туман вызван течением.", surfaceClues: [{ id: "C1", text: "Над водой туман." }] },
      ],
    });
    const { scenario, coverage } = await importStoryV2(config, `${SOURCE}\n${alternate}`);
    expect(scenario.tags).toEqual(["побережье", "детектив"]);
    expect(scenario.bible.rules.toneAndSpeech).toEqual(["Короткие фразы, без крика."]);
    expect(scenario.bible.worldLorebook).toEqual([expect.objectContaining({ keys: ["Порт"], content: "Порт открывается утром." })]);
    expect(scenario.cast[0].character).toMatchObject({
      publicSummary: description.slice(0, 160).trimEnd(), tags: ["дежурная"], alternateGreetings: [alternate],
      initialStats: { ...DEFAULT_STATS, trust: 100, closeness: 27.5, tension: 0 },
      lorebook: [expect.objectContaining({ keys: ["Алиса"], content: "На столе лежит её компас." })],
    });
    expect(scenario.cast[1].character).toMatchObject({ publicSummary: "Дежурный порта.", initialStats: DEFAULT_STATS });
    expect(scenario.relations).toEqual([
      { fromKey: "alice", toKey: "a", text: "Держит дистанцию.", visibility: "private_to_from" },
      { fromKey: "alice", toKey: undefined, text: "Слушает команду.", visibility: "mutual" },
      { fromKey: "a", toKey: undefined, text: "Присматривает за командой.", visibility: "mutual" },
    ]);
    expect(scenario.bible.knowledgeFacts).toMatchObject([
      { id: "F1", category: "hidden_truth", holderIds: ["alice", "player"], hiddenFromIds: ["a"] },
      { id: "F3", category: "shared_secret", holderIds: ["alice", "a"], hiddenFromIds: ["player"] },
      { id: "F4", category: "hidden_truth", holderIds: [], hiddenFromIds: ["alice", "a"] },
      { id: "F2", category: "personal_secret", holderIds: ["alice"], hiddenFromIds: [] },
      { id: "F6", category: "hidden_truth", holderIds: [], hiddenFromIds: [] },
    ]);
    expect(scenario.bible.worldThreads).toMatchObject([
      { id: "T1", kind: "independent_plotline", surfaceClues: [
        { id: "C2", text: "Радио шипит." }, { id: "C3", text: "Дверь скрипит." }, { id: "C1", text: "В окне горит свет.", triggerKeys: ["окно"] },
      ] },
      { id: "T2", kind: "ambient", surfaceClues: [{ id: "C4", text: "Над водой туман." }] },
    ]);
    expect(coverage.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("relations[0].toKey"), expect.stringContaining("relations[1].fromKey"),
      expect.stringContaining("relations[2].toKey"), expect.stringContaining("relations[3].toKey"),
      expect.stringContaining("relations[5].visibility"), expect.stringContaining("relations[7].toKey"),
      expect.stringContaining("knowledgeFacts[0].holderIds"), expect.stringContaining("knowledgeFacts[1].id"),
      expect.stringContaining("knowledgeFacts[5].truth"), expect.stringContaining("worldThreads[0].surfaceClues[2]"),
      expect.stringContaining("worldLorebook[1].keys"), expect.stringContaining("worldLorebook[2].content"),
    ]));
    expect(coverage.warnings.join("\n")).not.toContain("Незнакомец");
    expect(JSON.stringify(buildBlindScenarioPreview(scenario))).not.toContain(SECRET);
    const body = JSON.parse(String(fetchMock.mock.calls[4][1]?.body));
    expect(body.messages[1].content).toContain('Допустимые key состава: ["alice","a"]');
    expect(body.messages[1].content).toContain("Не включай в relations связи с игроком (player)");
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(await db.scenarios.count()).toBe(0);
    const session = await saveAndStartScenario(scenario, true);
    expect(session.relations?.[1]).toMatchObject({ from: session.characterId, to: undefined });
    expect(session.scenarioBible?.knowledgeFacts[0].holderIds).toEqual([session.characterId, "player"]);
  });

  it("не подставляет чужой профиль и проверяет запасное публичное описание до обрезки", async () => {
    const description = `${"Ася ждёт. ".repeat(16)}${SECRET}`;
    mockPasses(outline(), worldLore(), { ...profile("Ася"), description: WORLD_TRUTH }, {
      ...profile("asya"), tagline: "", publicSummary: "", description,
    }, graph());
    const { scenario, coverage } = await importStoryV2(config, SOURCE);
    expect(scenario.cast[0].character.description).toBe("");
    expect(scenario.cast[1].character.publicSummary).toBe("Участник этой истории.");
    expect(coverage.warnings).toContain("cast[0].character.key: профиль не удалось привязать к запрошенному участнику, оставлена пустая карточка.");
  });

  it("восстанавливает ключ одиночного персонажа и сохраняет старый режим одиночной сцены", async () => {
    mockPasses({ ...outline(), cast: { name: "Лида" } }, worldLore(), profile("Лида"), {});
    const { scenario, coverage } = await importStoryV2(config, SOURCE);
    expect(scenario.mode).toBe("single");
    expect(scenario.cast[0]).toMatchObject({ key: "npc_1", character: { name: "Лида" } });
    expect(coverage.warnings).toContain("cast[0].key: назначен уникальный ключ участника.");
  });

  it.each([
    { patch: { cast: [null, {}] }, field: "cast", received: 0 },
    { patch: { cast: Array.from({ length: 5 }, (_, i) => ({ key: `npc_${i}`, name: `Участник ${i}` })) }, field: "cast", received: 5 },
    { patch: { world: { compass: " ", visiblePremise: "" } }, field: "world", received: "object: no usable world fields" },
  ])("отклоняет непригодный $field с безопасной диагностикой ($received)", async ({ patch, field, received }) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = mockPasses({ ...outline(), ...patch });
    await expect(importStoryV2(config, SOURCE)).rejects.toMatchObject({
      name: "TextDnaError", kind: "schema", diagnostics: { field, received, stage: "Мир и правила" },
    });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ field, received });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await db.scenarios.count()).toBe(0);
  });

  const invalidJson = () => Response.json({
    choices: [{ finish_reason: "stop", message: { content: `{"title":${JSON.stringify(SECRET)},}` } }],
  });

  it("повторяет только шаг с невалидным JSON и продолжает после корректного ответа", async () => {
    const fetchMock = mockPasses(outline(), worldLore(), profile("lida"), profile("asya"), invalidJson(), graph());
    expect((await importStoryV2(config, SOURCE)).scenario.bible.knowledgeFacts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    const retry = JSON.parse(String(fetchMock.mock.calls[5][1]?.body));
    expect(retry.messages[1].content).toContain("Предыдущий ответ не разобрался");
    expect(retry.messages[1].content.endsWith(SOURCE)).toBe(true);
  });

  it("завершает импорт после одного повтора без вывода сырого JSON в ошибку и лог", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = mockPasses(invalidJson(), invalidJson());
    const result = importStoryV2(config, SOURCE);
    await expect(result).rejects.toBeInstanceOf(TextDnaError);
    await expect(result).rejects.toMatchObject({
      message: "Мир и правила. Модель не вернула полный JSON после повтора.",
      diagnostics: { field: "response", received: "invalid_json", attempt: 2 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
  });

  it("показывает фактический расход токенов в ошибке этапа, не продолжая импорт", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ finish_reason: "length", message: { content: '{"title":' } }],
      usage: { completion_tokens: 16384, completion_tokens_details: { reasoning_tokens: 15200 } },
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(importStoryV2(config, SOURCE)).rejects.toMatchObject({
      name: "TextDnaOutputLimitError",
      message: "Мир и правила. Ответ достиг лимита вывода модели (length, запрошено maxTokens=16384, completion_tokens=16384, reasoning_tokens=15200).",
      diagnostics: { field: "response", received: "output_limit", attempt: 1, usage: { outputTokens: 16384, reasoningTokens: 15200 } },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("не отправляет следующие проходы и не сохраняет данные при отмене HTTP-запроса", async () => {
    const controller = new AbortController();
    let started: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => { started = resolve; });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      started?.();
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = importStoryV2(config, SOURCE, { signal: controller.signal });
    const aborted = expect(result).rejects.toMatchObject({ name: "AbortError" });
    await pending;
    controller.abort();
    await aborted;
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await db.scenarios.count()).toBe(0);
  });
});

describe("транспорт импорта", () => {
  it("размещает системный промпт Gemini и сохраняет обратные кавычки внутри JSON", async () => {
    const value = { opening: "Надпись: ```Архив```" };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] }, finishReason: "STOP" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await requestV2JsonDetailed(
      { ...config, mode: "gemini" }, [{ role: "user", content: "Исходник" }], 8192,
      { systemPrompt: "Извлеки данные.", temperature: 0.15 }
    );
    expect(result.value).toEqual(value);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      systemInstruction: { parts: [{ text: "Извлеки данные." }] },
      contents: [{ role: "user", parts: [{ text: "Исходник" }] }],
      generationConfig: { temperature: 0.15, maxOutputTokens: 8192 },
    });
  });

  it("передаёт Ollama системное сообщение и температуру в options", async () => {
    const fetchMock = mockPasses({ ok: true });
    await requestV2JsonDetailed(
      { ...config, baseUrl: "http://127.0.0.1:11434" }, [{ role: "user", content: "Текст" }], 8192,
      { systemPrompt: "Разбери.", temperature: 0.2 }
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      messages: [{ role: "system", content: "Разбери." }, { role: "user", content: "Текст" }],
      options: { temperature: 0.2, num_predict: 8192 },
    });
  });
});

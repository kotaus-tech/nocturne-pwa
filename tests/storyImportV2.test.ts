import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/db";
import { buildBlindScenarioPreview, importStoryV2, type StoryImportProgress } from "../src/services/storyImportV2";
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
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer(results.shift()));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all([db.scenarios.clear(), db.characters.clear(), db.sessions.clear(), db.messages.clear()]);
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
    const unsafe = { ...scenario, safeSummary: WORLD_TRUTH, title: SECRET };
    const preview = buildBlindScenarioPreview(unsafe);
    expect(preview.cast.map(({ name }) => name)).toEqual(["Лида", "Ася"]);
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

  it("останавливается на неизвестном ключе и оставляет IndexedDB пустой", async () => {
    const invalid = graph();
    invalid.knowledgeFacts[0].holderIds = ["unknown"];
    mockPasses(outline(), worldLore(), profile("lida"), profile("asya"), invalid);
    await expect(importStoryV2(config, SOURCE)).rejects.toThrow("вне состава");
    expect(await db.scenarios.count()).toBe(0);
    expect(await db.sessions.count()).toBe(0);
  });

  it("показывает фактический расход токенов в ошибке этапа, не продолжая импорт", async () => {
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ finish_reason: "length", message: { content: '{"title":' } }],
      usage: { completion_tokens: 16384, completion_tokens_details: { reasoning_tokens: 15200 } },
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(importStoryV2(config, SOURCE)).rejects.toMatchObject({
      name: "V2OutputLimitError",
      message: "Мир и правила. Ответ достиг лимита вывода модели (length, запрошено maxTokens=16384, completion_tokens=16384, reasoning_tokens=15200).",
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

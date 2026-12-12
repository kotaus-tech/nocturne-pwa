import Dexie, { type Table } from "dexie";
import type {
  Character,
  ChatSession,
  ChronicleEntry,
  SceneRelation,
  Message,
  ParticipantMemory,
  Persona,
  UserProfile,
  ApiConfig,
  ApiPreset,
  RelationshipStats,
  RelationshipDelta,
  LorebookEntry,
  DiaryEntry,
  StoryLogEntry,
  ExtractedFact,
  ThoughtMode,
  SecretEntry,
  KnowledgeFact,
  KnowledgeFactCategory,
  KnowledgeFactRuntimeState,
  ScenarioBible,
  ScenarioTemplate,
  WorldThread,
} from "./types";
import { DEFAULT_API_CONFIG, DEFAULT_STATS } from "./types";
import {
  encryptSecrets,
  type BackupSecrets,
  type EncryptedSecrets,
} from "./utils/backupCrypto";
import { newId } from "./utils/id";
import { normalizeCharacterDisplayName } from "./utils/characterName";
import { sanitizeStoredBlueprint } from "./services/v2/schema";
import { chronicleThroughMessages, getManualSynopsis, getSynopsisText, joinChronicleEntries } from "./services/sceneChronicle";
import {
  sanitizeIntention,
  sanitizePrivateNotes,
} from "./services/groupScene";

export interface KVRecord {
  key: string;
  value: unknown;
}

class RoleplayDB extends Dexie {
  characters!: Table<Character, string>;
  sessions!: Table<ChatSession, string>;
  messages!: Table<Message, string>;
  kv!: Table<KVRecord, string>;
  scenarios!: Table<ScenarioTemplate, string>;

  constructor() {
    super("ai-roleplay-db");
    this.version(1).stores({
      characters: "id, name, createdAt",
      sessions: "id, characterId, createdAt, updatedAt",
      messages: "id, sessionId, timestamp",
      kv: "key",
    });
    this.version(2).stores({
      characters: "id, name, createdAt",
      sessions: "id, characterId, createdAt, updatedAt",
      messages: "id, sessionId, timestamp",
      kv: "key",
      scenarios: "id, title, createdAt, updatedAt",
    });
  }
}

export const db = new RoleplayDB();

// -------------------- Настройки (KV helpers) --------------------

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const rec = await db.kv.get(key);
  return rec ? (rec.value as T) : fallback;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await db.kv.put({ key, value });
}

// -------------------- Свои личности (персоны) --------------------
//
// ВАЖНО про liveQuery: Dexie отслеживает только те чтения, которые идут из
// самой функции запроса «напрямую». Чтение ключа после `await` вложенного
// хелпера теряет подписку, и интерфейс перестаёт обновляться (именно так
// ломалось переключение персоны). Поэтому getPersonaState() читает оба ключа
// сам, без вложенных вызовов, а остальные функции построены поверх него.

const PERSONAS_KEY = "personas";
const ACTIVE_PERSONA_KEY = "activePersonaId";
const LEGACY_PROFILE_KEY = "userProfile";

export const DEFAULT_PROFILE: UserProfile = {
  name: "Странник",
  avatarUrl: "",
  personaDescription: "Загадочный гость этого мира.",
};

function isPersona(value: unknown): value is Persona {
  const record = value as Persona | null;
  return Boolean(record && typeof record === "object" && typeof record.id === "string");
}

function parsePersonas(value: unknown): Persona[] {
  return Array.isArray(value) ? value.filter(isPersona) : [];
}

function toProfile(persona: Persona): UserProfile {
  return {
    name: persona.name,
    avatarUrl: persona.avatarUrl,
    personaDescription: persona.personaDescription,
  };
}

function resolveActive(personas: Persona[], activeId: string | null): Persona | null {
  return personas.find((persona) => persona.id === activeId) ?? personas[0] ?? null;
}

/**
 * Состояние персон для интерфейса: список и активная. Читает ключи напрямую,
 * поэтому подходит для useLiveQuery — обновляется сразу после переключения.
 */
export async function getPersonaState(): Promise<{
  personas: Persona[];
  activePersona: Persona | null;
}> {
  const personasRecord = await db.kv.get(PERSONAS_KEY);
  const activeRecord = await db.kv.get(ACTIVE_PERSONA_KEY);

  const personas = parsePersonas(personasRecord?.value);
  const activeId =
    typeof activeRecord?.value === "string" ? activeRecord.value : null;

  return { personas, activePersona: resolveActive(personas, activeId) };
}

/** Императивное чтение списка (кнопки, обработчики). */
export async function listPersonas(): Promise<Persona[]> {
  return (await getPersonaState()).personas;
}

export async function getActivePersonaId(): Promise<string | null> {
  return (await getPersonaState()).activePersona?.id ?? null;
}

export async function getActivePersona(): Promise<Persona> {
  const { activePersona } = await getPersonaState();
  if (activePersona) return activePersona;

  // Персон ещё нет (первый запуск): подсказываем старый одиночный профиль.
  const legacyRecord = await db.kv.get(LEGACY_PROFILE_KEY);
  const legacy = legacyRecord?.value as Partial<UserProfile> | undefined;

  return {
    id: "legacy",
    createdAt: 0,
    ...DEFAULT_PROFILE,
    ...(legacy && typeof legacy === "object" ? legacy : {}),
  };
}

/**
 * Первый запуск после обновления: одиночный профиль становится первой персоной.
 * Вызывается при инициализации приложения — в live-запросах побочных эффектов нет.
 */
export async function ensurePersonas(): Promise<void> {
  const { personas } = await getPersonaState();
  if (personas.length > 0) return;

  const legacyRecord = await db.kv.get(LEGACY_PROFILE_KEY);
  const legacy = legacyRecord?.value as Partial<UserProfile> | undefined;

  const seed: Persona = {
    id: newId(),
    createdAt: Date.now(),
    ...DEFAULT_PROFILE,
    ...(legacy && typeof legacy === "object" ? legacy : {}),
  };

  await db.kv.put({ key: PERSONAS_KEY, value: [seed] });
  await db.kv.put({ key: ACTIVE_PERSONA_KEY, value: seed.id });
  await db.kv.put({ key: LEGACY_PROFILE_KEY, value: toProfile(seed) });
}

/** Всегда перезаписывает список целиком — просто и предсказуемо. */
async function writePersonas(personas: Persona[]): Promise<void> {
  await db.kv.put({ key: PERSONAS_KEY, value: personas });
}

export async function setActivePersona(id: string): Promise<void> {
  const { personas } = await getPersonaState();
  const next = personas.find((persona) => persona.id === id);
  if (!next) throw new Error("Персона не найдена.");

  await db.kv.put({ key: ACTIVE_PERSONA_KEY, value: id });
  // Старый ключ держим синхронным: на него смотрят прежние сборки и импорт.
  await db.kv.put({ key: LEGACY_PROFILE_KEY, value: toProfile(next) });
}

export type PersonaDraft = Partial<Omit<Persona, "id" | "createdAt">>;

export async function createPersona(draft: PersonaDraft = {}): Promise<Persona> {
  const { personas } = await getPersonaState();
  const persona: Persona = {
    id: newId(),
    createdAt: Date.now(),
    name: draft.name?.trim() || `Персона ${personas.length + 1}`,
    avatarUrl: draft.avatarUrl ?? "",
    personaDescription: draft.personaDescription ?? "",
  };

  await writePersonas([...personas, persona]);
  return persona;
}

export async function updatePersona(id: string, patch: PersonaDraft): Promise<void> {
  const { personas, activePersona } = await getPersonaState();
  const index = personas.findIndex((persona) => persona.id === id);
  if (index === -1) throw new Error("Персона не найдена.");

  const current = personas[index];
  const updated: Persona = {
    ...current,
    ...patch,
    name: (patch.name ?? current.name).trim() || current.name,
  };

  const next = [...personas];
  next[index] = updated;
  await writePersonas(next);

  if (activePersona?.id === id) {
    await db.kv.put({ key: LEGACY_PROFILE_KEY, value: toProfile(updated) });
  }
}

export async function deletePersona(id: string): Promise<void> {
  const { personas } = await getPersonaState();
  if (personas.length <= 1) {
    throw new Error("Нужна хотя бы одна персона — удалить последнюю нельзя.");
  }

  const next = personas.filter((persona) => persona.id !== id);
  await writePersonas(next);

  const { activePersona } = await getPersonaState();
  if (!activePersona || activePersona.id === id) {
    await setActivePersona(next[0].id);
  }
}

/**
 * Кто из персон ведёт диалог: сначала выбор ветки, затем персонаж, затем
 * активная. Неизвестные id (персону удалили) просто пропускаются.
 */
export function resolvePersonaForChat(
  state: { personas: Persona[]; activePersona: Persona | null },
  preferredIds: Array<string | undefined | null>
): Persona | null {
  for (const id of preferredIds) {
    if (!id) continue;
    const found = state.personas.find((persona) => persona.id === id);
    if (found) return found;
  }
  return state.activePersona;
}

/** Профиль игрока — это всегда активная персона. */
export async function getUserProfile(): Promise<UserProfile> {
  return toProfile(await getActivePersona());
}

export async function setUserProfile(profile: UserProfile): Promise<void> {
  const persona = await getActivePersona();
  if (persona.id === "legacy") {
    // Персон ещё нет — создаём первую из того, что ввели в форме.
    const created = await createPersona(profile);
    await setActivePersona(created.id);
    return;
  }
  await updatePersona(persona.id, profile);
}

export async function getApiConfig(): Promise<ApiConfig> {
  return getSetting<ApiConfig>("apiConfig", DEFAULT_API_CONFIG);
}

export async function setApiConfig(cfg: ApiConfig): Promise<void> {
  await setSetting("apiConfig", cfg);
}

// -------------------- Пресеты подключений API --------------------

export async function getApiPresets(): Promise<ApiPreset[]> {
  return getSetting<ApiPreset[]>("apiPresets", []);
}

export async function saveApiPreset(name: string, config: ApiConfig): Promise<ApiPreset> {
  const presets = await getApiPresets();
  const newPreset: ApiPreset = {
    id: newId(),
    name: name.trim() || "Пресет без названия",
    config: { ...config },
    createdAt: Date.now(),
  };
  await setSetting("apiPresets", [newPreset, ...presets]);
  return newPreset;
}

export async function deleteApiPreset(id: string): Promise<void> {
  const presets = await getApiPresets();
  await setSetting(
    "apiPresets",
    presets.filter((p) => p.id !== id)
  );
}

// -------------------- Быстрые действия с персонажами --------------------

export async function toggleCharacterFavorite(characterId: string): Promise<boolean> {
  const char = await db.characters.get(characterId);
  if (!char) return false;
  const next = !char.isFavorite;
  await db.characters.update(characterId, { isFavorite: next });
  return next;
}

export async function toggleCharacterPin(characterId: string): Promise<boolean> {
  const char = await db.characters.get(characterId);
  if (!char) return false;
  const next = !char.isPinned;
  await db.characters.update(characterId, { isPinned: next });
  return next;
}

// -------------------- Быстрые действия с сессиями --------------------

export async function toggleSessionPin(sessionId: string): Promise<boolean> {
  const session = await db.sessions.get(sessionId);
  if (!session) return false;

  const nextPinned = !session.isPinned;
  let nextOrder = 0;

  if (nextPinned) {
    const pinned = await db.sessions.filter((s) => !!s.isPinned).toArray();
    const maxOrder = pinned.reduce((max, s) => Math.max(max, s.pinOrder ?? 0), 0);
    nextOrder = maxOrder + 1;
  }

  await db.sessions.update(sessionId, {
    isPinned: nextPinned,
    pinOrder: nextOrder,
  });

  return nextPinned;
}

export async function updatePinnedSessionsOrder(orderedIds: string[]): Promise<void> {
  await db.transaction("rw", db.sessions, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.sessions.update(orderedIds[i], { pinOrder: i });
    }
  });
}

export function isSessionInChatList(session: ChatSession, scenarioIds: ReadonlySet<string>): boolean {
  // Если шаблон удалён или отсутствует в импорте, у переписки остаётся вход через «Чаты».
  return session.hiddenFromChatList !== true || !session.scenarioId || !scenarioIds.has(session.scenarioId);
}

export async function getChatListSessions(): Promise<ChatSession[]> {
  const [sessions, scenarioIds] = await Promise.all([
    db.sessions.orderBy("updatedAt").reverse().toArray(),
    db.scenarios.toCollection().primaryKeys(),
  ]);
  const scenarioIdSet = new Set(scenarioIds);
  return sessions.filter((session) => isSessionInChatList(session, scenarioIdSet));
}

// -------------------- Нормализаторы данных --------------------

/**
 * Число с защитой от NaN/Infinity. Через `typeof x === "number"` проходил NaN,
 * а запись с NaN в индексе Dexie не показывается в orderBy — так «исчезали»
 * созданные персонажи. Всегда возвращаем конечное число.
 */
function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function finiteStat(value: unknown, fallback: number): number {
  return Math.min(100, Math.max(0, finiteNumber(value, fallback)));
}

export function sanitizeStats(rawStats?: Partial<RelationshipStats>): RelationshipStats {
  const attraction =
    typeof rawStats?.attraction === "number" && Number.isFinite(rawStats.attraction)
      ? Math.min(100, Math.max(0, rawStats.attraction))
      : undefined;

  return {
    trust: finiteStat(rawStats?.trust, DEFAULT_STATS.trust),
    affection: finiteStat(rawStats?.affection, DEFAULT_STATS.affection),
    closeness: finiteStat(rawStats?.closeness, DEFAULT_STATS.closeness),
    tension: finiteStat(rawStats?.tension, DEFAULT_STATS.tension),
    conflict: finiteStat(rawStats?.conflict, DEFAULT_STATS.conflict),
    // Опциональная шкала влечения (генератор V2); у старых данных отсутствует.
    ...(attraction === undefined ? {} : { attraction }),
    statusTitle: typeof rawStats?.statusTitle === "string" && rawStats.statusTitle.trim() ? rawStats.statusTitle : DEFAULT_STATS.statusTitle,
    customStats: rawStats?.customStats && typeof rawStats.customStats === "object" ? rawStats.customStats : {},
  };
}

/**
 * Приводит сохранённую дельту шкал к безопасному виду: только целые
 * конечные числа в пределах ±100, нули и мусор отбрасываются. Пустой
 * результат возвращается как undefined — «дельты не было».
 */
export function sanitizeStatsDelta(rawDelta?: unknown): RelationshipDelta | undefined {
  if (!rawDelta || typeof rawDelta !== "object" || Array.isArray(rawDelta)) {
    return undefined;
  }

  const raw = rawDelta as Partial<RelationshipDelta>;

  const finiteDelta = (value: unknown): number | undefined => {
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    const rounded = Math.round(value);
    if (rounded === 0) return undefined;
    return Math.min(100, Math.max(-100, rounded));
  };

  const delta: RelationshipDelta = {};

  for (const key of [
    "trust",
    "affection",
    "closeness",
    "tension",
    "conflict",
    "attraction",
  ] as const) {
    const value = finiteDelta(raw[key]);
    if (value !== undefined) delta[key] = value;
  }

  if (raw.customStats && typeof raw.customStats === "object") {
    const custom: Record<string, number> = {};

    for (const [key, value] of Object.entries(raw.customStats)) {
      const diff = finiteDelta(value);
      if (diff !== undefined) custom[key] = diff;
    }

    if (Object.keys(custom).length > 0) delta.customStats = custom;
  }

  return Object.keys(delta).length > 0 ? delta : undefined;
}

export function sanitizeLorebook(rawLore?: unknown): LorebookEntry[] {
  if (!Array.isArray(rawLore)) return [];
  return rawLore.map((item) => ({
    id: typeof item?.id === "string" ? item.id : newId(),
    keys: Array.isArray(item?.keys) ? item.keys.filter((k: unknown) => typeof k === "string") : [],
    content: typeof item?.content === "string" ? item.content : "",
    isActive: item?.isActive !== false,
  }));
}

export function sanitizeDiary(rawDiary?: unknown): DiaryEntry[] {
  if (!Array.isArray(rawDiary)) return [];
  return rawDiary.map((item, idx) => ({
    id: typeof item?.id === "string" ? item.id : newId(),
    timestamp: finiteNumber(item?.timestamp, Date.now()),
    entryNumber: finiteNumber(item?.entryNumber, idx + 1),
    thought: typeof item?.thought === "string" ? item.thought : "",
    mood: typeof item?.mood === "string" ? item.mood : undefined,
  }));
}

export function sanitizeStoryLog(rawLog?: unknown): StoryLogEntry[] {
  if (!Array.isArray(rawLog)) return [];
  return rawLog.map((item) => ({
    id: typeof item?.id === "string" ? item.id : newId(),
    timestamp: finiteNumber(item?.timestamp, Date.now()),
    text: typeof item?.text === "string" ? item.text : "",
  }));
}

export function sanitizeExtractedFacts(rawFacts?: unknown): ExtractedFact[] {
  if (!Array.isArray(rawFacts)) return [];
  return rawFacts.map((item) => ({
    id: typeof item?.id === "string" ? item.id : newId(),
    keys: Array.isArray(item?.keys) ? item.keys.filter((k: unknown) => typeof k === "string") : ["Заметка"],
    content: typeof item?.content === "string" ? item.content : "",
    createdAt: finiteNumber(item?.createdAt, Date.now()),
    isPinned: Boolean(item?.isPinned),
  }));
}

/**
 * Альтернативные приветствия карточки: только непустые строки, без дублей и
 * без повтора основного приветствия — иначе в свайпах появится клон реплики.
 */
export function sanitizeAlternateGreetings(
  raw?: unknown,
  firstMessage?: string
): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;

  const main = (firstMessage ?? "").trim();
  const seen = new Set<string>(main ? [main] : []);
  const out: string[] = [];

  for (const value of raw) {
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }

  return out.length > 0 ? out : undefined;
}

export function sanitizeCharacter(raw: Partial<Character>): Character {
  return {
    ...sanitizeCharacterDraft(raw),
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id : newId(),
    createdAt: finiteNumber(raw?.createdAt, Date.now()),
  };
}

function sanitizeCharacterDraft(raw: Partial<Character>): Omit<Character, "id" | "createdAt"> {
  const blueprintV2 = sanitizeStoredBlueprint(
    (raw as { blueprintV2?: unknown })?.blueprintV2
  );
  const displayName = normalizeCharacterDisplayName(raw?.displayName);
  const scenarioMemberKey = optionalString(raw?.scenarioMemberKey)?.trim();

  return {
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name : "Безымянный",
    ...(displayName ? { displayName } : {}),
    publicSummary: optionalString(raw?.publicSummary),
    isScenarioScoped: optionalBoolean(raw?.isScenarioScoped),
    scenarioId: optionalString(raw?.scenarioId)?.trim() || undefined,
    ...(scenarioMemberKey ? { scenarioMemberKey } : {}),
    defaultPersonaId:
      typeof raw?.defaultPersonaId === "string" ? raw.defaultPersonaId : undefined,
    avatarUrl: typeof raw?.avatarUrl === "string" ? raw.avatarUrl : "",
    wallpaperUrl: typeof raw?.wallpaperUrl === "string" ? raw.wallpaperUrl : undefined,
    tagline: typeof raw?.tagline === "string" ? raw.tagline : "",
    genre: typeof raw?.genre === "string" ? raw.genre : undefined,
    tags: Array.isArray(raw?.tags) ? raw.tags.filter((t): t is string => typeof t === "string") : [],
    isFavorite: Boolean(raw?.isFavorite),
    isPinned: Boolean(raw?.isPinned),
    originTag: typeof raw?.originTag === "string" ? raw.originTag : undefined,
    firstImpression: typeof raw?.firstImpression === "string" ? raw.firstImpression : undefined,
    startingPoint: typeof raw?.startingPoint === "string" ? raw.startingPoint : undefined,
    age: typeof raw?.age === "string" ? raw.age : undefined,
    summaryQuote: typeof raw?.summaryQuote === "string" ? raw.summaryQuote : undefined,
    description: typeof raw?.description === "string" ? raw.description : "",
    personality: typeof raw?.personality === "string" ? raw.personality : "",
    scenario: typeof raw?.scenario === "string" ? raw.scenario : "",
    systemPrompt: typeof raw?.systemPrompt === "string" ? raw.systemPrompt : "",
    firstMessage: typeof raw?.firstMessage === "string" ? raw.firstMessage : "*Смотрит на тебя в тишине...*",
    alternateGreetings: sanitizeAlternateGreetings(
      raw?.alternateGreetings,
      typeof raw?.firstMessage === "string" ? raw.firstMessage : undefined
    ),
    initialStats: sanitizeStats(raw?.initialStats),
    lorebook: sanitizeLorebook(raw?.lorebook),
    // Character DNA (V2): blueprint сохраняется как опциональное поле;
    // у старых и V1-персонажей его нет, и это нормально.
    ...(typeof raw?.generatorVersion === "number"
      ? { generatorVersion: raw.generatorVersion }
      : {}),
    ...(blueprintV2 ? { blueprintV2 } : {}),
  };
}

/** Участники групповой сцены: строки, без пустых, без дублей и без основного персонажа. */
export function sanitizeCharacterIds(rawIds: unknown, mainId?: string): string[] {
  if (!Array.isArray(rawIds)) return [];

  const seen = new Set<string>();
  const ids: string[] = [];

  for (const value of rawIds) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || id === mainId || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  return ids;
}

/** Шкалы отношений участников групповой сцены (по id персонажа). */
export function sanitizeParticipantStats(
  rawStats?: unknown
): Record<string, RelationshipStats> {
  if (!rawStats || typeof rawStats !== "object" || Array.isArray(rawStats)) {
    return {};
  }

  const result: Record<string, RelationshipStats> = {};

  for (const [id, value] of Object.entries(rawStats as Record<string, unknown>)) {
    const key = id.trim();
    if (!key) continue;
    result[key] = sanitizeStats(value as Partial<RelationshipStats>);
  }

  return result;
}

/**
 * Кто сейчас в сцене. `undefined` означает «присутствуют все из состава» —
 * так работают одиночные ветки и старые записи.
 */
export function sanitizeActiveCharacterIds(
  rawIds: unknown,
  castIds: string[],
  mainId?: string
): string[] | undefined {
  if (!Array.isArray(rawIds)) return undefined;

  const allowed = new Set(castIds);
  if (mainId) allowed.add(mainId);

  const seen = new Set<string>();
  const ids: string[] = [];

  for (const value of rawIds) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || !allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  // Пустой список означал бы сцену без единого героя — считаем, что все на месте.
  return ids.length > 0 ? ids : undefined;
}

/** Причины отсутствия: id персонажа → короткая фраза («ушёл в гараж»). */
export function sanitizeAbsentReasons(raw?: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

  const result: Record<string, string> = {};

  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = id.trim();
    if (!key || typeof value !== "string") continue;
    const text = value.trim();
    if (!text) continue;
    result[key] = text.slice(0, 120);
  }

  return result;
}

/**
 * Личная память участников сцены: записи только для актуального состава
 * (лидер + участники), заметки и намерения — по лимитам. Указатели на
 * сообщения не проверяются здесь на существование (история загружается
 * отдельно) — их перемоткобезопасность разруливается на этапе проверок.
 */
export function sanitizeParticipantMemory(
  raw: unknown,
  castIds?: string[]
): Record<string, ParticipantMemory> {
  const result: Record<string, ParticipantMemory> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;

  const allowed = castIds && castIds.length > 0 ? new Set(castIds) : null;

  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = id.trim();
    if (!key || !value || typeof value !== "object" || Array.isArray(value)) continue;
    if (allowed && !allowed.has(key)) continue;

    const entry = value as Partial<ParticipantMemory>;

    const intention = sanitizeIntention(entry.intention);

    result[key] = {
      characterId: key,
      privateNotes: sanitizePrivateNotes(entry.privateNotes),
      intention,
      lastExtractedMessageId:
        typeof entry.lastExtractedMessageId === "string" && entry.lastExtractedMessageId
          ? entry.lastExtractedMessageId
          : null,
      absentSinceMessageId:
        typeof entry.absentSinceMessageId === "string" && entry.absentSinceMessageId
          ? entry.absentSinceMessageId
          : null,
      ticksSinceLastSignificant: Math.max(
        0,
        Math.round(finiteNumber(entry.ticksSinceLastSignificant, 0))
      ),
      significantSinceLastContact: Math.max(
        0,
        Math.round(finiteNumber(entry.significantSinceLastContact, 0))
      ),
      lastTickAtMessageId:
        typeof entry.lastTickAtMessageId === "string" && entry.lastTickAtMessageId
          ? entry.lastTickAtMessageId
          : null,
    };
  }

  return result;
}

/** Взаимоотношения внутри группы: «кто» → «о ком» → «что думает». */
export function sanitizeSceneRelations(raw?: unknown): SceneRelation[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((item) => item && typeof item === "object")
    .map((item: any) => ({
      id: typeof item?.id === "string" && item.id.trim() ? item.id : newId(),
      from: typeof item?.from === "string" ? item.from.trim() : "",
      to: typeof item?.to === "string" && item.to.trim() ? item.to.trim() : undefined,
      text: typeof item?.text === "string" ? item.text.trim().slice(0, 400) : "",
      updatedAt: item?.updatedAt ? finiteNumber(item.updatedAt, 0) || undefined : undefined,
      visibility: sanitizeRelationVisibility(item.visibility),
    }))
    .filter((item) => item.from && item.text);
}

function sanitizeRelationVisibility(value: unknown): SceneRelation["visibility"] {
  return value === "mutual" || value === "private_to_from" ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function optionalTurn(value: unknown): number | undefined {
  const turn = optionalNumber(value);
  return turn !== undefined && turn >= 0 ? Math.floor(turn) : undefined;
}

function textList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    : [];
}

function objectList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

const FACT_CATEGORIES: readonly KnowledgeFactCategory[] = [
  "world_fact", "backstory", "personal_secret", "shared_secret", "hidden_truth",
  "player_blindspot", "false_lead",
];
const THREAD_KINDS: readonly WorldThread["kind"][] = [
  "external_threat", "independent_plotline", "false_lead", "ambient",
];

function sanitizeScenarioBible(raw: unknown): ScenarioBible | undefined {
  if (!isRecord(raw) || raw.version !== 1) return undefined;
  const world = isRecord(raw.world) ? raw.world : {};
  const rules = isRecord(raw.rules) ? raw.rules : {};
  const settings = isRecord(raw.recommendedSettings) ? raw.recommendedSettings : undefined;

  const knowledgeFacts = objectList(raw.knowledgeFacts).flatMap((fact): KnowledgeFact[] => {
    const id = optionalString(fact.id)?.trim();
    const category = FACT_CATEGORIES.find((value) => value === fact.category);
    if (!id || !category || typeof fact.truth !== "string") return [];
    return [{
      id,
      category,
      holderIds: sanitizeCharacterIds(fact.holderIds),
      hiddenFromIds: sanitizeCharacterIds(fact.hiddenFromIds),
      truth: fact.truth,
      observableClue: optionalString(fact.observableClue),
      revealCondition: optionalString(fact.revealCondition),
      triggerKeys: Array.isArray(fact.triggerKeys) ? textList(fact.triggerKeys) : undefined,
    }];
  });

  const worldThreads = objectList(raw.worldThreads).flatMap((thread): WorldThread[] => {
    const id = optionalString(thread.id)?.trim();
    const kind = THREAD_KINDS.find((value) => value === thread.kind);
    if (!id || !kind || typeof thread.truth !== "string") return [];
    return [{
      id,
      title: optionalString(thread.title) ?? "",
      kind,
      truth: thread.truth,
      minTurn: optionalTurn(thread.minTurn),
      surfaceClues: objectList(thread.surfaceClues).flatMap((clue) => {
        const clueId = optionalString(clue.id)?.trim();
        return clueId && typeof clue.text === "string" ? [{
          id: clueId,
          text: clue.text,
          triggerKeys: Array.isArray(clue.triggerKeys) ? textList(clue.triggerKeys) : undefined,
        }] : [];
      }),
    }];
  });

  return {
    version: 1,
    title: optionalString(raw.title) ?? "",
    world: {
      compass: optionalString(world.compass) ?? "",
      visiblePremise: optionalString(world.visiblePremise) ?? "",
      playerStartingState: optionalString(world.playerStartingState),
      weatherAndAtmosphere: optionalString(world.weatherAndAtmosphere),
      locationNames: textList(world.locationNames),
    },
    worldLorebook: sanitizeLorebook(raw.worldLorebook),
    rules: {
      toneAndSpeech: textList(rules.toneAndSpeech),
      pacingAndReveal: textList(rules.pacingAndReveal),
      safetyAndRealism: textList(rules.safetyAndRealism),
      romanceRules: Array.isArray(rules.romanceRules) ? textList(rules.romanceRules) : undefined,
      nonLinearityRules: Array.isArray(rules.nonLinearityRules) ? textList(rules.nonLinearityRules) : undefined,
      overrideDefaultPacing: optionalBoolean(rules.overrideDefaultPacing),
    },
    knowledgeFacts,
    worldThreads,
    recommendedSettings: settings && {
      mysteryMode: optionalBoolean(settings.mysteryMode),
      hideNarrativeMeta: optionalBoolean(settings.hideNarrativeMeta),
      liveScene: optionalBoolean(settings.liveScene),
      strictPresenceFilter: optionalBoolean(settings.strictPresenceFilter),
      realisticPacing: optionalBoolean(settings.realisticPacing),
      suspenseMode: optionalBoolean(settings.suspenseMode),
    },
  };
}

function sanitizeFactState(raw: unknown): ChatSession["factState"] {
  if (!isRecord(raw)) return undefined;
  const entries = Object.entries(raw).flatMap(([key, value]): [string, KnowledgeFactRuntimeState][] => {
    const id = key.trim();
    if (!id || !isRecord(value)) return [];
    const { status } = value;
    if (status !== "hidden" && status !== "partially_surfaced" && status !== "revealed") return [];
    return [[id, {
      knownByIds: sanitizeCharacterIds(value.knownByIds),
      status,
      updatedAt: optionalNumber(value.updatedAt),
    }]];
  });
  return Object.fromEntries(entries);
}

export function sanitizeScenarioTemplate(raw: unknown): ScenarioTemplate | undefined {
  if (!isRecord(raw) || (raw.mode !== "single" && raw.mode !== "group")) return undefined;
  const bible = sanitizeScenarioBible(raw.bible);
  if (!bible) return undefined;
  const now = Date.now();
  const source = isRecord(raw.rawSource) ? raw.rawSource : undefined;

  return {
    id: optionalString(raw.id)?.trim() || newId(),
    title: optionalString(raw.title) ?? bible.title,
    tagline: optionalString(raw.tagline),
    genre: optionalString(raw.genre),
    tags: Array.isArray(raw.tags) ? textList(raw.tags) : undefined,
    mode: raw.mode,
    safeSummary: optionalString(raw.safeSummary) ?? "",
    opening: optionalString(raw.opening) ?? "",
    cast: objectList(raw.cast).flatMap((member) => {
      const key = optionalString(member.key)?.trim();
      if (!key || !isRecord(member.character)) return [];
      return [{ key, character: sanitizeCharacterDraft(member.character) }];
    }),
    relations: objectList(raw.relations).flatMap((relation) => {
      const fromKey = optionalString(relation.fromKey)?.trim();
      if (!fromKey || typeof relation.text !== "string" || !relation.text.trim()) return [];
      return [{
        fromKey,
        toKey: optionalString(relation.toKey)?.trim() || undefined,
        text: relation.text,
        visibility: sanitizeRelationVisibility(relation.visibility),
      }];
    }),
    bible,
    rawSource: source && typeof source.text === "string" && typeof source.sourceHash === "string"
      ? {
          filename: optionalString(source.filename),
          sourceHash: source.sourceHash,
          text: source.text,
          importedAt: finiteNumber(source.importedAt, now),
        }
      : undefined,
    createdAt: finiteNumber(raw.createdAt, now),
    updatedAt: finiteNumber(raw.updatedAt, now),
  };
}

function sanitizeChronicleEntries(raw: unknown): ChronicleEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const entries = new Map<string, ChronicleEntry>();
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.text !== "string" || (!entry.text.trim() && entry.manual !== true)) continue;
    const id = optionalString(entry.id)?.trim() || newId();
    if (entries.has(id)) continue;
    entries.set(id, {
      id,
      text: entry.text.trim(),
      ...(entry.manual === true ? { manual: true } : {}),
      presentCharacterIds: entry.presentCharacterIds === undefined
        ? undefined
        : sanitizeCharacterIds(entry.presentCharacterIds),
      fromMessageId: optionalString(entry.fromMessageId)?.trim() || undefined,
      toMessageId: optionalString(entry.toMessageId)?.trim() || undefined,
      createdAt: finiteNumber(entry.createdAt, Date.now()),
    });
  }
  return [...entries.values()];
}

export function sanitizeSession(raw: Partial<ChatSession>): ChatSession {
  const validModes: ThoughtMode[] = ["censor", "counterpoint", "stream", "tactical", "instinct"];
  const rawMode = (raw as any)?.thoughtMode;
  const thoughtMode: ThoughtMode = validModes.includes(rawMode) ? rawMode : "censor";
  const castIds = sanitizeCharacterIds(raw?.characterIds, raw?.characterId);

  return {
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id : newId(),
    scenarioId: optionalString(raw?.scenarioId)?.trim() || undefined,
    ...(raw?.hiddenFromChatList === true ? { hiddenFromChatList: true } : {}),
    scenarioBible: sanitizeScenarioBible(raw?.scenarioBible),
    factState: sanitizeFactState(raw?.factState),
    firedClueIds: Array.isArray(raw?.firedClueIds) ? sanitizeCharacterIds(raw.firedClueIds) : undefined,
    lastWorldClueTurn: optionalTurn(raw?.lastWorldClueTurn),
    strictPresenceFilter: optionalBoolean(raw?.strictPresenceFilter),
    characterId: typeof raw?.characterId === "string" ? raw.characterId : "",
    personaId: typeof raw?.personaId === "string" ? raw.personaId : undefined,
    characterIds: castIds,
    isGroup: Boolean(raw?.isGroup) || castIds.length > 0,
    activeCharacterIds: sanitizeActiveCharacterIds(
      raw?.activeCharacterIds,
      castIds,
      raw?.characterId
    ),
    absentReasons: sanitizeAbsentReasons(raw?.absentReasons),
    relations: sanitizeSceneRelations(raw?.relations),
    liveScene: raw?.liveScene !== false,
    participantStats: sanitizeParticipantStats(raw?.participantStats),
    participantMemory: sanitizeParticipantMemory(raw?.participantMemory, [
      ...(typeof raw?.characterId === "string" && raw.characterId
        ? [raw.characterId]
        : []),
      ...castIds,
    ]),
    offscreenLifeEnabled: raw?.offscreenLifeEnabled !== false,
    offscreenTickInterval:
      typeof raw?.offscreenTickInterval === "number" &&
      Number.isFinite(raw.offscreenTickInterval)
        ? Math.min(20, Math.max(4, Math.round(raw.offscreenTickInterval)))
        : undefined,
    memoryExtractedCount: Math.max(
      0,
      Math.round(finiteNumber(raw?.memoryExtractedCount, 0))
    ),
    title: typeof raw?.title === "string" && raw.title.trim() ? raw.title : "Новая ветка",
    summary: typeof raw?.summary === "string" ? raw.summary : "",
    ...(isRecord(raw.manualSynopsis) ? { manualSynopsis: sanitizeChronicleEntries([{ ...raw.manualSynopsis, manual: true }])?.[0] } : {}),
    chronicleEntries: sanitizeChronicleEntries(raw?.chronicleEntries),
    storyLog: sanitizeStoryLog(raw?.storyLog),
    directorNotes: typeof raw?.directorNotes === "string" ? raw.directorNotes : "",
    wallpaperUrl: typeof raw?.wallpaperUrl === "string" ? raw.wallpaperUrl : undefined,
    wallpaperDim: finiteNumber(raw?.wallpaperDim, 0.55),
    wallpaperBlur: finiteNumber(raw?.wallpaperBlur, 0),
    dynamicEvents: Boolean(raw?.dynamicEvents),
    suspenseMode: Boolean(raw?.suspenseMode),
    mysteryMode: Boolean(raw?.mysteryMode),
    hideNarrativeMeta: typeof raw?.hideNarrativeMeta === "boolean" ? raw.hideNarrativeMeta : undefined,
    secretJournal: sanitizeSecretJournal(raw?.secretJournal),
    naturalSpeech: Boolean(raw?.naturalSpeech),
    showRelationshipToasts: raw?.showRelationshipToasts !== false,
    realisticPacing: raw?.realisticPacing !== false,
    novelMode: Boolean(raw?.novelMode),
    thoughtMode,
    diary: sanitizeDiary(raw?.diary),
    extractedFacts: sanitizeExtractedFacts(raw?.extractedFacts),
    currentStats: sanitizeStats(raw?.currentStats),
    isPinned: Boolean(raw?.isPinned),
    pinOrder: finiteNumber(raw?.pinOrder, 0),
    createdAt: finiteNumber(raw?.createdAt, Date.now()),
    updatedAt: finiteNumber(raw?.updatedAt, Date.now()),
  };
}

/**
 * Удаляет ссылки личной памяти на сообщения, которых нет в актуальной
 * истории (перемотка/импорт). Индексы намеренно не используются: после
 * обрезки указатель либо остаётся стабильным id, либо безопасно обнуляется.
 */
export function sanitizeParticipantMemoryPointers(
  session: ChatSession,
  messages: Message[]
): ChatSession {
  if (!session.participantMemory) return session;

  const ids = new Set(messages.map((message) => message.id));
  const participantMemory = Object.fromEntries(
    Object.entries(session.participantMemory).map(([characterId, memory]) => [
      characterId,
      {
        ...memory,
        intention: memory.intention
          ? {
              ...memory.intention,
              createdAtMessageId:
                memory.intention.createdAtMessageId &&
                ids.has(memory.intention.createdAtMessageId)
                  ? memory.intention.createdAtMessageId
                  : "",
            }
          : null,
        lastExtractedMessageId:
          memory.lastExtractedMessageId && ids.has(memory.lastExtractedMessageId)
            ? memory.lastExtractedMessageId
            : null,
        absentSinceMessageId:
          memory.absentSinceMessageId && ids.has(memory.absentSinceMessageId)
            ? memory.absentSinceMessageId
            : null,
        lastTickAtMessageId:
          memory.lastTickAtMessageId && ids.has(memory.lastTickAtMessageId)
            ? memory.lastTickAtMessageId
            : null,
      },
    ])
  );

  return { ...session, participantMemory };
}

/** Тайный журнал: записи без текста отбрасываем, длину режем. */
export function sanitizeSecretJournal(raw: unknown): SecretEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any): SecretEntry | null => {
      const text = typeof item?.text === "string" ? item.text.trim().slice(0, 2000) : "";
      if (!text) return null;
      return {
        id: typeof item?.id === "string" && item.id.trim() ? item.id : newId(),
        text,
        sourceMessageId:
          typeof item?.sourceMessageId === "string" ? item.sourceMessageId : undefined,
        createdAt: finiteNumber(item?.createdAt, Date.now()),
      };
    })
    .filter((item): item is SecretEntry => item !== null);
}

export function sanitizeMessage(raw: any): Message {
  let swipes: string[] = ["..."];
  if (Array.isArray(raw?.swipes) && raw.swipes.length > 0) {
    swipes = raw.swipes.map((s: unknown) => String(s ?? ""));
  } else if (typeof raw?.content === "string") {
    swipes = [raw.content];
  } else if (typeof raw?.text === "string") {
    swipes = [raw.text];
  }

  const sender: Message["sender"] =
    raw?.sender === "user" || raw?.sender === "assistant" || raw?.sender === "system"
      ? raw.sender
      : "assistant";

  return {
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id : newId(),
    sessionId: typeof raw?.sessionId === "string" ? raw.sessionId : "",
    characterId: typeof raw?.characterId === "string" && raw.characterId.trim()
      ? raw.characterId
      : undefined,
    characterName: typeof raw?.characterName === "string" && raw.characterName.trim()
      ? raw.characterName
      : undefined,
    addressedTo:
      typeof raw?.addressedTo === "string" && raw.addressedTo.trim()
        ? raw.addressedTo
        : undefined,
    targetCharacterId:
      typeof raw?.targetCharacterId === "string" && raw.targetCharacterId.trim()
        ? raw.targetCharacterId
        : typeof raw?.addressedTo === "string" && raw.addressedTo.trim()
          ? raw.addressedTo
          : undefined,
    presentCharacterIds: Array.isArray(raw?.presentCharacterIds)
      ? raw.presentCharacterIds.filter(
          (id: unknown): id is string => typeof id === "string" && id.trim().length > 0
        )
      : undefined,
    remoteKind:
      raw?.remoteKind === "sms" ||
      raw?.remoteKind === "call_missed" ||
      raw?.remoteKind === "social_post" ||
      raw?.remoteKind === "message"
        ? raw.remoteKind
        : undefined,
    isLiveSceneEcho: Boolean(raw?.isLiveSceneEcho),
    isRemoteReply: Boolean(raw?.isRemoteReply),
    channel:
      raw?.channel === "secret" || raw?.channel === "scene"
        ? raw.channel
        : undefined,
    authoredBy:
      raw?.authoredBy === "narrator" || raw?.authoredBy === "player"
        ? raw.authoredBy
        : undefined,
    sender,
    swipes,
    fate: sender === "user" && Number.isInteger(raw?.fate?.roll) &&
      raw.fate.roll >= 1 && raw.fate.roll <= 20
      ? { roll: raw.fate.roll, revealed: raw.fate.revealed === true }
      : undefined,
    currentSwipeIndex: typeof raw?.currentSwipeIndex === "number"
      ? Math.max(0, Math.min(raw.currentSwipeIndex, swipes.length - 1))
      : 0,
    innerThought: typeof raw?.innerThought === "string" ? raw.innerThought : undefined,
    statsSnapshot: raw?.statsSnapshot ? sanitizeStats(raw.statsSnapshot) : undefined,
    statsDelta: sanitizeStatsDelta(raw?.statsDelta),
    imageUrl: typeof raw?.imageUrl === "string" ? raw.imageUrl : undefined,
    timestamp: finiteNumber(raw?.timestamp, Date.now()),
  };
}

export interface BackupBundle {
  version: 2;
  appName: "NOCTURNE";
  exportedAt: number;
  characters: Character[];
  sessions: ChatSession[];
  messages: Message[];
  kv: KVRecord[];
  scenarios?: ScenarioTemplate[];
  /** API-ключи, зашифрованные паролем. Нет пароля при экспорте — нет и поля. */
  secrets?: EncryptedSecrets;
}

const API_CONFIG_KEY = "apiConfig";
const API_PRESETS_KEY = "apiPresets";

/**
 * Отделяет API-ключи от остальных настроек: в `kv` ключи заменяются пустой
 * строкой, а сами ключи возвращаются отдельно — для шифрования.
 */
function splitSecrets(kv: KVRecord[]): { kv: KVRecord[]; secrets: BackupSecrets } {
  const secrets: BackupSecrets = { apiKey: "", presets: {} };

  const stripped = kv.map((record) => {
    if (record.key === API_CONFIG_KEY && record.value && typeof record.value === "object") {
      const config = record.value as ApiConfig;
      secrets.apiKey = typeof config.apiKey === "string" ? config.apiKey : "";
      return { ...record, value: { ...config, apiKey: "" } };
    }

    if (record.key === API_PRESETS_KEY && Array.isArray(record.value)) {
      const presets = (record.value as ApiPreset[]).map((preset) => {
        const key = preset?.config?.apiKey;
        if (preset?.id && typeof key === "string" && key) secrets.presets[preset.id] = key;
        return preset?.config ? { ...preset, config: { ...preset.config, apiKey: "" } } : preset;
      });
      return { ...record, value: presets };
    }

    return record;
  });

  return { kv: stripped, secrets };
}

/** Возвращает ключи в настройки. Пустой источник не затирает уже имеющееся. */
function applySecrets(kv: KVRecord[], secrets: BackupSecrets): KVRecord[] {
  return kv.map((record) => {
    if (record.key === API_CONFIG_KEY && record.value && typeof record.value === "object") {
      const config = record.value as ApiConfig;
      return { ...record, value: { ...config, apiKey: config.apiKey || secrets.apiKey || "" } };
    }

    if (record.key === API_PRESETS_KEY && Array.isArray(record.value)) {
      const presets = (record.value as ApiPreset[]).map((preset) =>
        preset?.config
          ? {
              ...preset,
              config: {
                ...preset.config,
                apiKey: preset.config.apiKey || secrets.presets[preset.id] || "",
              },
            }
          : preset
      );
      return { ...record, value: presets };
    }

    return record;
  });
}

/**
 * Резервная копия. API-ключи в файл открытым текстом не попадают никогда:
 * с паролем они шифруются и переезжают вместе с копией, без пароля — не
 * сохраняются вовсе.
 */
export async function exportBackup(
  options: { passphrase?: string } = {}
): Promise<BackupBundle> {
  const [characters, sessions, messages, rawKv, scenarios] = await db.transaction(
    "r", [db.characters, db.sessions, db.messages, db.kv, db.scenarios], () =>
      Promise.all([
        db.characters.toArray(),
        db.sessions.toArray(),
        db.messages.toArray(),
        db.kv.toArray(),
        db.scenarios.toArray(),
      ])
  );

  const { kv, secrets } = splitSecrets(rawKv);
  const hasSecrets = Boolean(secrets.apiKey) || Object.keys(secrets.presets).length > 0;

  const bundle: BackupBundle = {
    version: 2,
    appName: "NOCTURNE",
    exportedAt: Date.now(),
    characters,
    sessions,
    messages,
    kv,
    scenarios,
  };

  if (options.passphrase && hasSecrets) {
    bundle.secrets = await encryptSecrets(secrets, options.passphrase);
  }

  return bundle;
}

/**
 * Восстановление из копии. `secrets` — уже расшифрованные ключи; без них
 * текущие ключи на этом устройстве сохраняются, чтобы импорт без пароля не
 * оставлял приложение без подключения.
 */
export async function importBackup(
  rawBundle: any,
  options: { secrets?: BackupSecrets } = {}
): Promise<void> {
  if (!rawBundle || typeof rawBundle !== "object") {
    throw new Error("Некорректный формат файла бэкапа: файл не является объектом.");
  }

  if (!Array.isArray(rawBundle.characters) || !Array.isArray(rawBundle.sessions) || !Array.isArray(rawBundle.messages)) {
    throw new Error("Файл бэкапа повреждён: отсутствуют списки персонажей, сессий или сообщений.");
  }

  const sanitizedCharacters = rawBundle.characters.map(sanitizeCharacter);
  const sanitizedMessages = rawBundle.messages.map(sanitizeMessage);
  const sanitizedSessions = rawBundle.sessions
    .map(sanitizeSession)
    .map((session: ChatSession) => {
      const messages = sanitizedMessages.filter((message: Message) => message.sessionId === session.id);
      const restored = sanitizeParticipantMemoryPointers(session, messages);
      const manual = getManualSynopsis(restored);
      if (manual) {
        const chronicleEntries = chronicleThroughMessages((restored.chronicleEntries ?? []).filter((entry) => !entry.manual), messages);
        return { ...restored, manualSynopsis: manual, chronicleEntries, summary: getSynopsisText({ manualSynopsis: manual, chronicleEntries }) };
      }
      if (!restored.chronicleEntries?.length) return restored;
      const entries = chronicleThroughMessages(restored.chronicleEntries, messages);
      return entries.length === restored.chronicleEntries.length
        ? restored
        : { ...restored, chronicleEntries: entries, summary: joinChronicleEntries(entries) };
    });
  const scenarios: unknown = rawBundle.scenarios;
  if (scenarios !== undefined && !Array.isArray(scenarios)) {
    throw new Error("Файл бэкапа повреждён: ожидался список сценариев.");
  }
  const sanitizedScenarios = (scenarios ?? []).map((raw: unknown) => {
    const scenario = sanitizeScenarioTemplate(raw);
    if (!scenario) throw new Error("Файл бэкапа содержит сценарий с неподдерживаемой структурой.");
    return scenario;
  });
  const bundleKv: KVRecord[] = Array.isArray(rawBundle.kv) ? rawBundle.kv : [];
  const localSecrets = splitSecrets(await db.kv.toArray()).secrets;
  const sanitizedKv = applySecrets(bundleKv, options.secrets ?? localSecrets);

  await db.transaction("rw", [db.characters, db.sessions, db.messages, db.kv, db.scenarios], async () => {
    await Promise.all([
      db.characters.clear(),
      db.sessions.clear(),
      db.messages.clear(),
      db.kv.clear(),
      db.scenarios.clear(),
    ]);

    if (sanitizedCharacters.length > 0) await db.characters.bulkAdd(sanitizedCharacters);
    if (sanitizedSessions.length > 0) await db.sessions.bulkAdd(sanitizedSessions);
    if (sanitizedMessages.length > 0) await db.messages.bulkAdd(sanitizedMessages);
    if (sanitizedKv.length > 0) await db.kv.bulkAdd(sanitizedKv);
    if (sanitizedScenarios.length > 0) await db.scenarios.bulkAdd(sanitizedScenarios);
  });
}

export async function wipeAllData(): Promise<void> {
  await db.transaction("rw", [db.characters, db.sessions, db.messages, db.kv, db.scenarios], async () => {
    await Promise.all([
      db.characters.clear(),
      db.sessions.clear(),
      db.messages.clear(),
      db.kv.clear(),
      db.scenarios.clear(),
    ]);
  });
}

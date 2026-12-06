# NOCTURNE · Техническая спецификация рефакторинга (Scenario Bible, Epistemic Layers, KV-Cache & Story Import V2)

Основание: аудит `RP_ARCHITECTURE_AUDIT.md`.
Цель: внедрить полноценную поддержку сложных сценарных историй с изолированными знаниями персонажей, общим мировым лорбуком, вкладкой «Сценарии», многопроходным импортом `.txt`/`.md` и рабочим KV-кэшированием (Gemini и DeepSeek через `polza.ai` / `ru-openrouter` и совместимые шлюзы), не ломая существующие 1-на-1 карточки, старые групповые чаты и бэкапы.

---

## ГЛОБАЛЬНЫЕ ИНВАРИАНТЫ (ОБЯЗАТЕЛЬНЫ НА ВСЕХ ЭТАПАХ)

1. **Ноль дополнительных последовательных API-запросов на обычный ход RP.**
   - Количество запросов на ход игрока не увеличивается: 1 запрос при выбранном адресате или 1 мини-роутер + 1 ответ при автовыборе.
   - Не добавлять фоновые `worldTick` LLM-вызовы и не раздувать основной `META_PROTOCOL_INSTRUCTION` новыми тяжёлыми полями.
2. **100% обратная совместимость со старыми данными.**
   - Обычные 1-на-1 карточки, старые групповые сессии без `scenarioBible`, импорт Character Card V1–V3 и существующие `BackupBundle` v2 продолжают работать без потери данных и без изменения поведения по умолчанию.
   - Поля `undefined` и `false` в настройках сессии (`liveScene`, `offscreenLifeEnabled`, `realisticPacing`, `hideNarrativeMeta`, `mysteryMode`) сохраняют текущую семантику.
3. **Инвариант «Ноль спойлеров» в Mystery Mode.**
   - При `session.mysteryMode === true` ни один элемент UI (превью импорта, карточка сценария, панель режиссёра, инспектор промпта, экспорт истории) НЕ имеет права показывать тексты `KnowledgeFact.truth`, `worldThreads.truth`, скрытые мотивы и системные промпты. Допускаются только агрегированные счётчики и разбивка токенов.
4. **Изоляция каталога через `isScenarioScoped`.**
   - Персонажи, созданные из «Сценария», хранятся как стандартные записи `Character` в `db.characters` с флагом `isScenarioScoped: true` и `scenarioId`, чтобы сохранить 100% совместимость со всеми джоинами в `ChatView`, `groupScene`, `chatExport` и `db.ts`, но **скрываются** из основного списка `CharactersPage` (если пользователь явно не скопировал персонажа в общий каталог).
5. **Гейт приёмки каждого этапа:** `npx tsc --noEmit` и `npm test` (Vitest) должны проходить полностью без ошибок перед переходом к следующему этапу.

---

## ЭТАП 1. Модель данных, Dexie v2 (`scenarios`), санитайзеры и починка базовых багов

### Цель
Расширить типы данных и хранилище под `ScenarioTemplate` / `ScenarioBible` / `KnowledgeFact`, унифицировать перепривязку ID при клонировании и импорте, а также закрыть критические баги утечки тайн и локальной меты. Рантайм-поведение существующих чатов на этом этапе не меняется.

### Затрагиваемые файлы
- `src/types.ts`
- `src/db.ts`
- `src/services/metaParser.ts`
- `src/utils/sessionGraph.ts` *(новый файл)*
- `src/utils/chatExport.ts`
- `src/utils/characterExport.ts`
- `src/utils/sessionActions.ts`
- `src/utils/textDnaFile.ts`
- `src/components/chat/ChatView.tsx`
- `tests/` *(новые и обновлённые тесты)*

### Точные контракты и требования

#### 1.1. Новые типы в `src/types.ts`
Добавить без поломки существующих полей:

```ts
// В Character добавить опциональные поля:
export interface Character {
  // ...существующие поля...
  /** Короткий публичный фасад (1–2 предложения) для ростера других персонажей. Строго без тайн. */
  publicSummary?: string;
  /** Персонаж принадлежит конкретному сценарию и скрыт из общего каталога CharactersPage. */
  isScenarioScoped?: boolean;
  /** Ссылка на ScenarioTemplate.id, если персонаж создан из сценария. */
  scenarioId?: string;
}

// В SceneRelation добавить опциональную видимость:
export interface SceneRelation {
  id: string;
  from: string;
  to?: string;
  text: string;
  updatedAt?: number;
  /**
   * mutual (по умолчанию для совместимости) — видно участникам связи;
   * private_to_from — скрытое отношение/подозрение, видно ТОЛЬКО персонажу `from`.
   */
  visibility?: "mutual" | "private_to_from";
}

export type KnowledgeFactCategory =
  | "world_fact"
  | "backstory"
  | "personal_secret"
  | "shared_secret"
  | "hidden_truth"
  | "player_blindspot"
  | "false_lead";

export interface KnowledgeFact {
  /** Стабильный короткий ключ внутри сценария: "F1", "F2"... */
  id: string;
  category: KnowledgeFactCategory;
  /**
   * В шаблоне — логические ключи участников (или "player");
   * в сессии — реальные characterId (или "player").
   */
  holderIds: string[];
  hiddenFromIds: string[];
  /** Полная объективная правда (видна ТОЛЬКО владельцам и тем, кто узнал). */
  truth: string;
  /** Наблюдаемая снаружи деталь/след для не-владельцев (не из hiddenFromIds). */
  observableClue?: string;
  /** Условие раскрытия (видно только владельцам факта). */
  revealCondition?: string;
  /** Опциональные ключевые слова для ленивой активации (если не заданы — активно всегда для holder). */
  triggerKeys?: string[];
}

export interface KnowledgeFactRuntimeState {
  knownByIds: string[];
  status: "hidden" | "partially_surfaced" | "revealed";
  updatedAt?: number;
}

export interface WorldClue {
  id: string;
  /** Короткое наблюдаемое проявление среды (1–2 предложения), БЕЗ объяснения скрытой причины. */
  text: string;
  /** Опциональные ключевые слова контекста (локация/время суток), повышающие приоритет показа. */
  triggerKeys?: string[];
}

export interface WorldThread {
  id: string;
  title: string;
  kind: "external_threat" | "independent_plotline" | "false_lead" | "ambient";
  /** Скрытая правда линии (никогда не инжектится персонажам, скрыта в Mystery Mode). */
  truth: string;
  /** Наблюдаемые детали для детерминированного клиентского вброса (0 API-запросов). */
  surfaceClues: WorldClue[];
  /** Минимальное число ходов от старта перед первым срабатыванием. */
  minTurn?: number;
}

export interface ScenarioWorld {
  /** Компактный компас мира (3–5 строк: сеттинг, атмосфера, перечень названий локаций). */
  compass: string;
  /** Видимая всем завязка на старте (включая игрока). Строго без спойлеров. */
  visiblePremise: string;
  /** Видимое стартовое состояние игрока (например, частичная амнезия — без скрытых причин). */
  playerStartingState?: string;
  weatherAndAtmosphere?: string;
  locationNames: string[];
}

export interface ScenarioRules {
  toneAndSpeech: string[];
  pacingAndReveal: string[];
  safetyAndRealism: string[];
  romanceRules?: string[];
  nonLinearityRules?: string[];
  /** Если true — правила сценария заменяют дефолтные простыни Slow Burn / Natural Speech в system. */
  overrideDefaultPacing?: boolean;
}

export interface ScenarioBible {
  version: 1;
  title: string;
  /** Неизменяемый компактный мир и завязка (никогда не затирается session.summary). */
  world: ScenarioWorld;
  /** Ленивый мировой лорбук: полные описания локаций, эпизодические NPC, механики. */
  worldLorebook: LorebookEntry[];
  /** Единые правила сценария (живут в кэшируемом system). */
  rules: ScenarioRules;
  /** Граф знаний с машинным ACL. */
  knowledgeFacts: KnowledgeFact[];
  /** Внешние линии мира и независимые ветки. */
  worldThreads: WorldThread[];
  /** Рекомендуемые автонастройки при старте прохождения. */
  recommendedSettings?: {
    mysteryMode?: boolean;
    hideNarrativeMeta?: boolean;
    liveScene?: boolean;
    strictPresenceFilter?: boolean;
    realisticPacing?: boolean;
    suspenseMode?: boolean;
  };
}

/** Переиспользуемый шаблон сценария во вкладке «Сценарии». */
export interface ScenarioTemplate {
  id: string;
  title: string;
  tagline?: string;
  genre?: string;
  tags?: string[];
  mode: "single" | "group";
  /** Безопасное превью для карточки (без спойлеров). */
  safeSummary: string;
  /** Стартовый опенинг (дословный из исходника). */
  opening: string;
  /** Состав участников сценария (черновики с логическими key + пользовательскими аватарами). */
  cast: Array<{
    key: string;
    character: Omit<Character, "id" | "createdAt">;
  }>;
  /** Связи между участниками по логическим key. */
  relations: Array<{
    fromKey: string;
    toKey?: string;
    text: string;
    visibility?: "mutual" | "private_to_from";
  }>;
  bible: ScenarioBible;
  /** Исходный текст файла (никогда не отправляется в LLM во время игры). */
  rawSource?: {
    filename?: string;
    sourceHash: string;
    text: string;
    importedAt: number;
  };
  createdAt: number;
  updatedAt: number;
}

```

В `ChatSession` добавить опциональные поля:

* `scenarioId?: string;`
* `scenarioBible?: ScenarioBible;`
* `factState?: Record<string, KnowledgeFactRuntimeState>;`
* `firedClueIds?: string[];`
* `lastWorldClueTurn?: number;`
* `strictPresenceFilter?: boolean;`

В `SceneSessionPatch` добавить опциональные поля:

* `factStatePatch?: Record<string, Partial<KnowledgeFactRuntimeState>>;`
* `firedCluePatch?: { clueId: string; turnIndex: number };`

В `ApiConfig` добавить опциональное поле:

* `explicitCacheControl?: boolean;`

#### 1.2. Dexie v2 и санитайзеры (`src/db.ts`)

* Добавить `this.version(2).stores({ characters: "id, name, createdAt", sessions: "id, characterId, createdAt, updatedAt", messages: "id, sessionId, timestamp", kv: "key", scenarios: "id, title, createdAt, updatedAt" })`.
* Обновить `sanitizeCharacter`, `sanitizeSession`, `sanitizeScenarioTemplate` (новая функция) так, чтобы все новые поля сохранялись и нормализовались без потери данных.
* Обновить `BackupBundle` (добавить опциональное `scenarios?: ScenarioTemplate[]`), экспорт и транзакционный restore (старые бэкапы без `scenarios` обязаны восстанавливаться без ошибок).

#### 1.3. Единый `remapSessionGraph` (`src/utils/sessionGraph.ts`)

* Создать чистую функцию `remapSessionGraph(session, messages, { newSessionId, characterIdMap, messageIdMap })`, которая атомарно и согласованно перепривязывает:
* `session.id`, `session.characterId`, `session.characterIds`, `session.activeCharacterIds`, `session.absentReasons`;
* `session.participantStats`, `session.participantMemory` (ключи + `characterId` + `lastExtractedMessageId` + `absentSinceMessageId` + `lastTickAtMessageId` + `intention.createdAtMessageId`);
* `session.relations` (`from`, `to`);
* `session.secretJournal` (`sourceMessageId`);
* `session.scenarioBible.knowledgeFacts` (`holderIds`, `hiddenFromIds`) и `session.factState` (`knownByIds`);
* `messages`: `id`, `sessionId`, `characterId`, `addressedTo`, `targetCharacterId`, `presentCharacterIds`.


* Подключить `remapSessionGraph` в `saveImportedSession` (`chatExport.ts`), `cloneSession` (`sessionActions.ts`) и импорт архива персонажа (`characterExport.ts`).

#### 1.4. Исправление подтверждённых багов аудита

1. **Утечка тайн в ручную хронику (`ChatView.tsx`):** в `handleRefreshSummary` (для группы) и `handleRebuildChronicle` обязательно прогонять сообщения через `characterView` (и group remote/echo фильтры), чтобы `channel === "secret"` и `[[тайно: …]]` никогда не попадали в транскрипт хроники.
2. **Баг `tension="0"` в локальной мете (`src/services/metaParser.ts`):** в парсере локальных XML-тегов `<stats ... />` строка `"0"` (без знака) должна трактоваться как дельта `0` (без изменения текущего значения шкалы), а не как сброс показателя в абсолютный `0`. Явные знаковые значения (`"+2"`, `"-3"`) работают как дельты; положительные без знака (например, `"55"`) — сохранить текущую совместимость, либо задокументировать в тесте.
3. **Поддержка `.md` файлов (`src/utils/textDnaFile.ts`):** расширить `isTextDnaTextFile` для приёма `.txt` и `.md`.

### Обязательные тесты Этапа 1

* `tests/sessionGraph.test.ts`: проверка полного ремапа лидера, `participantMemory`, `relations`, `presentCharacterIds`, `secretJournal.sourceMessageId` и `knowledgeFacts` при импорте JSON-ветки с новым лидером и при клонировании.
* `tests/metaParser.test.ts`: проверка, что `<stats tension="0" trust="+2" .../>` сохраняет прежнее значение `tension` (не обнуляет).
* `tests/backup.test.ts`: проверка restore старого бэкапа без `scenarios` и нового бэкапа с `scenarios` + `scenarioBible`.
* `tests/secretChannel.test.ts` / `tests/memory.test.ts`: проверка, что `handleRefreshSummary` / `buildChronicleTranscript` вырезает тайные сообщения и `[[тайно: ...]]`.
* `tests/textDna.test.ts`: проверка приёма `.md` и `.txt` в `isTextDnaTextFile`.

### Критерий готовности Этапа 1

Dexie v2 открывается поверх v1 без потерь, все новые типы/санитайзеры работают, все 3 бага закрыты, `npx tsc --noEmit && npm test` зелёные.

---

## ЭТАП 2. Ремонт KV-кэша (polza.ai / ru-openrouter, Gemini + DeepSeek), телеметрия кэша и Инспектор токенов

### Цель

Добиться стабильного KV-кэширования префикса (цель: 70–85% cache hit на шагах внутри ступенчатого окна, включая переключение говорящих в групповом чате), добавить реальную телеметрию `cached_tokens` из API и безопасный просмотр разбивки токенов в `PromptInspectorModal`.

### Затрагиваемые файлы

* `src/services/groupScene.ts`
* `src/services/promptBuilder.ts`
* `src/services/apiClient.ts`
* `src/components/chat/ChatView.tsx`
* `src/components/chat/PromptInspectorModal.tsx`
* `src/components/settings/SettingsPage.tsx` (или `SettingsParts.tsx`)
* `tests/promptCache.test.ts`, `tests/apiClient.test.ts`, `tests/group.test.ts`

### Точные контракты и требования

#### 2.1. Побайтовая заморозка истории в групповых чатах (`groupScene.ts`)

* Изменить `buildAssistantLabeler` для групповых сцен: **все** assistant-реплики в истории группы (включая реплики текущего говорящего!) всегда имеют единый стабильный префикс `${name}: ${content}`.
* Это гарантирует, что массив `historyTurns` остаётся побайтово идентичным при переключении `Полина → Даша → Полина`.
* В инструкции говорящего явно указать: *«В истории все реплики подписаны именами для ясности; свой новый ответ пиши сразу текстом отыгрыша, БЕЗ префикса своего имени»*.

#### 2.2. Пересборка слоёв `buildPromptParts` ради стабильного префикса (`promptBuilder.ts`)

* **Для группового чата (`isGroupPrompt === true`):**
* `system` (строго неизменяемый между ходами и между говорящими):
1. META-протокол (в локальном варианте заменить `${character.name}` на нейтральное `персонажа`, чтобы префикс не менялся между говорящими).
2. Базовые правила форматирования (без OOC-переключения внутри `system`!).
3. Общие правила групповой сцены (роль-агностичные: полифония, запрет писать за игрока и за других, правило `liveScene` если включено).
4. Если есть `session.scenarioBible`: компактный компас мира, видимая завязка и `rules` сценария. Иначе: `Slow Burn 2.0`, `Natural Speech`, `Suspense`/`DynamicEvents`.
5. Профиль игрока (`UserProfile`).
6. `NARRATIVE_POV_INSTRUCTION` (если `hideNarrativeMeta`).


* `turnContext` (эфемерный хвост ПОСЛЕ истории — всё, что меняется между ходами или между говорящими):
1. **Блок текущего говорящего:** роль (`Ты отыгрываешь ТОЛЬКО ${character.name}`), `description`, `personality`, `scenario`, `systemPrompt` говорящего.
2. Список остальных присутствующих (`others` через безопасный `briefCharacter`).
3. Присутствие (`absent`), связи (`relations`), личная память (`personalMemory`).
4. `session.summary` (нейтральная хроника — вынесена из `system`, чтобы её обновление каждые 8 ходов не сбрасывало кэш `system` и начала истории!).
5. Активированный lorebook (личный + мировой на Этапе 3).
6. Шкалы отношений, `directorNotes`, директива скрытой мысли, `secretJournal`.
7. Если `isOocTurn === true`: `OOC_TURN_INSTRUCTION` ставится сюда, в хвост (а НЕ в 0-й байт `system`!).
8. `turnDirective` / `addresseeHint`.




* **Для 1-на-1 чата (`isGroupPrompt === false`):**
* Карточка единственного персонажа остаётся в стабильном `system` (говорящий не меняется).
* Но мутабельные `session.summary`, `extractedFacts` и `OOC_TURN_INSTRUCTION` выносятся в `turnContext` (хвост), чтобы их обновление не сбрасывало кэш всей истории.



#### 2.3. Поддержка `stream_options`, `cache_control` и чтение реальных `cached_tokens` (`apiClient.ts`)

1. **Типы телеметрии:**
```ts
export interface LlmUsageStats {
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  model?: string;
  timestamp: number;
}

```


Возвращать `usage?: LlmUsageStats` в `ParsedResponse` (или через callback/результат `requestRoleplayReply`) и хранить последнюю телеметрию в состоянии `ChatView` (в памяти, без засорения БД).
2. **OpenAI-compatible (`polza.ai`, `ru-openrouter`, OpenRouter, DeepSeek):**
* В `callOpenAICompatibleStream` передавать `stream_options: { include_usage: true }` (если не Ollama).
* Парсить `usage` из финального SSE-чанка (и из JSON non-stream ответа):
* `promptTokens = usage.prompt_tokens`
* `completionTokens = usage.completion_tokens`
* `cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? usage.cache_read_input_tokens`


* В Gemini (`callGemini` / `callGeminiStream`): читать `usageMetadata.promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`.
* **Безопасный фолбэк:** если провайдер/прокси возвращает HTTP `400` или `422` на запрос с `stream_options` или `cache_control`, автоматически повторить запрос 1 раз без этих опций, не показывая ошибку пользователю.


3. **Явные точки кэширования (`apiConfig.explicitCacheControl`):**
* Добавить переключатель в `SettingsPage` в блоке API: «Явные точки кэширования (OpenRouter / polza.ai для Gemini)» (по умолчанию `false`, либо подсказка, что для Gemini через OpenRouter/polza.ai рекомендуется включить).
* Когда включено и `mode === "openai"` и не Ollama:
* Сообщение `system` форматируется как `content: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }]`.
* **Последнее стабильное сообщение истории** (индекс `turns.length - 2`, если в конце есть `tail`, иначе `turns.length - 1`) форматируется как `content: [{ type: "text", text: turn.content, cache_control: { type: "ephemeral" } }]`.
* Если прокси отклонил массив `content` с 400/422 — автоматический фолбэк на обычные строки.





#### 2.4. Инспектор промпта и токенов (`PromptInspectorModal.tsx`)

* Добавить компактную панель разбивки по блокам (оценка токенов):
`Общий system (кэш) | История (кэш) | Персонаж и знания | Лорбук | Хвост хода | Итого вход`.
* Если есть `lastUsage` от последнего реального ответа API — показать фактические цифры:
`Факт API: вход X ток · из кэша Y ток (Z%) · ответ W ток`.
* **Защита Mystery Mode:** при `session.mysteryMode === true` скрывать тексты промпта/секретов и отображать **только** таблицу разбивки токенов и статистику кэша API.

### Обязательные тесты Этапа 2

* `tests/promptCache.test.ts`:
* В групповом чате при смене говорящего `A → B` проверяем строгое побайтовое равенство `systemPrompt(A) === systemPrompt(B)` и побайтовое равенство всех общих элементов `historyTurns(A)` и `historyTurns(B)`.
* При `isOocTurn === true` `systemPrompt` остаётся побайтово идентичным обычному ходу.
* При обновлении `session.summary` `systemPrompt` остаётся побайтово идентичным.


* `tests/apiClient.test.ts`:
* Парсинг `cached_tokens` для форматов OpenAI/OpenRouter (`prompt_tokens_details.cached_tokens`), DeepSeek (`prompt_cache_hit_tokens`) и Gemini (`usageMetadata.cachedContentTokenCount`).
* Генерация `cache_control: { type: "ephemeral" }` при `explicitCacheControl: true` и успешный автофолбэк на обычные строки при HTTP 400.



### Критерий готовности Этапа 2

Групповой префикс `[system + history]` побайтово стабилен между ходами разных персонажей, `usage`/`cached_tokens` читаются в стриме и отображаются в Инспекторе, в Mystery Mode Инспектор не сливает спойлеры, `npx tsc --noEmit && npm test` зелёные.

---

## ЭТАП 3. Epistemic Projector, World Lorebook, детерминированные World Clues и строгое присутствие

### Цель

Включить настоящую изоляцию знаний между персонажами, ленивый мировой лорбук, бесплатные (0 API-запросов) проявления внешних линий мира и физическую защиту от метазнания, когда персонаж отсутствовал в сцене.

### Затрагиваемые файлы

* `src/services/scenarioProjector.ts` *(новый файл)*
* `src/services/promptBuilder.ts`
* `src/services/groupScene.ts`
* `src/services/liveSceneReactions.ts`
* `src/services/participantMemory.ts`
* `src/services/sessionPatch.ts`
* `src/components/chat/ChatView.tsx`
* `src/components/chat/ScenePresenceBar.tsx`
* `src/components/chat/DirectorPanel.tsx`
* `tests/scenarioProjector.test.ts` *(новый файл)*, `tests/groupFlow.test.ts`, `tests/symmetricMemory.test.ts`

### Точные контракты и требования

#### 3.1. Чистый проектор сценария (`src/services/scenarioProjector.ts`)

Реализовать чистые, детерминированные функции:

1. **`safeBriefCharacter(character: Character): string`**
* Приоритет: `character.publicSummary?.trim()` → `character.tagline?.trim()` → `character.description?.trim()` (обрезать до 160 символов).
* **НЕ** использовать сырой `character.personality` как первый источник для чужого ростера, если есть `publicSummary` или `description` (если `publicSummary` отсутствует у старой legacy-карточки — допустим fallback к `description → tagline → personality`, сохраняя обратную совместимость).


2. **`filterRelationsForSpeaker(relations, speakerId): SceneRelation[]`**
* Возвращает связь, если `relation.visibility !== "private_to_from"` ИЛИ `relation.from === speakerId`.
* Приватные подозрения/отношения персонажа B никогда не попадают в промпт персонажа A.


3. **`projectKnowledgeForSpeaker(bible, factState, speakerId, recentMessages)`**
* Для каждого `fact` из `bible.knowledgeFacts`:
* Если задан `triggerKeys` и он непустой — проверять совпадение по последним 3 видимым сообщениям (если совпадения нет — не включать на этот ход для экономии токенов).
* `isHolder = fact.holderIds.includes(speakerId)`
* `hasLearned = factState?.[fact.id]?.knownByIds?.includes(speakerId) ?? false`
* `isHidden = fact.hiddenFromIds.includes(speakerId)`
* Если `isHolder || hasLearned`: добавить в `knownFacts` (`truth` + `revealCondition` если `isHolder`).
* Иначе если `!isHidden && fact.observableClue`: добавить `observableClue` в `observableClues`.
* Иначе: **полностью исключить из проекции** (данные физически не попадают в запрос).




4. **`activateWorldLore(bible, recentMessages)`**
* Переиспользует `activateLorebook(bible.worldLorebook, recentMessages)` с отдельным бюджетом (например, до 5 записей / 2000 символов). В простое стоит 0 токенов.


5. **`pickDeterministicWorldClue(bible, session, recentMessages, currentTurnIndex)`**
* **0 API-запросов.**
* Кулдаун: не чаще 1 раза за `MIN_WORLD_CLUE_COOLDOWN = 8` ходов (`currentTurnIndex - (session.lastWorldClueTurn ?? -99) >= 8`).
* Пропускает уже сработавшие `clue.id` из `session.firedClueIds`.
* Проверяет `thread.minTurn ?? 0 <= currentTurnIndex`.
* Предпочитает `clue`, чьи `triggerKeys` совпали с последними 3 сообщениями; если совпадений нет, при достижении `cooldown >= 12` может выбрать следующий доступный ambient/общего типа `clue`.
* Возвращает максимум **один** объект `{ clueId, text }` для инжекции короткой строкой в `turnContext`:
`[НАБЛЮДАЕМАЯ ДЕТАЛЬ СРЕДЫ (вплети естественно, если уместно; персонажи НЕ знают скрытую причину и не придумывают её): ${text}]`
* После успешного ответа фиксирует `firedCluePatch` через `reduceScenePatch`.



#### 3.2. Интеграция в `promptBuilder.ts`

* Когда `session.scenarioBible` присутствует:
* В стабильный `system` добавляются `world.compass`, `world.visiblePremise`, `world.weatherAndAtmosphere` и компактные `rules` сценария.
* Если `bible.rules.overrideDefaultPacing === true` (или заданы собственные `pacingAndReveal` / `toneAndSpeech`), не дублировать громоздкие дефолтные блоки `Slow Burn 2.0` и `Natural Speech` поверх них (экономия ~600 токенов на ход и устранение конфликтов инструкций).
* В `turnContext` добавляются результаты `projectKnowledgeForSpeaker`, `activateWorldLore`, `filterRelationsForSpeaker` и (при срабатывании) одна строка от `pickDeterministicWorldClue`.
* Если `session.scenarioBible` отсутствует — 100% старое поведение.



#### 3.3. Строгое присутствие (убийство бага «Маша ушла на кухню и всё знает»)

* В `ChatView.tsx` (основной ход и `handleRegenerate`): если `isGroupScene` и `session.strictPresenceFilter === true` (включается по умолчанию для сессий из `ScenarioTemplate`, для старых чатов — опциональный тумблер в `DirectorPanel`):
* Прогонять `sceneRecent` через `messageVisibleToCharacter(message, speaker.id)`.
* Несколько подряд идущих невидимых сообщений заменять одной короткой синтетической репликой-разделителем в `turns` (не сохраняется в БД):
`[Пока тебя не было рядом, остальные общались без тебя — содержание этого разговора тебе неизвестно.]`


* В `ScenePresenceBar.tsx`: убедиться, что переключение присутствия каждого участника доступно в **1 клик** прямо над чатом (без открытия тяжёлой модалки), с чёткой визуальной индикацией «В сцене / Отошёл».
* В `promptBuilder.ts`: уточнить инструкцию для `left`, что уход в другую комнату/душ/на кухню/на улицу вне слышимости — достаточный повод отметить `"left"`.

#### 3.4. Защита от чужих реплик при `liveScene === false`

* Когда `session.liveScene === false` и `isGroupScene === true`:
* Усилить запрет в правилах группы: *«Пиши ТОЛЬКО за текущего персонажа. Категорически запрещено добавлять реплики, действия или строчки вида "ИмяДругого: ..." за других участников»*.
* В `liveSceneReactions.ts` добавить мягкий санитайзер `stripUnauthorizedOtherSpeakerTail(text, otherNames)`: если при `liveScene === false` ответ заканчивается явным блоком вида `\nИмяДругого:\s*...` или `\n—\s*\*\*ИмяДругого:\*\*\s*...`, аккуратно отсечь чужую приписку, чтобы второй персонаж не терял изоляцию.



#### 3.5. Трекинг раскрытых фактов без раздувания основного `meta` (`participantMemory.ts` + `sessionPatch.ts`)

* Основной `META_PROTOCOL_INSTRUCTION` **НЕ расширять** новыми полями фактов.
* В существующий фоновый `requestPersonalExtraction` (который уже запускается раз в несколько ходов) добавить опциональный параметр `unknownCandidateFacts?: Array<{ id: string; truth: string }>`:
* В промпте экстрактора строгая инструкция: *«Это список скрытых фактов сценария только для сверки ID. НИКОГДА не добавляй их в privateNotes, если в тексте ПОСЛЕДНИХ СОБЫТИЙ СЦЕНЫ персонажу об этом прямо не рассказали. Если в событиях факт был явно озвучен/доказан — верни его id в `learnedFactIds: string[]`»*.
* `parsePersonalExtraction` извлекает `learnedFactIds` (только валидные ID из переданных кандидатов).
* `reduceScenePatch` применяет `factStatePatch`, добавляя `speaker.id` в `knownByIds` (и переводя `status` в `"revealed"` или `"partially_surfaced"`).


* В `DirectorPanel.tsx`:
* При `mysteryMode === true`: показывать только безопасную статистику («Слои сценария: N скрытых / M раскрытых», тумблеры `liveScene`, `strictPresenceFilter`, `hideNarrativeMeta`).
* При `mysteryMode === false`: позволить просматривать `knowledgeFacts`, вручную переключать `knownByIds` для участников и видеть статус `worldThreads`.



### Обязательные тесты Этапа 3

* `tests/scenarioProjector.test.ts`:
* Подставить маркер-секрет в `personal_secret` персонажа B (и в приватную связь `B → A`), собрать полный `buildPromptParts` для A: маркер **физически отсутствует** и в `system`, и в `turnContext` персонажа A.
* Проверить, что `observableClue` попадает к A (если A не в `hiddenFromIds`), а `truth` — нет.
* Проверить, что после добавления A в `factState[id].knownByIds` `truth` появляется у A.
* Проверить ленивую активацию `worldLorebook` (0 символов при отсутствии ключей, подгрузка при упоминании локации/NPC).
* Проверить кулдаун `pickDeterministicWorldClue` и отсутствие дублей по `firedClueIds`.


* `tests/groupFlow.test.ts`:
* Персонаж A отсутствовал во время сообщений #5–#8 и вернулся на #9: при `strictPresenceFilter: true` текст сообщений #5–#8 физически отсутствует в `turns` запроса для A.
* При `liveScene: false` приписанная в хвосте чужая реплика `Даша: *усмехнулась* — Ну-ну` корректно обрезается.


* `tests/symmetricMemory.test.ts`:
* Экстрактор с `unknownCandidateFacts` не добавляет нераскрытый секрет в `privateNotes` и корректно применяет `learnedFactIds` через `reduceScenePatch`.



### Критерий готовности Этапа 3

Изоляция секретов, ленивый мировой лорбук, детерминированные проявления среды и строгое присутствие доказаны юнит-тестами, ноль новых последовательных запросов на ход, `npx tsc --noEmit && npm test` зелёные.

---

## ЭТАП 4. Story Import V2 (Быстрый + Глубокий многопроходный импорт `.txt`/`.md`) и вкладка «Сценарии»

### Цель

Заменить потерю данных однопроходного `Text DNA` на надёжный двухрежимный импорт (Быстрый для простых карточек, Глубокий многопроходный для больших сценариев с тайнами) и добавить вкладку «Сценарии» с повторным запуском прохождений за 0 токенов и слепым превью (Blind Preview).

### Затрагиваемые файлы

* `src/services/storyImportV2.ts` *(новый файл — многопроходный импорт сценариев)*
* `src/services/textDna.ts` *(доработка быстрого режима: низкая температура, system prompt, AbortSignal)*
* `src/services/v2/provider.ts` *(поддержка `systemInstruction`/system turn, настраиваемой `temperature` и `AbortSignal`)*
* `src/utils/scenarioActions.ts` *(новый файл — создание/перезапуск `ChatSession` из `ScenarioTemplate`, копирование персонажа в общий каталог, удаление сценария)*
* `src/components/scenarios/ScenariosPage.tsx` *(новый файл — вкладка «Сценарии»)*
* `src/components/scenarios/ScenarioCardModal.tsx` *(новый файл — просмотр/аватарки/кнопка «Начать прохождение»/«Скопировать в каталог»)*
* `src/components/characters/TextDnaModal.tsx` *(переключатель «Быстрый импорт» / «Глубокий сценарий», поддержка `.md`, прогресс этапов, Blind Preview)*
* `src/components/characters/CharactersPage.tsx` *(фильтрация `isScenarioScoped !== true`)*
* `src/App.tsx` *(подключение вкладки «Сценарии» в навигацию)*
* `tests/storyImportV2.test.ts` *(новый файл)*, `tests/scenarioActions.test.ts` *(новый файл)*

### Точные контракты и требования

#### 4.1. Улучшение транспорта для импорта (`src/services/v2/provider.ts`)

* Расширить `requestV2JsonDetailed`:
* опциональный `systemPrompt?: string` (для Gemini — в `systemInstruction`, для OpenAI/Ollama — `role: "system"`);
* опциональная `temperature?: number` (по умолчанию оставить `0.9` для творческих генераторов V2, но для импорта передавать `0.15–0.2`);
* опциональный `signal?: AbortSignal` (чтобы закрытие/отмена модалки реально прерывала HTTP-запросы).



#### 4.2. Два режима импорта

1. **«Быстрый импорт карточки» (простой одиночный персонаж без тайной архитектуры):**
* Использует обновлённый `textDna.ts` (принимает `.txt` и `.md`, `temperature: 0.2`, отдельный `systemPrompt`, `AbortSignal`).
* Сразу создаёт обычного персонажа в общем каталоге и стартовую сессию, как раньше.


2. **«Глубокий сценарий (Story Bible)» (`src/services/storyImportV2.ts`):**
* Принимает `.txt` / `.md` или вставленный текст.
* **Шаг 0 (детерминированный, 0 токенов):** подсчёт `sourceHash`, разбиение заголовков для диагностики, сохранение сырого текста в `rawSource`.
* **Шаг 1 — Каркас мира, правила, состав и дословный опенинг** (`temperature: 0.15`, `maxTokens: 8192`):
* Извлекает: `title`, `safeSummary` (строго без спойлеров!), `world` (компактный `compass`, `visiblePremise`, `playerStartingState`, `weatherAndAtmosphere`, `locationNames`), `worldLorebook` (по 1 записи на каждую локацию и каждого эпизодического NPC с русскими ключами), `rules` (с флагом `overrideDefaultPacing`), список основных участников (`[{ key, name }]`, 1–4 чел.) и **дословный** `opening` из исходника.
* Детерминированная проверка: если в исходнике есть явный блок первого сообщения/опенинга, не позволять модели молча переписать его в пересказ.


* **Шаг 2 — Глубокие профили персонажей** (`temperature: 0.2`, по 1 чистому запросу на каждого участника из Шага 1 — можно выполнять с контролируемым параллелизмом 2):
* Извлекает для конкретного `key`: `publicSummary` (СТРОГО внешний фасад без тайн!), `description`, `personality`, `scenario` (только личная позиция, без чужих тайн), `systemPrompt` (голос, речь, личные правила и границы), `initialStats`, личный `lorebook` (личные детали/связи), `firstMessage`, `alternateGreetings`.
* Благодаря отдельному запросу на персонажа не происходит сжатия в кашу и обрыва по лимиту 8192 токенов.


* **Шаг 3 — Epistemic Graph, Отношения и Внешние Линии** (`temperature: 0.15`, `maxTokens: 8192`):
* Получает полный исходник + зафиксированный список `[{ key, name }]`.
* Извлекает:
* `knowledgeFacts[]` с точными `holderIds`, `hiddenFromIds`, `truth`, `observableClue`, `revealCondition`, `triggerKeys` (разделяя секрет A, секрет B, «слепое пятно» игрока и объективную правду, которой не знает никто из героев);
* `relations[]` с `visibility: "mutual" | "private_to_from"`;
* `worldThreads[]` (внешние угрозы, независимые линии, ложные следы) с разделением на `truth` и наблюдаемые `surfaceClues[]`;
* `recommendedSettings` (для детективных/тайных историй: `mysteryMode: true`, `hideNarrativeMeta: true`, `liveScene: false`, `strictPresenceFilter: true`).




* **Шаг 4 — Детерминированный аудит утечек и покрытия (0 токенов):**
* Проверка, что все `holderIds`/`hiddenFromIds`/`fromKey`/`toKey` валидны.
* Простая эвристическая проверка утечек: если ключевые маркеры из `personal_secret` дословно просочились в `publicSummary` или `visiblePremise` — зафиксировать предупреждение в отчёте (при обычном режиме показать, при необходимости автоочистить/подсветить).
* Формирование `ImportCoverageReport`: `{ castNames, locationsCount, worldLoreCount, rulesCount, knowledgeFactsCount, worldThreadsCount, warnings }`.


* При каждом шаге вызывать `onProgress({ step, totalSteps, label })` для понятного прогресс-бара в UI.



#### 4.3. Вкладка «Сценарии» и жизненный цикл прохождений (`scenarioActions.ts`, `ScenariosPage.tsx`)

* В навигации приложения добавить вкладку **«Сценарии»** (в едином Dark Studio стиле NOCTURNE).
* В карточке сценария:
* Название, теги, `safeSummary` (без спойлеров).
* Состав участников: имена, возможность загрузить/сменить аватар для каждого прямо внутри карточки сценария (аватарки автоматически подтянутся во все новые прохождения!), и кнопка **«Скопировать в общий каталог»** (создаёт независимую копию `Character` с `isScenarioScoped: false`).
* Счётчики покрытия (локации, слои знаний, линии мира).
* Кнопка **«Начать новое прохождение»** (создаёт `ChatSession` + `isScenarioScoped: true` карточки участников + стартовое сообщение-опенинг в одной Dexie-транзакции за **0 токенов**, копируя `bible` с подстановкой реальных UUID вместо логических `key`, и сразу открывает чат).
* Кнопка экспорта/удаления сценария (удаление шаблона не ломает уже существующие `ChatSession`, потому что каждая сессия хранит свой снимок `scenarioBible`).


* В `TextDnaModal.tsx` при включённом Mystery Mode («Слепой импорт»):
* После завершения разбора показывать **Blind Preview**: только имена участников, `safeSummary`, счётчики покрытия (`2 героя · 9 локаций в лорбуке · 6 изолированных слоёв знания · 3 линии мира`), выбор/загрузку аватарок и кнопку **«Сохранить и начать вслепую»** — ноль спойлеров на экране.


* В `CharactersPage.tsx`: скрывать записи с `character.isScenarioScoped === true` из основного списка персонажей.

### Обязательные тесты Этапа 4

* `tests/storyImportV2.test.ts`:
* Мок многопроходного импорта `.md` сценария (аналог «Стеклянного мыса» с 2 героинями, секретами, лорбуком локаций и внешними линиями): проверка сохранения `rawSource`, правильного маппинга `key → UUID` в `knowledgeFacts` и `relations`, проверка, что `opening` сохранён дословно, и что `AbortSignal` прерывает импорт.
* Проверка Blind Preview данных: структура безопасного превью не содержит строк из `knowledgeFacts[].truth` и `worldThreads[].truth`.


* `tests/scenarioActions.test.ts`:
* Запуск двух независимых прохождений из одного `ScenarioTemplate` (на `fake-indexeddb`): разные session ID, разные scoped character ID, ноль LLM-вызовов, полная независимость `factState` и `firedClueIds`.
* Проверка, что scoped-персонажи отфильтровываются из общего каталога, а «Скопировать в общий каталог» создаёт видимую запись с `isScenarioScoped: false`.



### Критерий готовности Этапа 4

Пользователь может загрузить `.md` или `.txt` файл в «Глубокий сценарий» вслепую, получить `ScenarioTemplate` во вкладке «Сценарии», настроить аватарки, запускать сколько угодно прохождений за 0 токенов, старые 1-на-1 чаты и Быстрый импорт работают как раньше, `npx tsc --noEmit && npm test` зелёные.
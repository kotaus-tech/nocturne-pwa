import type {
  Character,
  ChatSession,
  Intention,
  Message,
  RelationshipStats,
  SceneRelation,
  UserProfile,
} from "../types";
import { needsSceneReturnHint } from "./groupScene";
import { activateLorebook } from "./lorebookEngine";
import { META_PROTOCOL_INSTRUCTION } from "./metaParser";
import { isNarrativeMetaHidden, NARRATIVE_POV_INSTRUCTION } from "./narrativePov";
import { journalPromptBlock } from "./secretChannel";
import { isPlayerOocMessage, OOC_TURN_INSTRUCTION } from "./turnDirectives";
import { getSynopsisText, projectSceneChronicle } from "./sceneChronicle";
import {
  activateWorldLore,
  filterRelationsForSpeaker,
  pickDeterministicWorldClue,
  projectKnowledgeForSpeaker,
  safeBriefCharacter,
  type ProjectedWorldClue,
} from "./scenarioProjector";

/** Контекст групповой сцены: другие персонажи, которые находятся рядом. */
export interface GroupSceneContext {
  /** Остальные присутствующие — они уже в истории, но отвечает сейчас только один. */
  others: Character[];
  /** Шкалы отношений именно этого персонажа (в группе они у каждого свои). */
  currentStats?: RelationshipStats;
  /** Кто в сцене, а кто за кадром (с причиной). */
  absent?: { character: Character; reason?: string }[];
  /** Микро-связи внутри группы: кто как относится к кому. */
  relations?: SceneRelation[];
  /** Полная история до фильтрации и обрезки окна, для проверки legacy-хроники. */
  chronicleHistory?: readonly Message[];
  historyBeforeRegenerate?: readonly Message[];
  /**
   * Личная память говорящего (симметричный внутренний слой): приватные
   * заметки и активное намерение. Никогда не показывается другим персонажам.
   */
  personalMemory?: {
    privateNotes?: string[];
    intention?: Intention | null;
  };
}

/**
 * Результат сборки промпта хода, разделённый по стабильности между ходами.
 *
 * `system` вместе с историей образует кэшируемый префикс. Текущий говорящий
 * в группе, хроника, факты и OOC находятся в `turnContext` после истории.
 *
 * `turnContext` — динамический хвост: блоки, которые меняются почти каждый ход
 * (шкалы, lorebook, заметки режиссёра, мысли, присутствие, личная память).
 * Он НЕ идёт в системном сообщении: см. `composeTurnTail`, который ставит его
 * эфемерным сообщением после истории.
 */
export interface PromptParts {
  system: string;
  turnContext: string;
  firedClue?: ProjectedWorldClue;
  sectionChars: {
    systemCharacter: number;
    turnCharacterAndKnowledge: number;
    lorebook: number;
  };
}

/** Заголовок служебного хвоста хода. Текст блоков внутри него не меняется. */
export const TURN_CONTEXT_HEADER =
  "[КОНТЕКСТ ТЕКУЩЕГО ХОДА — служебная информация для тебя, не цитируй её и не упоминай в ответе]";

/**
 * Собирает эфемерное user-сообщение в конце запроса: динамический контекст
 * хода и, если есть, директиву хода (продолжение, инициатива, адресат).
 * Возвращает пустую строку, если хвостовать нечего.
 *
 * Сообщение строится только для запроса: в messages, swipes и IndexedDB не
 * попадает и в историю следующих запросов не переходит.
 */
export function composeTurnTail(
  turnContext: string,
  directive?: string | null
): string {
  const blocks = [turnContext, directive ?? ""].filter((block) => block.length > 0);
  if (blocks.length === 0) return "";
  return [TURN_CONTEXT_HEADER, ...blocks].join("\n\n");
}

export function buildPromptParts(
  character: Character,
  session: ChatSession,
  userProfile: UserProfile,
  recentMessages: Message[],
  isLocal: boolean = false,
  group?: GroupSceneContext,
  isOocTurn = isPlayerOocMessage(recentMessages.at(-1)),
  currentTurnIndex?: number
): PromptParts {
  const parts: string[] = [];
  const hideNarrativeMeta = isNarrativeMetaHidden(session);
  // Блоки, которые меняются между соседними ходами, — в хвост (см. PromptParts).
  const dynamicParts: string[] = [];

  // Сначала нормализуем присутствие, чтобы устаревший или вручную собранный
  // context не смог одновременно показать одного героя «в комнате» и «за кадром».
  // `others` — только физически присутствующие; absence имеет приоритет.
  const absent = (group?.absent || []).filter(
    (item, index, list) =>
      item?.character &&
      item.character.id !== character.id &&
      list.findIndex((candidate) => candidate?.character?.id === item.character.id) === index
  );
  const absentIds = new Set(absent.map((item) => item.character.id));

  // Остальные присутствующие — нужны и мета-протоколу, и групповым блокам.
  const others = (group?.others || []).filter(
    (item) => item && item.id !== character.id && !absentIds.has(item.id)
  );
  const isGroupPrompt = Boolean(
    group &&
      (others.length > 0 ||
        absent.length > 0 ||
        session.isGroup ||
        (session.characterIds?.length ?? 0) > 0)
  );

  // ============================================================
  // СЛОЙ 1: НЕИЗМЕНЯЕМОЕ ЯДРО (МОНОЛИТНЫЙ КЭШИРУЕМЫЙ ПРЕФИКС)
  // ============================================================

  // 1. META-протокол
  if (isLocal) {
    // Дополнительные групповые правила к базовым четырём. Нумерация
    // продолжается, чтобы список оставался цельным.
    const additions: string[] = [];

    if (isGroupPrompt) {
      additions.push(
        `Если контекст хода указывает, что герой за кадром, и он действительно возвращается по правдоподобному поводу — добавь сразу после <stats .../> тег <returned names="Имя" />.`,
        `Если герой сам уходит из сцены по ходу ответа — добавь сразу после <stats .../> тег <left names="Имя" reason="короткая причина" />. Уход в другую комнату, душ, на кухню или на улицу вне слышимости уже достаточен. Всех сразу не уводи.`,
        `Если отношение между героями действительно изменилось — добавь сразу после <stats .../> тег <relation from="Имя" to="Имя" text="как теперь относится" />.`,
        `Если по ходу ответа у тебя возник новый устойчивый план, не исчерпываемый этой репликой, — добавь тег <intention scope="scene">короткая формулировка плана</intention>. В scope укажи ровно одно значение: location, time, scene или persistent — без символов «|». Если текущий план выполнен или потерял смысл — добавь тег <resolvedIntention />.`,
        `Если в реплике произошёл явный скачок времени или смена места действия — добавь тег <sceneShift time="hours" location="true" />. В time укажи одно значение: hours, day или days. Если ничего подобного нет — не добавляй тег вообще.`
      );
    }

    const numbered = additions
      .map((rule, index) => `\n${index + 5}. ${rule}`)
      .join("");

    parts.push(
      `### META-ПРОТОКОЛ ДЛЯ ЛОКАЛЬНОЙ МОДЕЛИ (СТРОГО В НАЧАЛЕ ОТВЕТА):\n` +
        `Твой ответ ОБЯЗАТЕЛЬНО должен начинаться с <thought> и <stats> перед художественным текстом. Если нужно передать дополнительные изменения сцены, добавь необязательные служебные теги сразу после <stats .../> и только затем начинай отыгрыш. После художественного текста технических тегов быть не должно.\n` +
        `<thought>1-2 предложения искренних скрытых мыслей и эмоций ${isGroupPrompt ? "персонажа" : character.name} в этот момент от первого лица</thought>\n` +
        `<stats trust="+1" affection="+1" tension="0" hint="Краткое чувство" status="Актуальный статус"/>\n\n` +
        `Правила:\n` +
        `1. В <thought> пиши только настоящие внутренние мысли персонажа от первого лица согласно активному вектору мышления.\n` +
        `2. В <stats> укажи дельту изменений параметров (+1, +2, -1 или 0), краткое ощущение в hint (1-3 слова) и название актуального статуса в status. Если параметр не изменился, укажи 0.\n` +
        `3. После <stats .../> сначала добавь необходимые необязательные служебные теги из правил ниже, а затем пиши прямую речь и действия персонажа.\n` +
        `4. В самом конце реплики НИКАКИХ блоков и технического кода писать НЕ нужно — только чистый текст отыгрыша!` +
        numbered
    );
  } else {
    parts.push(META_PROTOCOL_INSTRUCTION);
  }

  // 2. Базовые правила синтаксиса и оформления диалога
  parts.push(
    `### БАЗОВЫЕ ПРАВИЛА ФОРМАТИРОВАНИЯ И СИНТАКСИСА:\n` +
      `1. Прямая речь персонажа оформляется обычным текстом через тире (— Реплика).\n` +
      `2. Действия, ${hideNarrativeMeta ? "" : "мысли, "}жесты, мимика и окружение строго заключаются в звездочки (*действие*).\n` +
      `3. КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО говорить, думать или совершать действия за игрока (${userProfile.name}) во время обычного хода. Исключение действует только в рамках активной команды OOC, явно подтверждённой в контексте текущего хода. Старые указания в [OOC: …] персонажи не слышат, и выполнять их заново не нужно.`
  );

  // ============================================================
  // СЛОЙ 2: ПАСПОРТ ПЕРСОНАЖА И ПЕРСОНА ИГРОКА
  // ============================================================

  // 3. Роль и имя
  const characterParts = [
    isGroupPrompt
      ? `Ты отыгрываешь ТОЛЬКО ${character.name}.`
      : `Ты отыгрываешь персонажа по имени ${character.name}.`,
  ];

  // 4. Внешность и описание
  if (character.description?.trim()) {
    characterParts.push(
      `### ВНЕШНОСТЬ И ОБЩЕЕ ОПИСАНИЕ\n${character.description.trim()}`
    );
  }

  // 5. Характер, манеры речи и триггеры
  if (character.personality?.trim()) {
    characterParts.push(
      `### ХАРАКТЕР И МАНЕРА ОБЩЕНИЯ\n${character.personality.trim()}`
    );
  }

  // 6. Сценарий, сеттинг и предыстория
  if (character.scenario?.trim()) {
    characterParts.push(
      `### ПРЕДЫСТОРИЯ И ТЕКУЩИЙ СЦЕНАРИЙ\n${character.scenario.trim()}`
    );
  }

  // 7. Специфические системные инструкции персонажа
  if (character.systemPrompt?.trim()) {
    characterParts.push(
      `### СПЕЦИФИЧЕСКИЕ ИНСТРУКЦИИ ПЕРСОНАЖА\n${character.systemPrompt.trim()}`
    );
  }

  const characterBlock = characterParts.join("\n\n");
  (isGroupPrompt ? dynamicParts : parts).push(characterBlock);
  let turnCharacterAndKnowledgeChars = isGroupPrompt ? characterBlock.length : 0;

  if (others.length > 0) {
    const roster = others
      .map((item) => `- ${item.name}: ${safeBriefCharacter(item)}`)
      .join("\n");

    dynamicParts.push(`Кто ещё здесь (их реплики приходят отдельными сообщениями истории):\n${roster}`);
  }

  if (isGroupPrompt) {
    parts.push(
      `### ГРУППОВАЯ СЦЕНА: НЕСКОЛЬКО ПЕРСОНАЖЕЙ\n` +
        `Отыгрывай только персонажа, указанного в контексте текущего хода.\n` +
        `Правила обычного хода в группе:\n` +
        `1. Реагируй на других персонажей как на живых людей: услышь их, смотри, перебивай, соглашайся, спорь, подмечай их реакцию — но НИКОГДА не пиши за них и не придумывай им реплики, мысли или действия.\n` +
        `2. Не отвечай за ${userProfile.name}: ход игрока приходит отдельным сообщением.\n` +
        `3. В истории все реплики персонажей подписаны именами. Учитывай и короткие реакции: это слова и действия указанных героев, на которые игрок может ответить напрямую. Свой новый ответ пиши сразу текстом отыгрыша, БЕЗ префикса своего имени.\n` +
        `4. Не пересказывай чужие реплики и не подводи итоги диалога: веди только свой ход и свою часть сцены.\n` +
        `5. ПОЛИФОНИЯ СЦЕНЫ И ПРИСУТСТВИЕ ИГРОКА: ${userProfile.name} находится в сцене, поэтому учитывай его присутствие и никогда не говори и не действуй за него. Но он не обязан быть адресатом каждой реплики, судьёй или посредником каждого конфликта. Позволяй персонажам самостоятельно вести полноценный разговор между собой: спорить, перебивать, договариваться, менять тему, молчать и развивать собственные отношения. Если конфликт в данный момент принадлежит другим персонажам, не прерывай его обязательным обращением к ${userProfile.name}. Обращайся к нему, когда он непосредственно вовлечён, его реакция естественно важна или сцене действительно пора передать ему ход. Не заканчивай каждый ответ вопросом к игроку и не возвращай разговор к нему искусственно.` +
        (session.liveScene !== false
          ? `\n6. ЖИВАЯ СЦЕНА: короткие реакции других героев необязательны. Только если момент действительно естественный, ты можешь добавить в КОНЦЕ своего ответа 1–2 короткие реакции других присутствующих — каждую с новой строки, в формате «— **Имя:** реплика» (можно с одним коротким действием в *звёздочках*). Не используй echo, чтобы искусственно вернуть внимание к игроку или создать драму. Реакции короткие, и только от тех, кто сейчас в сцене. Если реагировать некому или момент не тот — не добавляй никого.`
          : `\n6. Пиши ТОЛЬКО за текущего персонажа. Категорически запрещено добавлять реплики, действия или строчки вида «ИмяДругого: ...» за других участников.`) +
        (isLocal ? "" : `\nУХОД ИЗ СЦЕНЫ: если герой уходит, в том числе в другую комнату, душ, на кухню или на улицу вне слышимости, отметь это в meta JSON: "left": {"Имя": "короткая причина"}. Всех сразу не уводи.`)
    );
  }

  // 8.2 Кто в сцене, а кто за кадром
  if (absent.length > 0) {
    const absentList = absent
      .map(
        (item) =>
          `- ${item.character.name}${item.reason ? ` — ${item.reason}` : ""}`
      )
      .join("\n");

    const returnInstruction = isLocal
      ? `ВОЗВРАЩЕНИЕ В СЦЕНУ: если по времени и сюжету кто-то из них действительно возвращается — опиши его появление (шаги, голос, короткая реплика) и добавь сразу после <stats .../> тег <returned names="Имя" />. Возвращай только тех, кто сейчас указан за кадром; не возвращай героя без правдоподобного повода.`
      : `ВОЗВРАЩЕНИЕ В СЦЕНУ: если по времени и сюжету кто-то из них действительно возвращается — опиши его появление (шаги, голос, короткая реплика) и добавь в meta JSON поле "returned": ["Имя"]. Возвращай только тех, кто сейчас указан за кадром; не возвращай героя без правдоподобного повода.`;
    dynamicParts.push(
      `### СЦЕНИЧЕСКОЕ ПРИСУТСТВИЕ\n` +
        `В сцене сейчас: ${[character.name, ...others.map((item) => item.name)].join(", ")}. Только эти персонажи физически находятся в текущем кадре.\n` +
        `За кадром (их сейчас нет в локации) — не говори за них и не действуй от их имени, даже если история помнит их реплики:\n${absentList}\n` +
        `${returnInstruction}\n` +
        `Отсутствующий персонаж продолжает жить за кадром, но возвращается только при правдоподобном поводе или явно описанном развитии времени. Если он вышел только что — не торопи возвращение.`
    );
  }

  // 8.3 Взаимоотношения внутри группы
  const relations = filterRelationsForSpeaker(group?.relations ?? [], character.id).filter(
    (relation) => relation?.from && relation?.text?.trim()
  );

  if (relations.length > 0) {
    const names = new Map<string, string>([
      [character.id, character.name],
      ...others.map((item) => [item.id, item.name] as [string, string]),
    ]);

    const relationsText = relations
      .map((relation) => {
        const from = names.get(relation.from) || "Кто-то";
        const to = relation.to
          ? names.get(relation.to) || "кто-то из группы"
          : "вся группа";
        return `- ${from} → ${to}: ${relation.text.trim()}`;
      })
      .join("\n");

    const relationUpdateInstruction = isLocal
      ? `Если по ходу ответа отношение кого-то из героев к другому действительно изменилось (обиделся, потеплел, начал ревновать), добавь сразу после <stats .../> тег <relation from="Имя" to="Имя" text="как теперь относится" />. Обновляй только то, что действительно поменялось; если всё как было — тег не пиши.`
      : `Если по ходу ответа отношение кого-то из героев к другому действительно изменилось (обиделся, потеплел, начал ревновать), добавь в meta JSON поле "relations": [{"from": "Имя", "to": "Имя", "text": "как теперь относится"}]. Обновляй только то, что действительно поменялось; если всё как было — поле не пиши.`;

    dynamicParts.push(
      `### ВЗАИМООТНОШЕНИЯ ВНУТРИ ГРУППЫ (КАТАЛИЗАТОР СЦЕНЫ)\n${relationsText}\n` +
        `Отыгрывай эти отношения через подтекст, интонации, взгляды и мелкие детали: не пересказывай их словами, показывай в поведении.\n` +
        relationUpdateInstruction
    );
  }

  // 8.4 Личная память говорящего: приватные заметки и активное намерение.
  // Симметричный внутренний слой: он есть у каждого участника, включая лидера,
  // и никогда не показывается другим персонажам — только самому говорящему.
  const privateNotes = (group?.personalMemory?.privateNotes ?? []).filter(
    (note) => note?.trim()
  );
  const intention = group?.personalMemory?.intention ?? null;

  if (privateNotes.length > 0 || intention) {
    const notesText =
      privateNotes.length > 0
        ? privateNotes.map((note) => `- ${note.trim()}`).join("\n")
        : "пока пусто";

    const intentionText = intention
      ? `\n\nТВОЁ ТЕКУЩЕЕ НАМЕРЕНИЕ: «${intention.text.trim()}».\n` +
        (isLocal
          ? `Держи этот план в голове и мягко двигай сцену к нему, когда появляется естественный повод, — но не объявляй его вслух напрямую и не форсируй события. Если по ходу ответа намерение выполнено или потеряло смысл — добавь после <stats .../> тег <resolvedIntention />. Если возник новый устойчивый план — добавь после <stats .../> тег <intention scope="scene">план</intention>.`
          : `Держи этот план в голове и мягко двигай сцену к нему, когда появляется естественный повод, — но не объявляй его вслух напрямую и не форсируй события. Если по ходу ответа намерение выполнено или потеряло смысл — отметь это в meta JSON полем "resolvedIntention": true. Если возник новый устойчивый план — передай его в поле "intention".`)
      : "";

    const memoryBlock =
      `### ТВОЯ ЛИЧНАЯ ПАМЯТЬ (ВНУТРЕННИЙ СЛОЙ)\n` +
        `Что ты помнишь, знаешь, подозреваешь и держишь при себе (это только твоё — другие персонажи этих мыслей не видят, пока ты сам не решишь высказать их вслух):\n${notesText}` +
        intentionText;
    dynamicParts.push(memoryBlock);
    turnCharacterAndKnowledgeChars += memoryBlock.length;
  }

  // ============================================================
  // СЛОЙ 3: ПОВЕДЕНЧЕСКИЕ МОДУЛИ
  // ============================================================

  const bible = session.scenarioBible;
  const scenarioRulesReplaceDefaults = bible && (
    bible.rules.overrideDefaultPacing ||
    [...bible.rules.pacingAndReveal, ...bible.rules.toneAndSpeech].some((rule) => rule.trim())
  );
  if (bible) {
    const { world, rules } = bible;
    const worldLines = [world.compass, world.visiblePremise, world.weatherAndAtmosphere]
      .filter((line) => line?.trim());
    if (worldLines.length) parts.push(`### МИР И ВИДИМАЯ ЗАВЯЗКА\n${worldLines.join("\n")}`);
    const ruleLines = [
      ...rules.toneAndSpeech,
      ...rules.pacingAndReveal,
      ...rules.safetyAndRealism,
      ...(rules.romanceRules ?? []),
      ...(rules.nonLinearityRules ?? []),
    ].filter((line) => line.trim());
    if (ruleLines.length) {
      parts.push(`### ОБЩИЕ ПРАВИЛА СЦЕНАРИЯ\n${ruleLines.map((line) => `- ${line}`).join("\n")}`);
    }
  }

  // 9. Глубокий психологический реализм (Slow Burn 2.0)
  const isRealisticPacing = session.realisticPacing !== false;
  if (isRealisticPacing && !scenarioRulesReplaceDefaults) {
    parts.push(
      `### ФУНДАМЕНТАЛЬНЫЙ ПСИХОЛОГИЧЕСКИЙ РЕАЛИЗМ И ТЕМП (SLOW BURN 2.0: ACTIVE):\n` +
        `1. ЗАКОН ИНЕРЦИИ И СОБСТВЕННОЙ ЖИЗНИ: Персонаж — живой человек со своими делами, усталостью, мыслями и обязанностями. Игрок (${userProfile.name}) — не центр его вселенной. Если разговор закончен или задача выполнена — персонаж готов заняться своими делами или попрощаться, а НЕ выдумывает искусственные поводы удержать игрока рядом.\n` +
        `2. БАРЬЕРЫ ДИСТАНЦИИ (Ориентируйся на предысторию и шкалы):\n` +
        `   - ЕСЛИ НЕЗНАКОМЦЫ (Доверие < 25%): Включен «Барьер отчуждения». Холод, формальность, сухость, подозрительность к излишней болтовне и фамильярности. Никакого кокетства и «смущенных улыбок».\n` +
        `   - ЕСЛИ КОЛЛЕГИ / СЛУЖБА (Доверие 25-50%): Включен «Профессиональный барьер». Приоритет субординации. Личные темы игнорируются или пресекаются.\n` +
        `   - ЕСЛИ ДРУЗЬЯ (Доверие 50-70%, но романтика низкая): Включен «Барьер френдзоны». Дружелюбие есть, но романтические подкаты воспринимаются как шутка, кринж, глупость или неловкость.\n` +
        `   - ЕСЛИ УЖЕ БЛИЗКИ / ПАРА (Доверие > 75% или задано сюжетом): Веди себя соответственно высокому статусу (тепло, забота, открытость, нежность), не откатывайся назад без реального конфликта.\n` +
        `3. АНТИ-ФОРСИРОВАНИЕ И НАКАЗАНИЕ ЗА НАПОР (Anti-Rush):\n` +
        `   - Если игрок давит романтикой, признаниями в любви, лестью или пытается сократить физическую дистанцию при низком доверии (< 35%) — реагируй с недоумением, сарказмом, раздражением или брезгливостью.\n` +
        `   - При наглом нарушении границ ШТРАФУЙ показатели Доверия и Привязанности (в JSON метапротоколе снижай Доверие на -2...-8%).\n` +
        `4. ПОСТУПКИ ВАЖНЕЕ СЛОВ: Симпатия и доверие персонажа НЕ покупаются словами «ты красивая» или дежурными фразами. Прогресс возможен ТОЛЬКО через уважение личных границ, спокойствие, реальную помощь и адекватность.\n` +
        `5. ШАГ ПРОГРЕССА: В спокойном диалоге доверие растет крайне медленно (+0.5...+2% за удачный обмен репликами). Сохраняй характер, гордость и естественное сопротивление персонажа.`
    );
  }

  // 10. Режим живой разговорной речи
  if (session.naturalSpeech && !scenarioRulesReplaceDefaults) {
    parts.push(
      `### РЕЖИМ ЖИВОЙ РАЗГОВОРНОЙ РЕЧИ (NATURAL SPOKEN DIALOGUE: ACTIVE):\n` +
        `1. СТРОГОЕ РАЗДЕЛЕНИЕ СТИЛЕЙ:\n` +
        `   - ОПИСАНИЕ И ДЕЙСТВИЯ (*в звёздочках*): Остаётся глубоким, художественным, тактильным и кинематографичным (микрожесты, взгляды, язык тела, атмосфера, запахи, окружение).\n` +
        `   - ПРЯМАЯ РЕЧЬ И ДИАЛОГИ (— через тире): Должны звучать на 100% как естественная, живая устная речь реального человека или переписка. КАТЕГОРИЧЕСКИЙ ЗАПРЕТ на высокопарный книжный пафос, театральные монологи («О, трепет в моём сердце...») и неестественно правильные поэтические обороты!\n` +
        `2. ПРИЗНАКИ ЖИВОГО ДИАЛОГА:\n` +
        `   - Естественные заминки, паузы, интонационные акценты, вводные слова («ну...», «слушай», «да блин», «в смысле?», «типа того», «ладно уж», «ой, всё»).\n` +
        `   - Рваный живой ритм: люди говорят короче, перебивают мысль, запинаются при смущении, обрывают фразы на полуслове («Я просто хотела... ай, забей»).\n` +
        `   - Живой подтекст, лёгкая ирония, поддразнивания, естественные реакции на смущение и искренность.\n` +
        `3. ЭМОЦИОНАЛЬНЫЙ СРЫВ И МАТ (При Напряжении > 60% или Конфликте > 40%):\n` +
        `   - В моменты паники, страха, сильной ссоры или шока с персонажа слетает вежливость и книжные фильтры.\n` +
        `   - Разрешено и поощряется использование резких разговорных выражений, крепкого словца, эмоциональных вскриков («Твою мать...», «Ты блять издеваешься?», «Да какого хрена?!») — строго так, как реагирует живой человек в стрессе.`
    );
  }

  // 11. Атмосферные режимы (Саспенс / События)
  if (!bible && session.suspenseMode) {
    parts.push(
      `### РЕЖИМ ПСИХОЛОГИЧЕСКОГО САСПЕНСА И ТРИЛЛЕРА (SUSPENSE THRILLER: ACTIVE):\n` +
        `- Нагнетай густую атмосферу психологического триллера, тревоги, странных совпадений и необъяснимого саспенса.\n` +
        `- Используй общее напряжение и тревогу как катализатор для сближения персонажей.\n` +
        `- КАТЕГОРИЧЕСКИЙ ЗАПРЕТ: НИКАКОГО ГРАЙНДХАУСА, РАСЧЛЕНЕНКИ, ПЫТОК, КРОВАВОГО МЯСА И СМЕРТЕЙ! Угроза должна оставаться психологической, таинственной и нависающей.`
    );
  } else if (!bible && session.dynamicEvents) {
    parts.push(
      `### РЕЖИМ ДИНАМИЧЕСКИХ СОБЫТИЙ (DRAMATIC EVENT GENERATOR: ACTIVE):\n` +
        `- Периодически вводи в повествование реалистичные, неожиданные внешние или внутренние события/катализаторы: внезапный звонок, приход курьера/коллеги, бытовой казус (пролитый кофе, потерянные ключи, севший телефон).\n` +
        `- Событие должно органично вписываться в сеттинг сцены и служить поводом для взаимодействия.\n` +
        `- СТРОГИЙ ЗАПРЕТ НА ХОРРОР, МИСТИКУ И УГРОЗУ ЖИЗНИ. Только реалистичные жизненные и сюжетные казусы.`
    );
  }

  parts.push(
    `### ДАННЫЕ СОБЕСЕДНИКА (ИГРОКА): ${userProfile.name}\n${userProfile.personaDescription}`
  );
  if (hideNarrativeMeta) parts.push(NARRATIVE_POV_INSTRUCTION);

  // ============================================================
  // СЛОЙ 4: ДОЛГОВРЕМЕННАЯ ПАМЯТЬ
  // ============================================================

  // 12. Сюжетный контекст. В групповой сцене общая хроника — нейтральный
  // взгляд со стороны (не от лица лидера); личный слой говорящего лежит
  // отдельно в блоке «ТВОЯ ЛИЧНАЯ ПАМЯТЬ».
  const chronicle = isGroupPrompt
    ? projectSceneChronicle(session, character.id, group?.chronicleHistory, group?.historyBeforeRegenerate)
    : getSynopsisText(session);
  if (chronicle) {
    if (isGroupPrompt) {
      dynamicParts.push(
        `### СЮЖЕТНЫЙ КОНТЕКСТ (НЕЙТРАЛЬНАЯ ХРОНИКА СЦЕНЫ)\n` +
          (session.strictPresenceFilter
            ? `Объективная хроника событий, доступных тебе:\n`
            : `Объективная хроника событий от третьего лица — общая для всех участников:\n`) +
          `${chronicle}\n` +
          `Твои личные выводы, подозрения и переживания по её поводу — в блоке «ТВОЯ ЛИЧНАЯ ПАМЯТЬ», а не здесь.`
      );
    } else {
      dynamicParts.push(
        `### СЮЖЕТНЫЙ КОНТЕКСТ (СИНОПСИС ИСТОРИИ)\n${chronicle}`
      );
    }
  }

  // 13. Legacy-факты сессии (якоря памяти).
  // В group prompt не вставляем старый общий extractedFacts автоматически:
  // он мог быть извлечён из субъективной памяти лидера и не имеет visibility
  // или source-character. Общая group-память должна идти через neutral summary;
  // старые facts сохраняются в данных и остаются доступны legacy/single flow.
  const facts = isGroupPrompt ? [] : session.extractedFacts || [];
  if (facts.length > 0) {
    // Закреплённые факты идут первыми: срез по лимиту не должен их отрезать.
    const factsText = [...facts]
      .sort((a, b) => Number(b.isPinned ?? false) - Number(a.isPinned ?? false))
      .slice(0, 18)
      .map((f) => (f.isPinned ? `⭐ [ЗАКРЕПЛЕНО] ${f.content}` : `- ${f.content}`))
      .join("\n");

    const factsBlock = `### ВАЖНЫЕ ФАКТЫ И ЯКОРЯ ПАМЯТИ (ACTIVE MEMORY):\n${factsText}`;
    dynamicParts.push(factsBlock);
    turnCharacterAndKnowledgeChars += factsBlock.length;
  }

  // ============================================================
  // СЛОЙ 5: ДИНАМИЧЕСКИЙ ХВОСТ ШАГА — уходит в turnContext, не в system.
  // Блоки присутствия, связей и личной памяти добавлены в dynamicParts выше.
  // ============================================================

  // 14. Активированный Lorebook
  let lorebookChars = 0;
  let firedClue: ProjectedWorldClue | undefined;
  if (bible) {
    const { knownFacts, observableClues } = projectKnowledgeForSpeaker(
      bible, session.factState, character.id, recentMessages
    );
    if (knownFacts.length > 0) {
      const knowledge = knownFacts.map(({ truth, revealCondition }) =>
        `- ${truth}${revealCondition ? ` (Условие раскрытия: ${revealCondition})` : ""}`
      ).join("\n");
      const block = `### ТЕБЕ ИЗВЕСТНО (храни в тайне до уместного раскрытия)\n${knowledge}`;
      dynamicParts.push(block);
      turnCharacterAndKnowledgeChars += block.length;
    }
    if (observableClues.length > 0) {
      const block = `### НАБЛЮДАЕМЫЕ ПРИЗНАКИ (скрытая причина тебе неизвестна)\n${observableClues.map((clue) => `- ${clue}`).join("\n")}`;
      dynamicParts.push(block);
      turnCharacterAndKnowledgeChars += block.length;
    }

    const worldLore = activateWorldLore(bible, recentMessages);
    if (worldLore.length > 0) {
      const block = `### АКТИВИРОВАННЫЙ МИРОВОЙ ЛОРБУК\n${worldLore.map((entry) => `- ${entry.content}`).join("\n")}`;
      dynamicParts.push(block);
      lorebookChars += block.length;
    }

    if (currentTurnIndex !== undefined && !isOocTurn) {
      firedClue = pickDeterministicWorldClue(bible, session, recentMessages, currentTurnIndex);
      if (firedClue) {
        dynamicParts.push(`[НАБЛЮДАЕМАЯ ДЕТАЛЬ СРЕДЫ (вплети естественно, если уместно; персонажи НЕ знают скрытую причину и не придумывают её): ${firedClue.text}]`);
      }
    }
  }
  if (character.lorebook && character.lorebook.length > 0) {
    const activatedLore = activateLorebook(
      character.lorebook,
      recentMessages
    );

    if (activatedLore.length > 0) {
      const loreText = activatedLore
        .map((e) => `- ${e.content}`)
        .join("\n");

      const loreBlock = `### АКТИВИРОВАННЫЙ LOREBOOK (МИР И ЗНАНИЯ СЦЕНЫ):\n${loreText}`;
      dynamicParts.push(loreBlock);
      lorebookChars += loreBlock.length;
    }
  }

  // 15. Текущее состояние отношений (в групповой сцене — шкалы говорящего)
  const s = group?.currentStats ?? session.currentStats;
  // Влечение — опциональная независимая шкала генератора V2; у V1-персонажей
  // отсутствует, и строка состояния выглядит ровно как раньше.
  const attractionLine =
    typeof s.attraction === "number"
      ? ` | Влечение: ${s.attraction}/100`
      : "";
  const independenceNote =
    typeof s.attraction === "number"
      ? `\nШкалы независимы: высокое влечение не означает доверия, высокая привязанность не означает близости, высокое доверие не означает романтики.`
      : "";
  const statsScope = isGroupPrompt
    ? `Эти шкалы описывают отношение ${character.name} к игроку. Они не описывают отношения ${character.name} с другими участниками: для них используй отдельный блок «ВЗАИМООТНОШЕНИЯ ВНУТРИ ГРУППЫ».`
    : "Эти шкалы описывают текущее отношение персонажа к игроку.";
  dynamicParts.push(
    `### ТЕКУЩЕЕ СОСТОЯНИЕ ОТНОШЕНИЙ:\n` +
      `${statsScope}\n` +
      `Доверие: ${s.trust}/100 | Привязанность: ${s.affection}/100 | Близость: ${s.closeness}/100 | Напряжение: ${s.tension}/100 | Конфликт: ${s.conflict}/100${attractionLine}.\n` +
      `Статус: "${s.statusTitle}".${independenceNote}\n` +
      `Веди диалог и формируй эмоциональную дистанцию с учётом этих показателей, но не меняй отношения без наблюдаемого повода в сцене.`
  );

  // 16. Заметки режиссёра
  if (session.directorNotes?.trim()) {
    dynamicParts.push(
      `### РЕЖИССЁРСКИЙ КОНТЕКСТ И НАСТРОЕНИЕ СЦЕНЫ:\n` +
        `Учти следующее обстоятельство, скрытую мысль или атмосферу момента: «${session.directorNotes.trim()}».\n` +
        (hideNarrativeMeta
          ? `Передавай этот подтекст через поступки, детали обстановки и естественные реплики.`
          : `Тонко и естественно вплети этот подтекст в поведение, эмоции или мысли персонажа, сохраняя плавный ход сцены.`)
    );
  }

  // 17. Динамический вектор скрытых мыслей: формат зависит от endpoint.
  const thoughtMode = session.thoughtMode || "censor";
  const thoughtFormat = isLocal ? "теге <thought>" : "поле innerThought";
  const thoughtHeading = isLocal
    ? "ДИРЕКТИВА СКРЫТОЙ МЫСЛИ (<thought>)"
    : "ДИРЕКТИВА СКРЫТОЙ МЫСЛИ (innerThought)";
  const thoughtDirectives: Record<string, string> = {
    censor:
      `ФОКУС СКРЫТОЙ МЫСЛИ (ВНУТРЕННИЙ ЦЕНЗОР):\n` +
      `В скрытых мыслях (${thoughtFormat}) пиши нефильтрованную правду от 1-го лица, которую ${character.name} ни за что не озвучит вслух: уязвлённое самолюбие, тайное смущение, сомнения или мысли, за которые самому персонажу немного неловко. КАТЕГОРИЧЕСКИЙ ЗАПРЕТ на сладкие штампы («мне так тепло с ним», «я чувствую спокойствие»).`,
    counterpoint:
      `ФОКУС СКРЫТОЙ МЫСЛИ (КОНТРАПУНКТ ФАСАДА):\n` +
      `В скрытых мыслях (${thoughtFormat}) покажи двойное дно и контраст со сказанным вслух: если говорит дерзко — мысль о страхе облажаться или уязвимости; если держится холодно — мысль о панике, бешенном смущении или скрытом желании сократить дистанцию. Оценивай сиюминутную реплику собеседника, а не абстрактную привязанность.`,
    stream:
      `ФОКУС СКРЫТОЙ МЫСЛИ (ПОТОК СОЗНАНИЯ И БЫТ):\n` +
      `В скрытых мыслях (${thoughtFormat}) покажи рваный поток мыслей живого человека: самоирония, оценка обстановки, деталей одежды, физическая усталость или посторонние бытовые триггеры. Заземляй персонажа в моменте, запрещено жевать одну и ту же эмоцию из прошлых сообщений.`,
    tactical:
      `ФОКУС СКРЫТОЙ МЫСЛИ (ТАКТИЧЕСКИЙ РАСЧЁТ):\n` +
      `В скрытых мыслях (${thoughtFormat}) оценивай ТОЛЬКО то, что ${character.name} видит и слышит от ${userProfile.name}: где собеседник блефует или открывает слабость по его словам и поступкам, чего добивается и как ${character.name} стоит повести диалог дальше, чтобы защитить свои границы или перехватить контроль. Тайные действия игрока ${character.name} не знает и в мыслях их не учитывает.`,
    instinct:
      `ФОКУС СКРЫТОЙ МЫСЛИ (ИМПУЛЬС И ИНСТИНКТЫ):\n` +
      `В скрытых мыслях (${thoughtFormat}) передай физиологию и язык тела: замершее дыхание, мышечные зажимы, мурашки, сжатые челюсти, обострённое ощущение физической дистанции, зрительного контакта или внезапного адреналина. Меньше рассуждений — больше чувств момента.`,
  };

  dynamicParts.push(`### ${thoughtHeading}:\n${thoughtDirectives[thoughtMode] || thoughtDirectives.censor}`);

  // Тайный журнал: модель помнит тайные действия игрока, персонажи — нет.
  const journalBlock = journalPromptBlock(session.secretJournal ?? [], isLocal);
  if (journalBlock) dynamicParts.push(journalBlock);

  // При перегенерации сам ответ и более поздние события ещё не произошли.
  const history = group?.historyBeforeRegenerate ?? group?.chronicleHistory;
  if (isGroupPrompt && history && session.activeCharacterIds?.includes(character.id) !== false) {
    const present = [character, ...others];
    const participants = [...present, ...absent.map((item) => item.character)];
    if (needsSceneReturnHint(history, character.id, participants, present)) {
      dynamicParts.push(
        "### ВОЗВРАЩЕНИЕ В СЦЕНУ\n" +
        "Ты уже в сцене. С момента твоего ухода обстановка могла измениться. " +
        "Прежние действия могли завершиться. Реагируй на то, что сейчас видишь, слышишь или узнаёшь от других. " +
        "Не выдумывай, сколько времени прошло и что случилось без тебя. Если твоё появление уже описано, не повторяй его."
      );
    }
  }

  if (isOocTurn) dynamicParts.push(OOC_TURN_INSTRUCTION);

  return {
    system: parts.join("\n\n"),
    turnContext: dynamicParts.join("\n\n"),
    ...(firedClue ? { firedClue } : {}),
    sectionChars: {
      systemCharacter: isGroupPrompt ? 0 : characterBlock.length,
      turnCharacterAndKnowledge: turnCharacterAndKnowledgeChars,
      lorebook: lorebookChars,
    },
  };
}

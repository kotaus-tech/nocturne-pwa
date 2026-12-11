import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ChevronDown,
  MessagesSquare,
  RotateCcw,
  Loader2,
  AlertCircle,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { db, getApiConfig, getPersonaState, resolvePersonaForChat } from "../../db";
import { newId } from "../../utils/id";
import { getCharacterDisplayName } from "../../utils/characterName";
import type {
  ApiConfig,
  ChatSession,
  ChronicleEntry,
  Message,
  UserProfile,
  RelationshipStats,
  RelationshipDelta,
  StoryLogEntry,
  Character,
  Intention,
  SceneSessionPatch,
  SceneShift,
  ThoughtMode,
} from "../../types";
import { computeStatsDelta } from "../../services/metaParser";
import {
  buildPromptParts,
  composeTurnTail,
} from "../../services/promptBuilder";
import { fitHistoryToContext, getSliceForContext } from "../../services/contextWindow";
import { buildNarratorSystemPrompt, sanitizeNarration } from "../../services/narratorPrompt";
import { rollFate } from "../../services/dice";
import { canShowRelationshipToasts } from "../../services/mysteryMode";
import { isNarrativeMetaHidden } from "../../services/narrativePov";
import {
  buildAssistantLabeler,
  buildCharacterIndex,
  buildPersonalTranscriptSince,
  getParticipantMemory,
  intentionSignature,
  isRemoteThreadMessage,
  matchLeftCharacters,
  mergeSceneRelations,
  matchReturnedCharacters,
  nextSpeaker,
  notesSignature,
  OFFSCREEN_TICK_INTERVAL_MAX,
  OFFSCREEN_TICK_INTERVAL_MIN,
  pendingSpeakers,
  projectSceneHistory,
  resolveParticipants,
  resolvePresence,
  resolveSpeaker,
  resolveSpeakerName,
  sceneTurnsSince,
  statsForCharacter,
} from "../../services/groupScene";
import { chooseSpeaker } from "../../services/groupRouter";
import { reduceScenePatch } from "../../services/sessionPatch";
import {
  isExtractionDue,
  groupMessagesByPresence,
  learnedFactPatch,
  requestPersonalExtraction,
  requestPersonalExtractionDetailed,
  requestSegmentedChronicle,
  type PresenceSpan,
} from "../../services/participantMemory";
import { appendExtractedSynopsis, firstUncoveredMessage, getManualSynopsis, getSynopsisEntries, getSynopsisText, joinChronicleEntries, makeSynopsisEntry, projectSceneChronicle, sameSynopsis } from "../../services/sceneChronicle";
import {
  buildOffscreenPatch,
  buildOffscreenRelationsDigest,
  buildOffscreenTickPrompt,
  estimateElapsedTime,
  isOffscreenTickDue,
  requestOffscreenTick,
} from "../../services/offscreenTick";
import { splitLiveSceneReactions, stripUnauthorizedOtherSpeakerTail } from "../../services/liveSceneReactions";
import { unknownFactsForSpeaker } from "../../services/scenarioProjector";
import {
  buildRoleplayTurnDirective,
  isPlayerOocMessage,
  type RoleplayTurnMode,
} from "../../services/turnDirectives";
import {
  isLocalEndpoint,
  messagesToTurns,
  requestRoleplayReply,
  requestSuggestedReplies,
  type LlmUsageStats,
} from "../../services/apiClient";
import { readSessionWithSynopsis, rewindToMessage, saveSessionSynopsis } from "../../utils/sessionActions";
import { formatDateDivider } from "../../utils/date";
import { Avatar } from "../common/Avatar";
import { StatsBadge } from "./StatsBar";
import { StatsPanel } from "./StatsPanel";
import { DirectorPanel } from "./DirectorPanel";
import { ThoughtModal } from "./ThoughtModal";
import { InputBar } from "./InputBar";
import { MessageBubble } from "./MessageBubble";
import { AvatarPreview } from "./AvatarPreview";
import { FATE_REVEAL_MS } from "./FateBadge";
import { NovelReader } from "./NovelReader";
import { CharacterProfileModal } from "./CharacterProfileModal";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { SceneAvatarStack, ScenePresenceBar, ScenePresenceSheet } from "./ScenePresenceBar";
import { PromptDialog } from "../common/PromptDialog";
import { PromptInspectorModal } from "./PromptInspectorModal";
import {
  RelationshipToast,
  type ToastData,
} from "./RelationshipToast";
import {
  buildChronicleTranscript,
  extractMemoriesAndDiary,
  directCompressStoryToSummary,
  extractFullChronicleFromChat,
  previewRawAnswer,
  MemoryExtractionError,
  type ChronicleRefreshSummary,
  type MemoryRefreshSummary,
  type SummaryRefreshResult,
} from "../../services/memoryEngine";
import { renderRoleplayText } from "../../utils/textRenderer";
import { useVisualViewportBox } from "../../utils/useVisualViewportBox";
import {
  characterView,
  narratorView,
  journalEntriesFromMessage,
  resolveRevealedAliases,
  removeJournalEntries,
  removeEntriesForMessage,
  buildNarrateDirective,
  cleanNarration,
  publishedTextOf,
  hasSecretSpans,
} from "../../services/secretChannel";
import { callBackgroundLLM } from "../../services/apiClient";
import type { SecretEntry } from "../../types";
import { cn } from "../../utils/cn";

/** Реплик в ветке, после которых фоновый экстрактор памяти делает запись. */
const MEMORY_EXTRACT_INTERVAL = 8;
/** Сколько раз подряд автозапуск памяти может не сработать, прежде чем замолчать. */
const MEMORY_AUTO_MAX_FAILURES = 3;
/** Сколько новых реплик должно накопиться, чтобы дожать память при выходе. */
const MEMORY_FLUSH_MIN_MESSAGES = 4;
/** Длина причины сбоя в коротком уведомлении. */
const CAUSE_PREVIEW_LIMIT = 120;

/** Короткая причина сбоя для уведомления — одной строкой. */
function describeCause(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  const clean = message.replace(/\s+/g, " ").trim();
  if (!clean) return "неизвестная ошибка";
  return clean.length > CAUSE_PREVIEW_LIMIT
    ? `${clean.slice(0, CAUSE_PREVIEW_LIMIT - 1)}…`
    : clean;
}
const INITIAL_PAGE_SIZE = 35;
const PAGE_STEP = 25;

interface ReadingAnchor {
  sessionId: string;
  messageId: string;
  offset: number;
  progress: number;
}

interface PendingReadingPosition {
  mode: "chat" | "novel";
  anchor: ReadingAnchor | null;
  fallbackScrollTop: number;
}

function TypingBubble({
  name,
  avatarUrl,
  streamedText,
  side = "assistant",
  withAvatar = false,
  idleLabel = "печатает…",
  thinkingLabel = "подбирает слова…",
}: {
  name: string;
  avatarUrl?: string;
  streamedText?: string;
  /** `user` — заглушка игрока: справа, как и его настоящие реплики. */
  side?: "assistant" | "user";
  /** Аватар слева, как у реплик персонажей в групповой сцене. */
  withAvatar?: boolean;
  idleLabel?: string;
  thinkingLabel?: string;
}) {
  const reducedMotion = useReducedMotion();
  const isUserSide = side === "user";

  return (
    <motion.div
      layout
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -6 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "flex w-full min-w-0 items-end gap-2 pt-2.5 scroll-mt-24",
        isUserSide ? "justify-end" : "justify-start"
      )}
    >
      {withAvatar && !isUserSide && (
        <Avatar src={avatarUrl} name={name} size={30} className="shrink-0" />
      )}

      <div
        className={cn(
          "chat-bubble relative min-w-0 max-w-[88%] border px-3.5 pb-2 pt-2 sm:max-w-[78%]",
          isUserSide
            ? "chat-bubble--user rounded-[18px] rounded-br-md border-[var(--message-user-border)] bg-[var(--message-user)]"
            : "chat-bubble--assistant rounded-[18px] rounded-bl-md border-[var(--message-assistant-border)] bg-[var(--message-assistant)] backdrop-blur-md"
        )}
      >
        <div className="mb-0.5 flex items-baseline gap-2 text-[13px]">
          <span className="font-semibold text-content">{name}</span>
          <span className="text-xs font-medium text-accent animate-pulse">
            {streamedText ? "говорит…" : idleLabel}
          </span>
        </div>

        {streamedText ? (
          <div className="rp-text text-[15px] text-content">
            {renderRoleplayText(streamedText)}
            <span className="ml-1 inline-block h-3.5 w-1 translate-y-0.5 rounded-full bg-accent animate-pulse" />
          </div>
        ) : (
          <div className="flex items-center gap-2.5 py-0.5">
            <div className="flex items-center gap-1">
              <span
                className="typing-dot h-2 w-2 rounded-full bg-accent"
                style={{ animationDelay: "0ms" }}
              />
              <span
                className="typing-dot h-2 w-2 rounded-full bg-accent"
                style={{ animationDelay: "200ms" }}
              />
              <span
                className="typing-dot h-2 w-2 rounded-full bg-accent"
                style={{ animationDelay: "400ms" }}
              />
            </div>
            <span className="text-xs italic text-content-muted">{thinkingLabel}</span>
          </div>
        )}
      </div>
    </motion.div>
  );
}

function ErrorBubble({
  character,
  error,
  onRetry,
  onDismiss,
}: {
  character: Character;
  error: string;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.25 }}
      role="alert"
      className="flex w-full min-w-0 justify-start pt-2.5 scroll-mt-24"
    >
      <div className="max-w-[88%] rounded-[18px] rounded-bl-md border border-danger/35 bg-[#1a1218]/90 px-3.5 py-3 backdrop-blur-md sm:max-w-[78%]">
        <div className="mb-1 flex items-baseline gap-2 text-[13px]">
          <span className="font-semibold text-content">{getCharacterDisplayName(character)}</span>
          <span className="text-xs font-semibold text-danger">сбой генерации</span>
        </div>

        <div className="flex items-start gap-2 text-danger">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
            {error}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="btn btn--sm border-warning/40 bg-warning/15 text-warning"
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Повторить запрос</span>
          </button>

          <button type="button" onClick={onDismiss} className="btn btn--ghost btn--sm">
            <X size={14} aria-hidden="true" />
            <span>Закрыть</span>
          </button>
        </div>
      </div>
    </motion.div>
  );
}

export function ChatView({
  sessionId,
  onBack,
  embedded = false,
}: {
  sessionId: string;
  onBack: () => void;
  /**
   * Десктоп, три колонки: чат встроен в страницу рядом со списком, а не
   * закрывает приложение целиком. Панель режиссёра — колонкой справа.
   */
  embedded?: boolean;
}) {
  const session = useLiveQuery(
    () => db.sessions.get(sessionId),
    [sessionId]
  );

  const character = useLiveQuery(
    () => (session ? db.characters.get(session.characterId) : undefined),
    [session?.characterId]
  );

  const allMessages = useLiveQuery(
    () => db.messages.where("sessionId").equals(sessionId).sortBy("timestamp"),
    [sessionId]
  );

  // Групповая сцена: индекс персонажей нужен, чтобы находить автора реплики
  // по message.characterId и собирать список участников по session.characterIds.
  const charactersIndex = useLiveQuery(() => db.characters.toArray(), []);
  const charactersById = useMemo(
    () => buildCharacterIndex(charactersIndex),
    [charactersIndex]
  );

  const sessionCharacterIdsKey = (session?.characterIds ?? []).join(",");

  /** Участники сцены: основной персонаж ветки всегда первый. */
  const participants = useMemo(
    () => resolveParticipants(session, character, charactersById),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [character, sessionCharacterIdsKey, charactersById]
  );

  const isGroupScene = participants.length > 1;

  /** Кто физически в сцене, а кто за кадром (с причиной). */
  const presence = useMemo(
    () => resolvePresence(session, participants),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      participants,
      session?.activeCharacterIds?.join(","),
      session?.absentReasons ? Object.values(session.absentReasons).join("|") : "",
    ]
  );

  const presentCharacters = presence.present;
  const absentCharacters = presence.absent;

  /**
   * Имена остальных героев именно текущего кадра: отсутствующие существуют
   * в составе ветки, но не должны попадать в legacy-вспомогательные prompt-ы
   * как будто находятся рядом.
   */
  const othersInScene = useMemo(
    () =>
      presentCharacters
        .filter((item) => item.id !== character?.id)
        .map((item) => item.name),
    [presentCharacters, character?.id]
  );

  /**
   * Отсутствующие персонажи, чьё дистанционное сообщение ещё без ответа
   * игрока: они временно доступны как адресаты для отдельной ветки переписки.
   */
  const remotePendingCharacters = useMemo(() => {
    if (!allMessages) return [] as Character[];

    const result: Character[] = [];

    for (const { character: absentCharacter } of presence.absent) {
      let lastRemoteIndex = -1;
      let lastUserReplyIndex = -1;

      allMessages.forEach((message, index) => {
        if (
          message.sender === "assistant" &&
          message.characterId === absentCharacter.id &&
          message.remoteKind &&
          !message.isRemoteReply
        ) {
          lastRemoteIndex = index;
        }
        if (
          message.sender === "user" &&
          (message.addressedTo === absentCharacter.id ||
            message.targetCharacterId === absentCharacter.id)
        ) {
          lastUserReplyIndex = index;
        }
      });

      if (lastRemoteIndex !== -1 && lastUserReplyIndex < lastRemoteIndex) {
        result.push(absentCharacter);
      }
    }

    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presence, allMessages]);

  const [visibleLimit, setVisibleLimit] = useState(INITIAL_PAGE_SIZE);
  // Личность игрока: ветка → персонаж → активная персона. Живой запрос, чтобы
  // смена активной персоны подхватывалась без перезахода в чат.
  const personaState = useLiveQuery(() => getPersonaState(), []);

  const userProfile: UserProfile | null = useMemo(() => {
    if (!personaState) return null;

    const persona = resolvePersonaForChat(personaState, [
      session?.personaId,
      character?.defaultPersonaId,
    ]);

    if (!persona) return null;

    return {
      name: persona.name,
      avatarUrl: persona.avatarUrl,
      personaDescription: persona.personaDescription,
    };
  }, [personaState, session?.personaId, character?.defaultPersonaId]);
  const [apiConfig, setApiConfig] = useState<ApiConfig | null>(null);

  const [statsOpen, setStatsOpen] = useState(false);
  /** Лист «Кто в сцене» из стопки аватаров в шапке групповой сцены. */
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [directorOpen, setDirectorOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [lastReplyUsage, setLastReplyUsage] = useState<{
    sessionId: string;
    usage?: LlmUsageStats;
  }>();
  const [novelMode, setNovelMode] = useState(false);
  const novelModeRef = useRef(novelMode);
  const [revealingFateId, setRevealingFateId] = useState<string | null>(null);
  const [thoughtMessage, setThoughtMessage] = useState<Message | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<Pick<Character, "name" | "avatarUrl"> | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  /** Идёт ли сейчас фоновый апкип группы (память/хроника/офскрин-тики). */
  const upkeepRunningRef = useRef(false);
  /** Пропущенные как незначимые фрагменты тоже считаются обработанными. */
  const chronicleCursor = useRef<{ sessionId: string; processedId?: string; attemptedId: string } | null>(null);
  const [sending, setSending] = useState(false);
  // Высота видимой области: при клавиатуре корень чата сжимается, поле ввода остаётся над ней.
  const viewportBox = useVisualViewportBox();
  const [liveStreamedText, setLiveStreamedText] = useState("");
  /** Идёт ход «за меня»: заглушка «печатает» показывает игрока, а не собеседника. */
  const [narratorTyping, setNarratorTyping] = useState<null | "open" | "secret">(null);
  const [streamingCharacterId, setStreamingCharacterId] = useState<string | null>(
    null
  );
  /** Выбранный адресат: его реплику ждём следующей (подсказка «Отвечает: …»). */
  const [targetCharacterId, setTargetCharacterId] = useState<string | null>(null);
  /** Кого уводим из сцены: спрашиваем причину («ушёл в гараж»). */
  const [presencePrompt, setPresencePrompt] = useState<Character | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);
  const metaNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [initializationError, setInitializationError] = useState<string | null>(null);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const lastMsgIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastToastMsgCount = useRef(0);
  const lastExtractedMsgCountRef = useRef(0);
  /** Подряд неудачных автозапусков памяти: после серии автозапуск замолкает. */
  const memoryFailStreakRef = useRef(0);
  /** С какого числа реплик автозапуск памяти снова разрешён после сбоя. */
  const memoryRetryNotBeforeRef = useRef(0);
  /** Сколько реплик ещё не попало в память — нужно для дозаписи при выходе. */
  const unsavedMessagesRef = useRef(0);
  const memoryCompressRef = useRef<(() => Promise<MemoryRefreshSummary | null>) | null>(null);
  const lastStatusRef = useRef("");

  const isNearBottomRef = useRef(true);

  const savedChatPositionRef = useRef<{
    anchor: ReadingAnchor | null;
    scrollTop: number;
  } | null>(null);

  const pendingReadingPositionRef = useRef<PendingReadingPosition | null>(null);
  const reducedMotion = useReducedMotion();

  const totalCount = allMessages?.length ?? 0;

  const messages = useMemo(() => {
    if (!allMessages) return [];
    return allMessages.slice(-visibleLimit);
  }, [allMessages, visibleLimit]);

  const reversedMessages = useMemo(
    () => [...messages].reverse(),
    [messages]
  );

  const hasMore = totalCount > messages.length;

  useEffect(() => {
    let active = true;

    getApiConfig()
      .then((config) => {
        if (active) setApiConfig(config);
      })
      .catch((cause) => {
        if (!active) return;
        setInitializationError(
          cause instanceof Error ? cause.message : "Не удалось прочитать настройки API."
        );
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (session) {
      setNovelMode(!!session.novelMode);

      if (!lastStatusRef.current && session.currentStats?.statusTitle) {
        lastStatusRef.current = session.currentStats.statusTitle;
      }
    }
  }, [session?.id]);

  useEffect(() => {
    setVisibleLimit(INITIAL_PAGE_SIZE);
    setShowScrollBottom(false);
    setAvatarPreview(null);
    setRevealingFateId(null);

    lastToastMsgCount.current = 0;
    lastMsgIdRef.current = null;
    isNearBottomRef.current = true;

    savedChatPositionRef.current = null;
    pendingReadingPositionRef.current = null;
  }, [sessionId]);

  useLayoutEffect(() => {
    novelModeRef.current = novelMode;
  }, [novelMode]);

  useEffect(() => {
    if (!revealingFateId) return;
    const timer = window.setTimeout(() => setRevealingFateId(null), FATE_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [revealingFateId]);

  // Где остановился фоновый экстрактор памяти: ветка помнит это между заходами,
  // иначе память дожималась бы заново при каждом открытии чата.
  useEffect(() => {
    if (!session) return;
    lastExtractedMsgCountRef.current = session.memoryExtractedCount ?? 0;
    memoryFailStreakRef.current = 0;
    memoryRetryNotBeforeRef.current = 0;
  }, [session?.id]);

  // Память дожимается при выходе из ветки: если накопились новые реплики,
  // а авто-экстрактор до них ещё не дошёл, записываем без ожидания.
  useEffect(() => {
    memoryCompressRef.current = compressMemory;
  });

  useEffect(() => {
    unsavedMessagesRef.current = Math.max(
      0,
      (allMessages?.length ?? 0) - lastExtractedMsgCountRef.current
    );
  }, [allMessages?.length]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      if (metaNoticeTimerRef.current) {
        clearTimeout(metaNoticeTimerRef.current);
      }
      // Не оставляем «висящую» генерацию после закрытия ветки.
      abortRef.current?.abort();
      abortRef.current = null;

      // Уходим из ветки — не теряем память: дожимаем её, если накопились
      // реплики, до которых фоновый экстрактор не успел дойти.
      if (unsavedMessagesRef.current >= MEMORY_FLUSH_MIN_MESSAGES) {
        // Сбой (нет сети, ключа, лимит) не страшен: счётчик памяти не сдвинется,
        // и запись повторится при следующем заходе. Но и необработанной ошибкой
        // в консоли он остаться не должен.
        void memoryCompressRef.current?.()?.catch(() => {});
      }
    };
  }, []);

  const updateScrollButton = () => {
    const container = scrollRef.current;
    if (!container) return;

    const distanceToBottom = novelMode
      ? Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop)
      : Math.abs(container.scrollTop);

    isNearBottomRef.current = distanceToBottom < 80;
    setShowScrollBottom(distanceToBottom > 140);
  };

  const scrollToBottom = (smooth = true) => {
    const container = scrollRef.current;
    if (!container) return;

    isNearBottomRef.current = true;
    container.scrollTo({
      top: novelMode ? container.scrollHeight : 0,
      behavior: smooth && !reducedMotion ? "smooth" : "auto",
    });
  };

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;

    updateScrollButton();

    if (hasMore && !novelMode) {
      const currentScroll = Math.abs(container.scrollTop);
      const maxScroll = container.scrollHeight - container.clientHeight;
      const distanceToTop = maxScroll - currentScroll;

      if (distanceToTop < 300) {
        setVisibleLimit((prev) => Math.min(prev + PAGE_STEP, totalCount));
      }
    }
  };

  const captureReadingAnchor = (): ReadingAnchor | null => {
    const container = scrollRef.current;
    if (!container) return null;

    const containerRect = container.getBoundingClientRect();
    const source = novelMode ? allMessages ?? [] : messages;
    const prefix = novelMode ? "novel-msg-" : "msg-";

    let selected: {
      messageId: string;
      top: number;
      height: number;
    } | null = null;

    for (const message of source) {
      const element = document.getElementById(`${prefix}${message.id}`);
      if (!element || !container.contains(element)) continue;

      const rect = element.getBoundingClientRect();
      const isVisible =
        rect.bottom > containerRect.top && rect.top < containerRect.bottom;

      if (isVisible && (!selected || rect.top < selected.top)) {
        selected = {
          messageId: message.id,
          top: rect.top,
          height: rect.height,
        };
      }
    }

    if (!selected) return null;
    const offset = selected.top - containerRect.top;

    return {
      sessionId,
      messageId: selected.messageId,
      offset: Math.max(0, offset),
      progress:
        offset < 0 && selected.height > 0
          ? Math.min(1, Math.max(0, -offset / selected.height))
          : 0,
    };
  };

  useLayoutEffect(() => {
    const pending = pendingReadingPositionRef.current;
    const container = scrollRef.current;

    if (!pending || !container) return;

    const currentMode = novelMode ? "novel" : "chat";
    if (pending.mode !== currentMode) return;

    const anchor = pending.anchor;
    let targetScrollTop = pending.fallbackScrollTop;

    if (anchor && anchor.sessionId === sessionId) {
      const prefix = novelMode ? "novel-msg-" : "msg-";
      const target = document.getElementById(`${prefix}${anchor.messageId}`);

      if (target && container.contains(target)) {
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();

        const desiredOffset =
          anchor.progress > 0
            ? -targetRect.height * anchor.progress
            : anchor.offset;

        targetScrollTop =
          container.scrollTop + targetRect.top - containerRect.top - desiredOffset;
      }
    }

    const previousBehavior = container.style.scrollBehavior;
    container.style.scrollBehavior = "auto";
    container.scrollTop = targetScrollTop;
    container.style.scrollBehavior = previousBehavior;

    pendingReadingPositionRef.current = null;

    const distance = novelMode
      ? Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop)
      : Math.abs(container.scrollTop);

    isNearBottomRef.current = distance < 80;
    setShowScrollBottom(distance > 140);
  }, [novelMode, sessionId, allMessages, visibleLimit]);

  useEffect(() => {
    if (messages.length === 0) return;

    const lastMessage = messages[messages.length - 1];
    let frame: number | null = null;

    if (lastMsgIdRef.current && lastMsgIdRef.current !== lastMessage.id) {
      if (lastMessage.sender === "user") {
        scrollToBottom(true);
      } else if (lastMessage.sender === "assistant" && !novelMode) {
        if (isNearBottomRef.current) {
          frame = requestAnimationFrame(() => {
            const container = scrollRef.current;
            const messageElement = document.getElementById(`msg-${lastMessage.id}`);

            if (container && messageElement && container.contains(messageElement)) {
              messageElement.scrollIntoView({
                behavior: reducedMotion ? "auto" : "smooth",
                block: "start",
              });
            }
          });
        }
      }
    }

    lastMsgIdRef.current = lastMessage.id;

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [messages]);

  useEffect(() => {
    if (!sending || novelMode) return;
    if (isNearBottomRef.current) {
      const container = scrollRef.current;
      if (container && Math.abs(container.scrollTop) > 5) {
        container.scrollTop = 0;
      }
    }
  }, [liveStreamedText, sending, novelMode]);

  /** Короткое служебное уведомление (например, о неразобранном мета-блоке). */
  const showMetaNotice = (message: string) => {
    if (metaNoticeTimerRef.current) clearTimeout(metaNoticeTimerRef.current);
    setMetaNotice(message);
    metaNoticeTimerRef.current = setTimeout(() => setMetaNotice(null), 8000);
  };

  // Ref, а не замыкание: асинхронные ответы не должны увидеть устаревший флаг.
  const mysteryModeRef = useRef(false);
  mysteryModeRef.current = Boolean(session?.mysteryMode);

  const showToast = (data: ToastData) => {
    // В режиме тайны уведомления не создаются, кроме служебных ошибок.
    if (mysteryModeRef.current && !data.essential) return;
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }

    setToast(data);

    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 5000);
  };

  const checkMilestone = (
    oldStats: RelationshipStats,
    newStats: RelationshipStats,
    messageCount: number
  ) => {
    const toastsEnabled = session ? canShowRelationshipToasts(session) : false;
    if (!toastsEnabled) return;

    if (messageCount - lastToastMsgCount.current < 3) return;

    if (
      newStats.statusTitle &&
      newStats.statusTitle !== oldStats.statusTitle &&
      newStats.statusTitle !== lastStatusRef.current
    ) {
      lastStatusRef.current = newStats.statusTitle;
      showToast({
        title: `Новый этап: «${newStats.statusTitle}»`,
        type: "status",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    const crossTier = (firstValue: number, secondValue: number, tier: number) =>
      firstValue < tier && secondValue >= tier;

    if (crossTier(oldStats.affection, newStats.affection, 85)) {
      showToast({
        title: `Глубокая привязанность: «${newStats.statusTitle || "Любовь"}»`,
        type: "affection",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    if (crossTier(oldStats.affection, newStats.affection, 50)) {
      showToast({
        title: `Привязанность растёт: «${newStats.statusTitle || "Сближение"}»`,
        type: "affection",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    if (crossTier(oldStats.affection, newStats.affection, 25)) {
      showToast({
        title: "Первая искра интереса...",
        type: "affection",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    if (crossTier(oldStats.trust, newStats.trust, 75)) {
      showToast({
        title: "Высокое доверие: персонаж открывает душу",
        type: "trust",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    if (crossTier(oldStats.trust, newStats.trust, 40)) {
      showToast({
        title: "Лёд тает: доверие начинает крепнуть",
        type: "trust",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }

    if (crossTier(oldStats.tension, newStats.tension, 55)) {
      showToast({
        title: "Эмоциональное напряжение нарастает...",
        type: "tension",
      });
      lastToastMsgCount.current = messageCount;
      return;
    }
  };

  const isAbortError = (cause: unknown): boolean =>
    cause instanceof DOMException
      ? cause.name === "AbortError"
      : cause instanceof Error && cause.name === "AbortError";

  /** Прерывает текущую генерацию: частичный ответ не сохраняется. */
  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setLiveStreamedText("");
  };

  function trackReply(source: Message | undefined, signal: AbortSignal) {
    const pendingFate = source?.sender === "user" && !source.fate?.revealed
      ? source.fate
      : undefined;
    let revealWrite: Promise<unknown> | undefined;

    const revealFate = (replyText: string) => {
      if (revealWrite || !source || !pendingFate || signal.aborted) return revealWrite;
      const visibleText = replyText.trimStart();
      if (/^(?:<|\[🎲)/u.test(visibleText) || !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(visibleText)) return;

      setRevealingFateId(source.id);
      revealWrite = db.messages.update(source.id, {
        fate: { roll: pendingFate.roll, revealed: true },
      }).catch(() => {
        setErrorMsg("Ответ получен, но результат броска не удалось сохранить.");
      });
      return revealWrite;
    };

    return {
      revealFate,
      onChunk: (chunk: string) => {
        if (signal.aborted) return;
        setLiveStreamedText(chunk);
        if (!novelModeRef.current) void revealFate(chunk);
      },
    };
  }

  const handleGetSuggestions = async (): Promise<string[]> => {
    if (!apiConfig || !character || !userProfile || !messages || !session) {
      return [];
    }

    const recent = messages
      .filter(
        (message) =>
          !isGroupScene ||
          !isRemoteThreadMessage(message, participants, presentCharacters)
      )
      .slice(-14);
    const transcript = recent
      .map(
        (message) =>
          `${speakerName(message)}: ${message.swipes[message.currentSwipeIndex]}`
      )
      .join("\n");

    return await requestSuggestedReplies(
      apiConfig,
      character.name,
      userProfile.name,
      transcript,
      !!session.naturalSpeech,
      session.directorNotes
    );
  };

  if (!session || !character || !userProfile || !apiConfig || !allMessages) {
    return (
      <div
        className={cn(
          "flex w-full flex-col bg-bg text-content",
          embedded
            ? "relative h-full min-h-0"
            : "fixed inset-0 z-40 h-screen supports-[height:100dvh]:h-dvh"
        )}
      >
        <header className="shrink-0 border-b border-white/[0.07] bg-[#0c0f15]/85 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
          <div className="mx-auto flex max-w-4xl items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Вернуться из чата"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-content-secondary hover:bg-white/[0.05]"
            >
              <ArrowLeft size={20} />
            </button>
            <p className="text-xs font-medium text-content-secondary">
              История
            </p>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
          {initializationError ? (
            <div role="alert" className="max-w-md rounded-3xl border border-danger/25 bg-surface p-6 shadow-xl">
              <AlertCircle size={26} className="mb-3 text-danger" />
              <h1 className="text-lg font-semibold text-content">
                Не удалось открыть чат
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-content-secondary [overflow-wrap:anywhere]">
                {initializationError}
              </p>
              <button
                type="button"
                onClick={onBack}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-on-accent"
              >
                <ArrowLeft size={16} />
                Вернуться
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3 text-xs text-content-secondary">
              <Loader2 size={18} className="animate-spin text-accent" />
              <span>Открываем историю…</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // -------------------- Групповая сцена: помощники --------------------

  /** Автор реплики: для групповых сцен — по message.characterId, иначе основной персонаж. */
  const speakerFor = (message: Message): Character =>
    resolveSpeaker(message, character, charactersById);

  /** Имя автора реплики (снимок имени переживает удаление персонажа). */
  const speakerName = (message: Message): string =>
    resolveSpeakerName(message, character, charactersById, userProfile.name);

  const excludeFromGroupChronicle = (message: Message): boolean =>
    Boolean(message.isLiveSceneEcho) || isRemoteThreadMessage(message, participants, presentCharacters);

  function sceneChronicleSpans(snapshot: ChatSession, source: Message[]): PresenceSpan[] {
    const cast = resolveParticipants(snapshot, character, charactersById);
    const { present } = resolvePresence(snapshot, cast);
    const open = characterView(source).filter((message) =>
      !message.isLiveSceneEcho && !isRemoteThreadMessage(message, cast, present) && !isPlayerOocMessage(message)
    );
    return groupMessagesByPresence(open, cast.map(({ id }) => id), speakerName);
  }

  async function commitChronicle(
    snapshot: ChatSession,
    spans: PresenceSpan[],
    start: number,
    end: number,
    entries: ChronicleEntry[],
    mode: "append" | "replace"
  ): Promise<void> {
    await commitPatch({
      chronicleEntriesPatch: { mode, entries },
      sourceKind: "memory_extraction",
      sourceSnapshotAt: Date.now(),
    }, [], [], [], (latest, history) => {
      if (!sameSynopsis(latest, snapshot) ||
          JSON.stringify(sceneChronicleSpans(latest, history.slice(start, end))) !== JSON.stringify(spans)) {
        throw new Error("История изменилась во время сборки хроники. Повторите актуализацию.");
      }
    });
  }

  /** Шкалы отношений конкретного персонажа сцены. */
  /** Две реплики подряд от одного автора — одна серия в ленте. */
  const sameAuthor = (a: Message, b?: Message): boolean =>
    Boolean(b) &&
    a.sender === b!.sender &&
    Boolean(a.remoteKind) === Boolean(b!.remoteKind) &&
    (a.sender !== "assistant" ||
      (a.characterId ?? character?.id) === (b!.characterId ?? character?.id));

  const statsFor = (characterId: string): RelationshipStats =>
    statsForCharacter(session, characterId, charactersById);

  /** Текст последней реплики игрока — нужен роутеру говорящего. */
  const lastUserTextIn = (list: Message[]): string => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const message = list[index];
      if (message.sender === "user") {
        return message.swipes[message.currentSwipeIndex] ?? "";
      }
    }
    return "";
  };

  /** Кто отвечал последним — его ход роутер старается не повторять.
   * Эхо «живой сцены» не делает персонажа «только что говорившим» (§9 ТЗ). */
  const lastAssistantSpeakerId = (list: Message[]): string => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const message = list[index];
      if (message.sender !== "assistant" || message.isLiveSceneEcho) continue;
      if (isRemoteThreadMessage(message, participants, presentCharacters)) continue;
      return message.characterId ?? character.id;
    }
    return character.id;
  };

  /** Другие присутствующие для промпта: отсутствующих описывает блок присутствия. */
  const othersFor = (characterId: string): Character[] =>
    presentCharacters.filter((item) => item.id !== characterId);

  const groupHistoryLabel = buildAssistantLabeler(speakerName);

  /** Адресат следующей реплики: присутствующий либо «дистанционный» контакт. */
  const activeTarget = targetCharacterId
    ? presentCharacters.find((item) => item.id === targetCharacterId) ??
      remotePendingCharacters.find((item) => item.id === targetCharacterId)
    : undefined;

  /**
   * Единая точка применения патчей состояния ветки (ТЗ §2.6, §10):
   * читаем самое свежее состояние, прогоняем через редьюсер и пишем
   * одним обновлением. Побочные дистанционные сообщения добавляются в ленту.
   */
  async function commitPatch(
    patch: SceneSessionPatch,
    appendMessages: Message[] = [],
    updateMessages: { id: string; patch: Partial<Message> }[] = [],
    deleteMessageIds: string[] = [],
    verifySource?: (latest: ChatSession, history: Message[]) => void
  ): Promise<void> {
    if (!session) return;

    // Dexie-транзакция сериализует конкурирующие фоновые патчи: чтение
    // свежей сессии, редукция, запись сессии и добавление сообщений проходят
    // одним атомарным шагом, а не как read → await → last-write-wins.
    await db.transaction("rw", db.sessions, db.messages, async () => {
      const fresh = await db.sessions.get(session.id);
      if (!fresh) return;

      const messages = await db.messages
        .where("sessionId")
        .equals(session.id)
        .sortBy("timestamp");
      verifySource?.(fresh, messages);
      const appendedLastId = appendMessages[appendMessages.length - 1]?.id;

      const { update, remoteMessages } = reduceScenePatch(fresh, patch, {
        participants,
        history: messages,
        // Если за этот же логический шаг добавляется ответ героя, переход
        // за кадр привязываем к его стабильному id, а не к индексу массива.
        lastMessageId:
          appendedLastId ??
          (messages.length > 0 ? messages[messages.length - 1].id : null),
      });

      await db.sessions.update(session.id, update);

      const messagesToAdd = [...appendMessages, ...remoteMessages].map((message) => ({
        ...message,
        sessionId: session.id,
      }));
      if (messagesToAdd.length > 0) {
        await db.messages.bulkAdd(messagesToAdd);
      }
      for (const item of updateMessages) {
        await db.messages.update(item.id, item.patch);
      }
      if (deleteMessageIds.length > 0) {
        await db.messages.bulkDelete(deleteMessageIds);
      }
    });
  }

  const typingCharacter =
    (streamingCharacterId ? charactersById.get(streamingCharacterId) : undefined) ||
    character;

  const isOwnSceneTurn = (message: Message) =>
    message.sender === "assistant" &&
    !message.isLiveSceneEcho &&
    !isRemoteThreadMessage(message, participants, presentCharacters);

  const lastAssistantId = [...allMessages]
    .reverse()
    .find((message) => isOwnSceneTurn(message))?.id;

  const lastMessage = allMessages[allMessages.length - 1];
  const lastAssistantMessage = allMessages.filter(isOwnSceneTurn).pop();

  const isStepped = apiConfig.steppedContextEnabled !== false;
  const currentContextSlice = getSliceForContext(
    allMessages,
    apiConfig.contextWindow,
    isStepped
  );

  async function callModelAndAppend(
    contextMessages: Message[],
    turnMode: RoleplayTurnMode = "normal",
    onlySpeakers?: Character[],
    targetName?: string,
    patchSource: SceneSessionPatch["sourceKind"] = "user_turn",
    replyTo?: Message
  ) {
    if (!apiConfig || !character || !session || !userProfile) return;

    if (apiConfig.mode === "openai" && !apiConfig.baseUrl) {
      setErrorMsg("Укажите Base URL в настройках API.");
      return;
    }

    const isLocal = isLocalEndpoint(apiConfig.baseUrl);
    if (!apiConfig.apiKey && !isLocal) {
      setErrorMsg("Укажите API-ключ в настройках.");
      return;
    }

    setSending(true);
    setLiveStreamedText("");
    setErrorMsg(null);
    isNearBottomRef.current = true;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const isSteppedWindow = apiConfig.steppedContextEnabled !== false;
      const toastsEnabled = canShowRelationshipToasts(session);

      // В групповом чате за ход отвечает один персонаж. Если игрок не выбрал
      // адресата, даём модели ограниченное время на выбор и затем решаем локально.
      let speakers: Character[];
      let turnSceneShift: SceneShift | null = null;

      if (onlySpeakers && onlySpeakers.length > 0) {
        speakers = onlySpeakers;
      } else if (isGroupScene) {
        const pool =
          presentCharacters.length > 0 ? presentCharacters : participants;

        const lastSpeakerId = lastAssistantSpeakerId(contextMessages);

        const lastUserText = lastUserTextIn(characterView(contextMessages));

        const chosen = await chooseSpeaker(
          apiConfig,
          {
            present: pool,
            relations: session.relations?.filter((relation) => relation.visibility !== "private_to_from"),
            intentions: pool
              .map((item) => {
                const intention = getParticipantMemory(session, item.id).intention;
                return intention
                  ? { characterId: item.id, name: item.name, text: intention.text }
                  : null;
              })
              .filter((item): item is NonNullable<typeof item> => item !== null),
            userName: userProfile.name,
            lastUserText,
            lastSpeakerId,
            directorNotes: session.directorNotes,
          },
          controller.signal
        );

        speakers = [chosen];
      } else {
        speakers = [character];
      }
      let workingContext = contextMessages;
      let promptSession = await readSessionWithSynopsis(session.id);
      if (!promptSession) return;
      let appended = 0;

      for (const speaker of speakers) {
        if (controller.signal.aborted) break;

        const recent = getSliceForContext(
          workingContext,
          apiConfig.contextWindow,
          isSteppedWindow
        );
        // SMS/дистанционный контакт видит игрок, но не активные персонажи
        // основной сцены — иначе сам факт сообщения станет метазнанием.
        const sceneRecent = characterView(recent).filter(
          (message) =>
            !isRemoteThreadMessage(message, participants, presentCharacters)
        );
        const sceneHistory = projectSceneHistory(
          sceneRecent, speaker.id, isGroupScene && promptSession.strictPresenceFilter === true
        );
        const worldClueTurn = promptSession.scenarioBible ? sceneTurnsSince(workingContext, null) : undefined;
        const otherNames = isGroupScene && session.liveScene === false
          ? participants.filter((member) => member.id !== speaker.id).map((member) => member.name)
          : [];

        const speakerStats = statsFor(speaker.id);
        const speakerMemory = getParticipantMemory(promptSession, speaker.id);

        // Стабильный префикс — системным сообщением; изменчивый контекст хода
        // уходит в хвост запроса ПОСЛЕ истории (см. composeTurnTail).
        const promptParts = buildPromptParts(
          speaker,
          promptSession,
          userProfile,
          sceneHistory.visibleMessages,
          isLocal,
          isGroupScene
            ? {
                others: othersFor(speaker.id),
                currentStats: speakerStats,
                absent: absentCharacters,
                relations: promptSession.relations,
                chronicleHistory: workingContext,
                personalMemory: {
                  privateNotes: speakerMemory.privateNotes,
                  intention: speakerMemory.intention,
                },
              }
            : undefined,
          turnMode === "normal" && isPlayerOocMessage(sceneHistory.history.at(-1)),
          worldClueTurn
        );
        const systemPrompt = promptParts.system;

        const historyTurns = isGroupScene
          ? messagesToTurns(sceneHistory.history, groupHistoryLabel)
          : messagesToTurns(sceneHistory.history);

        const turnDirective = buildRoleplayTurnDirective(
          turnMode,
          userProfile.name,
          speaker.name
        );
        // Игрок выбрал адресата аватаром: подсказка уходит только в запрос,
        // в истории сообщения её нет. Директива хода и подсказка — один блок.
        const addresseeHint =
          !turnDirective && targetName && speaker.id === speakers[0].id
            ? `[Отвечает: ${speaker.name}. Игрок обратился к нему в первую очередь — отвечай за ${speaker.name}, остальные остаются в сцене.]`
            : null;
        const tail = composeTurnTail(
          promptParts.turnContext,
          turnDirective ?? addresseeHint
        );
        // Окно считается репликами, а контекст модели — токенами: если
        // длинные реплики не влезают, самые старые отрезаются.
        const turns = fitHistoryToContext(historyTurns, {
          system: systemPrompt,
          tail,
          isLocal,
          numCtx: apiConfig.localNumCtx,
          maxTokens: apiConfig.maxTokens,
        });
        if (tail) {
          turns.push({ role: "user", content: tail });
        }

        setStreamingCharacterId(speaker.id);
        setLiveStreamedText("");

        const source = replyTo ?? contextMessages[contextMessages.length - 1];
        const reply = trackReply(
          source?.fate && sceneHistory.visibleMessages.some((item) => item.id === source.id) ? source : undefined,
          controller.signal
        );
        const parsed = await requestRoleplayReply(
          apiConfig,
          systemPrompt,
          turns,
          (chunk) => reply.onChunk(stripUnauthorizedOtherSpeakerTail(chunk, otherNames)),
          speakerStats,
          controller.signal
        );

        if (controller.signal.aborted) break;
        setLastReplyUsage({ sessionId: session.id, usage: parsed.usage });
        if (parsed.metaWarning) showMetaNotice(parsed.metaWarning);

        // Все изменения одного ответа собираем в ОДИН декларативный патч:
        // присутствие, связи, намерение, sceneShift и шкалы применятся
        // атомарно вместе с сообщением ниже.
        const turnPatch: SceneSessionPatch = {
          sourceKind: patchSource,
          sourceSnapshotAt: Date.now(),
        };
        let returnedForToast: Character[] = [];
        let leavingForToast: { character: Character; reason?: string }[] = [];
        let relationChangesForToast: { from: string; to?: string }[] = [];

        // Сцена двигается сама: кто-то мог вернуться, а кто-то — уйти.
        if (parsed.returnedNames?.length || parsed.left?.length) {
          const returning = matchReturnedCharacters(
            parsed.returnedNames ?? [],
            absentCharacters.map((item) => item.character)
          );
          const leaving = matchLeftCharacters(parsed.left ?? [], presentCharacters);
          returnedForToast = returning;
          leavingForToast = leaving;
          const presentIds = new Set(presentCharacters.map((item) => item.id));
          const returningIds = new Set(returning.map((item) => item.id));
          const leavingIds = new Set(leaving.map((item) => item.character.id));

          let nextIds = participants
            .map((item) => item.id)
            .filter(
              (id) =>
                (presentIds.has(id) || returningIds.has(id)) &&
                !leavingIds.has(id)
            );

          // Защита от пустой сцены сохраняется и в основном ходе.
          if (nextIds.length === 0 && presentIds.size > 0) nextIds = [...presentIds];

          if (nextIds.length > 0) {
            const nextReasons = { ...(session.absentReasons ?? {}) };
            for (const id of returningIds) delete nextReasons[id];
            for (const item of leaving) {
              const reason = item.reason?.trim().slice(0, 120);
              if (reason) nextReasons[item.character.id] = reason;
              else delete nextReasons[item.character.id];
            }
            turnPatch.presencePatch = {
              activeCharacterIds: nextIds,
              absentReasons: nextReasons,
            };
          }
        }

        if (parsed.relations?.length) {
          turnPatch.relationsPatch = parsed.relations;
          relationChangesForToast = mergeSceneRelations(
            session.relations ?? [],
            parsed.relations,
            participants
          ).changed;
        }

        // Намерение говорящего: новое замещает старое, `resolved` очищает.
        if (isGroupScene && (parsed.intention || parsed.resolvedIntention)) {
          const nextIntention: Intention | null = parsed.intention
            ? {
                text: parsed.intention.text,
                scope: parsed.intention.scope,
                createdAtMessageId: "",
                origin: "scene",
              }
            : null;
          turnPatch.participantMemoryPatch = {
            [speaker.id]: { intention: nextIntention },
          };
        }

        // Скачок времени/локации: редьюсер инвалидирует намерения по скоупу.
        if (parsed.sceneShift) {
          turnSceneShift = parsed.sceneShift;
          turnPatch.sceneShiftPatch = parsed.sceneShift;
        }

        const newStats = parsed.stats ?? speakerStats;
        turnPatch.statsPatch =
          speaker.id === character.id
            ? { leader: newStats }
            : { participants: { [speaker.id]: newStats } };

        // «Живая сцена»: хвостовые инлайн-реакции других героев отделяются
        // в собственные сообщения-эхо (только отображение, без последствий
        // для шкал/связей/памяти «сказавшего»).
        const cleanedText = stripUnauthorizedOtherSpeakerTail(parsed.text ?? "", otherNames);
        let mainText = cleanedText || "...";
        if (worldClueTurn !== undefined && promptParts.firedClue && cleanedText.trim()) {
          turnPatch.firedCluePatch = { clueId: promptParts.firedClue.clueId, turnIndex: worldClueTurn };
        }
        const echoMessages: Message[] = [];
        // Одна метка времени на реплику и её эхо. Раньше эхо считало «сейчас» до
        // создания основной реплики, и при задержке в пару миллисекунд короткая
        // реакция сортировалась выше длинного ответа.
        const turnTimestamp = Date.now();

        if (isGroupScene && session.liveScene !== false && othersFor(speaker.id).length > 0) {
          const split = splitLiveSceneReactions(mainText, othersFor(speaker.id), speaker.id);
          const matched = split.reactions.filter((reaction) => reaction.character);
          const unmatched = split.reactions.filter((reaction) => !reaction.character);

          if (matched.length > 0) {
            mainText = split.mainText;
            // Нераспознанные имена возвращаем в основной текст — не теряем слова.
            if (unmatched.length > 0) {
              mainText += `\n${unmatched
                .map((reaction) => `— **${reaction.rawName}:** ${reaction.text}`)
                .join("\n")}`;
            }

            matched.forEach((reaction, index) => {
              echoMessages.push({
                id: newId(),
                sessionId: session.id,
                sender: "assistant",
                characterId: reaction.character!.id,
                characterName: reaction.character!.name,
                swipes: [reaction.text],
                currentSwipeIndex: 0,
                presentCharacterIds: presentCharacters.map((item) => item.id),
                isLiveSceneEcho: true,
                // Эхо — следствие основной реплики и всегда идёт после неё.
                timestamp: turnTimestamp + index + 1,
              });
            });
          }
        }

        // Связь нельзя обновлять на основании эха: его текст написал
        // основной говорящий, а не персонаж, которому приписана реакция.
        if (turnPatch.relationsPatch && echoMessages.length > 0) {
          const echoIds = new Set(
            echoMessages
              .map((message) => message.characterId)
              .filter((id): id is string => Boolean(id))
          );
          turnPatch.relationsPatch = turnPatch.relationsPatch.filter((relation) => {
            const from = matchReturnedCharacters([relation.from], participants)[0];
            const to = relation.to
              ? matchReturnedCharacters([relation.to], participants)[0]
              : undefined;
            return !echoIds.has(from?.id ?? "") && !echoIds.has(to?.id ?? "");
          });
          relationChangesForToast = mergeSceneRelations(
            session.relations ?? [],
            turnPatch.relationsPatch,
            participants
          ).changed;
        }

        const assistantMessage: Message = {
          id: newId(),
          sessionId: session.id,
          sender: "assistant",
          characterId: isGroupScene ? speaker.id : undefined,
          characterName: isGroupScene ? speaker.name : undefined,
          presentCharacterIds: isGroupScene
            ? presentCharacters.map((item) => item.id)
            : undefined,
          swipes: [mainText],
          currentSwipeIndex: 0,
          innerThought: parsed.innerThought,
          statsSnapshot: newStats,
          statsDelta: computeStatsDelta(speakerStats, newStats),
          timestamp: turnTimestamp,
        };

        // Намерение возникло именно в этой реплике. Сохраняем стабильный
        // message.id, а не позицию в массиве — это важно для rewind/clone/import.
        const intentionPatch = turnPatch.participantMemoryPatch?.[speaker.id];
        if (intentionPatch?.intention) {
          intentionPatch.intention = {
            ...intentionPatch.intention,
            createdAtMessageId: assistantMessage.id,
          };
        }

        await commitPatch(turnPatch, [assistantMessage, ...echoMessages]);
        if (turnPatch.firedCluePatch && speakers.length > 1) {
          promptSession = await db.sessions.get(session.id) ?? promptSession;
        }
        await reply.revealFate(cleanedText);
        await applyRevealedAliases(session.id, parsed.revealedAliases, session.secretJournal ?? []);
        appended += 1;

        const total = (allMessages?.length ?? 0) + appended;

        if (toastsEnabled && returnedForToast.length > 0) {
          showToast({
            title:
              returnedForToast.length === 1
                ? `${getCharacterDisplayName(returnedForToast[0])} снова в сцене`
                : `В сцену вернулись: ${returnedForToast.map(getCharacterDisplayName).join(", ")}`,
            type: "status",
          });
        } else if (toastsEnabled && leavingForToast.length > 0) {
          showToast({
            title:
              leavingForToast.length === 1
                ? `${getCharacterDisplayName(leavingForToast[0].character)} выходит из сцены`
                : `За кадром: ${leavingForToast.map(({ character }) => getCharacterDisplayName(character)).join(", ")}`,
            type: "status",
          });
        } else if (toastsEnabled && relationChangesForToast.length > 0) {
          showToast({
            title: `Связи обновились: ${relationChangesForToast.length} ${relationChangesForToast.length === 1 ? "пара" : "пары"}`,
            type: "status",
          });
        }

        if (toastsEnabled && parsed.feelingHint && parsed.feelingHint.trim()) {
          showToast({
            title:
              speaker.id === character.id
                ? parsed.feelingHint.trim()
                : `${getCharacterDisplayName(speaker)}: ${parsed.feelingHint.trim()}`,
            type: "feeling",
          });
        } else if (parsed.stats && speaker.id === character.id) {
          checkMilestone(speakerStats, newStats, total);
        }

        workingContext = [...workingContext, assistantMessage, ...echoMessages];
      }

      // Реальное число реплик берём из базы: `allMessages` в замыкании не
      // знает ни о реплике игрока, ни о живых эхо-реакциях этого хода.
      const totalAfter = await db.messages.where("sessionId").equals(session.id).count();

      // В групповой ветке старый лидерский экстрактор не запускаем: его
      // субъективный diary/facts-слой заменён симметричной личной памятью
      // участников и нейтральной общей хроникой. Одиночные чаты работают
      // по прежнему пути без изменений.
      // Сбой не должен повторяться на каждом ходу: каждая попытка — платный
      // запрос с историей. После неудачи ждём всё дольше, а после серии
      // неудач автозапуск отключается до ручного «Актуализировать».
      if (
        !isGroupScene &&
        totalAfter - lastExtractedMsgCountRef.current >= MEMORY_EXTRACT_INTERVAL &&
        memoryFailStreakRef.current < MEMORY_AUTO_MAX_FAILURES &&
        totalAfter >= memoryRetryNotBeforeRef.current
      ) {
        const previousWatermark = lastExtractedMsgCountRef.current;
        lastExtractedMsgCountRef.current = totalAfter;
        unsavedMessagesRef.current = 0;

        // Сбой фоновой памяти раньше гасился молча: игрок видел, что хроника,
        // дневник и якоря не заполняются, но не знал причины. Теперь причина
        // видна коротким уведомлением, а водяной знак откатывается назад —
        // запись повторится на следующем шаге или при выходе из ветки.
        compressMemory().catch((cause) => {
          lastExtractedMsgCountRef.current = Math.min(
            lastExtractedMsgCountRef.current,
            previousWatermark
          );
          if (isAbortError(cause)) return;

          memoryFailStreakRef.current += 1;
          memoryRetryNotBeforeRef.current =
            totalAfter + MEMORY_EXTRACT_INTERVAL * memoryFailStreakRef.current;
          const autoStopped = memoryFailStreakRef.current >= MEMORY_AUTO_MAX_FAILURES;
          const stoppedNote = autoStopped
            ? " Автообновление памяти приостановлено: запустите «Актуализировать» вручную."
            : "";

          showToast({
            // В режиме тайны причина может содержать сырой ответ модели: не показываем.
            title: mysteryModeRef.current
              ? `Память не обновилась. Подробности скрыты режимом тайны.${stoppedNote}`
              : `Память не обновилась: ${describeCause(cause)}${stoppedNote}`,
            type: "status",
            essential: true,
          });
        });
      }

      // Фоновая жизнь группы: личная память, нейтральная хроника, офскрин-тики.
      // Не блокируем ответ игроку: апкип догоняет состояние самостоятельно.
      if (isGroupScene) {
        void runSceneUpkeep(turnSceneShift).catch(() => {});
      }
    } catch (cause) {
      // Отмена пользователем — не ошибка, просто снимаем индикаторы.
      if (!isAbortError(cause)) {
        setErrorMsg(
          cause instanceof Error ? cause.message : "Ошибка при получении ответа."
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSending(false);
      setLiveStreamedText("");
      setStreamingCharacterId(null);
    }
  }

  async function handleRetry() {
    if (!session || sending) return;

    const full = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    if (full.length === 0) return;
    const last = full[full.length - 1];

    if (last && last.sender === "user") {
      const targetId = last.targetCharacterId ?? last.addressedTo;
      if (last.remoteKind) {
        const remote = participants.find((item) => item.id === targetId);
        if (remote) await handleRemoteReply(remote, full, last);
        return;
      }

      const target = presentCharacters.find((item) => item.id === targetId);
      await callModelAndAppend(
        full, "normal", target ? [target] : undefined, target?.name, "regenerate", last
      );
      return;
    }

    // Групповая сцена: если ход прервался на середине, дожимаем тех,
    // кто ещё не ответил на последнюю реплику игрока.
    if (!isGroupScene) return;

    const pending = pendingSpeakers(full, participants, character?.id ?? "");
    if (pending.length === 0) return;

    await callModelAndAppend(full, "normal", pending, undefined, "regenerate");
  }

  /**
   * Фоновая жизнь группы после завершённого хода (ТЗ §3–§5):
   *  - персональная память каждого присутствующего — по «грязному флагу»;
   *  - нейтральная общая хроника вместо синопсиса от первого лица;
   *  - offscreen-тики отсутствующих — по счётчику ходов или скачку времени.
   *
   * Всё асинхронно и не блокирует ответ игроку; каждое изменение проходит
   * через единый редьюсер патчей с защитой от устаревших фоновых записей.
   */
  async function runSceneUpkeep(sceneShift: SceneShift | null): Promise<void> {
    if (!session || !apiConfig || !character || !userProfile || !isGroupScene) return;
    if (upkeepRunningRef.current) return;
    upkeepRunningRef.current = true;

    try {
      // К завершению хода снимки `session` и `allMessages` могли устареть.
      const freshSession = await readSessionWithSynopsis(session.id);
      if (!freshSession) return;
      const freshMessages = await db.messages.where("sessionId").equals(session.id).sortBy("timestamp");
      const freshParticipants = resolveParticipants(freshSession, character, charactersById);
      const { present: freshPresent, absent: freshAbsent } = resolvePresence(freshSession, freshParticipants);
      let chronicleSession = freshSession;
      const nameForMessage = (message: Message) =>
        resolveSpeakerName(message, character, charactersById, userProfile.name);

      // 1. Персональная память присутствующих (лидер — на равных, §12).
      for (const member of freshPresent) {
        const memory = getParticipantMemory(freshSession, member.id);
        const due = isExtractionDue(
          freshMessages,
          freshSession,
          member.id,
          freshParticipants
        );
        if (!due.due) continue;

        const fragment = buildPersonalTranscriptSince(
          characterView(freshMessages),
          member.id,
          due.pointer,
          nameForMessage
        );
        if (!fragment.trim()) continue;

        try {
          const result = await requestPersonalExtraction(
            apiConfig,
            member.name,
            fragment,
            memory.privateNotes,
            memory.intention?.text,
            undefined,
            unknownFactsForSpeaker(freshSession, member.id)
          );

          if (!result) continue;

          const extractionMessageId =
            freshMessages[freshMessages.length - 1]?.id ?? null;
          const extractedIntention = result.intention
            ? {
                ...result.intention,
                createdAtMessageId: extractionMessageId ?? "",
              }
            : null;

          await commitPatch({
            participantMemoryPatch: {
              [member.id]: {
                privateNotes: result.privateNotes,
                intention: extractedIntention,
                lastExtractedMessageId: extractionMessageId,
              },
            },
            factStatePatch: learnedFactPatch(result, member.id),
            baseNotesSignature: notesSignature(memory.privateNotes),
            baseIntentionSignature: intentionSignature(memory.intention),
            sourceKind: "memory_extraction",
            sourceSnapshotAt: Date.now(),
          });
        } catch {
          // Фоновая экстракция — не повод ронять чат.
        }
      }

      // 2. Нейтральная хроника: обновляем синопсис от третьего лица,
      //    только когда накопилось достаточно новых реплик.
      const coveredThrough = new Set(getSynopsisEntries(freshSession).map(({ toMessageId }) => toMessageId));
      const cursor = chronicleCursor.current?.sessionId === freshSession.id ? chronicleCursor.current : null;
      if (cursor?.processedId) coveredThrough.add(cursor.processedId);
      const firstNewMessage = firstUncoveredMessage(freshMessages, coveredThrough);
      const lastAttempt = freshMessages.findIndex(({ id }) => id === cursor?.attemptedId) + 1;
      const extractDue = freshMessages.length - Math.max(firstNewMessage, lastAttempt) >= MEMORY_EXTRACT_INTERVAL;
      if (extractDue && freshMessages.length >= 4) {
        const spans = sceneChronicleSpans(freshSession, freshMessages.slice(firstNewMessage));
        if (spans.length > 0) {
          const attemptedId = freshMessages[freshMessages.length - 1].id;
          chronicleCursor.current = { sessionId: freshSession.id, attemptedId, processedId: cursor?.processedId };
          try {
            const entries = await requestSegmentedChronicle(apiConfig, spans);
            if (entries) {
              if (entries.length > 0) {
                await commitChronicle(freshSession, spans, firstNewMessage, freshMessages.length, entries, "append");
                chronicleSession = await db.sessions.get(freshSession.id) ?? chronicleSession;
              }
              chronicleCursor.current = { sessionId: freshSession.id, attemptedId, processedId: attemptedId };
            }
          } catch {
            // Хроника — фоновая механика, молча пропускаем сбой.
          }
        }
      }

      // 3. Офскрин-тики: каждый отсутствующий получает шанс на развитие.
      if (freshSession.offscreenLifeEnabled !== false) {
        for (const absentEntry of freshAbsent) {
          const member = absentEntry.character;
          const due = isOffscreenTickDue({
            messages: freshMessages,
            session: freshSession,
            characterId: member.id,
            sceneShift,
          });
          if (!due.due) continue;

          const memory = getParticipantMemory(freshSession, member.id);
          const prompt = buildOffscreenTickPrompt({
            characterName: member.name,
            userName: userProfile.name,
            hideNarrativeMeta: isNarrativeMetaHidden(freshSession),
            absentReason: absentEntry.reason,
            privateNotes: memory.privateNotes,
            intentionText: memory.intention?.text,
            chronicle: projectSceneChronicle(chronicleSession, member.id, freshMessages),
            relationsDigest: buildOffscreenRelationsDigest({
              character: member,
              characterName: (id) =>
                charactersById.get(id)?.name ?? "кто-то",
              relations: freshSession.relations,
              stats: statsForCharacter(freshSession, member.id, charactersById),
            }),
            elapsedTime: estimateElapsedTime(
              due.turnsAbsent,
              sceneShift?.time ?? null
            ),
          });

          try {
            const result = await requestOffscreenTick(apiConfig, prompt);
            if (!result) continue;

            const patch = buildOffscreenPatch({
              session: chronicleSession,
              character: member,
              memory,
              result,
              turnsAbsent: due.turnsAbsent,
              lastMessageId: freshMessages[freshMessages.length - 1]?.id ?? null,
            });
            await commitPatch(patch);
            if (patch.chronicleEntriesPatch) {
              chronicleSession = await db.sessions.get(freshSession.id) ?? chronicleSession;
            }
          } catch {
            // Офскрин-тик — фоновая механика, молча пропускаем сбой.
          }
        }
      }
    } finally {
      upkeepRunningRef.current = false;
    }
  }

  /** Ввести персонажа в сцену или убрать его за кадр. */
  async function applyPresence(
    target: Character,
    isPresent: boolean,
    reason?: string
  ) {
    if (!session) return;

    await commitPatch({
      presencePatch: { participant: { id: target.id, isPresent, reason } },
      sourceKind: "user_turn",
      sourceSnapshotAt: Date.now(),
    });

    if (!isPresent && targetCharacterId === target.id) {
      setTargetCharacterId(null);
    }
  }

  /**
   * Сцена живёт сама: модель может вернуть героя из-за кадра (мета-поле
   * `returned`) или, наоборот, увести его по сюжету (`left`). Оба изменения
   * применяем одним обновлением ветки и показываем игроку тостом.
   */
  function handleTogglePresence(target: Character, isPresent: boolean) {
    if (isPresent) {
      void applyPresence(target, true);
      return;
    }

    // Убираем из сцены: спросим причину — она уходит в промпт сцены.
    if (presentCharacters.length <= 1) return;
    setPresencePrompt(target);
  }

  /** Дать ход одному участнику сцены (кнопка у его имени). */
  async function handleRequestTurn(characterId: string) {
    if (!session || sending) return;

    const speaker =
      presentCharacters.find((item) => item.id === characterId) ??
      participants.find(
        (item) => item.id === characterId && presence.present.includes(item)
      );
    if (!speaker) return;

    const full = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    setDirectorOpen(false);
    await callModelAndAppend(full, "initiative", [speaker]);
  }

  /**
   * Изолированный ответ отсутствующего персонажа на дистанционное сообщение
   * игрока (ТЗ §6.3). Контекст ограничен самой веткой переписки: персонаж
   * физически не в сцене и не знает, что там сейчас происходит.
   */
  async function handleRemoteReply(target: Character, full: Message[], replyTo: Message) {
    if (!session || !character || !apiConfig || !userProfile || sending) return;

    setSending(true);
    setLiveStreamedText("");
    setErrorMsg(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // Ветка переписки: дистанционные сообщения персонажа + ответы игрока ему.
      const thread = full
        .filter(
          (message) =>
            (message.sender === "assistant" &&
              message.characterId === target.id &&
              (Boolean(message.remoteKind) ||
                message.isRemoteReply ||
                (message.presentCharacterIds &&
                  !message.presentCharacterIds.includes(target.id)))) ||
            (message.sender === "user" &&
              (message.addressedTo === target.id ||
                message.targetCharacterId === target.id))
        )
        .slice(-12);

      const speakerStats = statsFor(target.id);
      const speakerMemory = getParticipantMemory(session, target.id);
      const isLocal = isLocalEndpoint(apiConfig.baseUrl);

      // Убираем из системного контекста общую сцену, режиссёрские заметки,
      // факты и связи основной ветки: отсутствующий персонаж не должен
      // получить метазнание только из-за дистанционного ответа.
      const remoteSession = {
        ...session,
        isGroup: false,
        characterIds: [],
        activeCharacterIds: undefined,
        absentReasons: {},
        relations: [],
        summary: "",
        manualSynopsis: undefined,
        chronicleEntries: undefined,
        storyLog: [],
        extractedFacts: [],
        directorNotes: "",
      };
      const visibleThread = characterView(thread);
      const isOocTurn = isPlayerOocMessage(visibleThread.at(-1));

      const { system: systemPrompt, turnContext } = buildPromptParts(
        target,
        remoteSession,
        userProfile,
        remoteSession.scenarioBible ? visibleThread : [],
        isLocal,
        {
          others: [], // вне сцены: групповые правила и ростер не добавляются
          currentStats: speakerStats,
          absent: [],
          relations: [],
          personalMemory: {
            privateNotes: speakerMemory.privateNotes,
            intention: speakerMemory.intention,
          },
        },
        isOocTurn
      );

      const remoteDirective = isOocTurn
        ? null
        : `Ты отвечаешь на СМС/сообщение от ${userProfile.name}, находясь ФИЗИЧЕСКИ ВНЕ основной сцены — ты сейчас не там, где происходит основное действие. Отвечай только текстом сообщения, коротко и естественно, как в переписке, а не как в личной встрече. Ты не видишь и не знаешь, что происходит в основной сцене прямо сейчас, если это не было тебе сообщено в этой переписке.`;

      const turns = messagesToTurns(visibleThread);
      const tail = composeTurnTail(turnContext, remoteDirective);
      if (tail) {
        turns.push({ role: "user", content: tail });
      }

      setStreamingCharacterId(target.id);
      const reply = trackReply(
        replyTo.fate && visibleThread.some((item) => item.id === replyTo.id) ? replyTo : undefined,
        controller.signal
      );
      const parsed = await requestRoleplayReply(
        apiConfig,
        systemPrompt,
        turns,
        reply.onChunk,
        speakerStats,
        controller.signal
      );

      if (!controller.signal.aborted) setLastReplyUsage({ sessionId: session.id, usage: parsed.usage });
      if (parsed.metaWarning) showMetaNotice(parsed.metaWarning);

      const newStats = parsed.stats ?? speakerStats;
      const remoteChannel =
        thread
          .slice()
          .reverse()
          .find(
            (message) =>
              message.sender === "assistant" &&
              message.remoteKind &&
              !message.isRemoteReply
          )?.remoteKind ?? "message";

      const replyMessage: Message = {
        id: newId(),
        sessionId: session.id,
        sender: "assistant",
        characterId: target.id,
        characterName: target.name,
        presentCharacterIds: [],
        remoteKind: remoteChannel,
        isRemoteReply: true,
        swipes: [parsed.text || "..."],
        currentSwipeIndex: 0,
        innerThought: parsed.innerThought,
        statsSnapshot: newStats,
        statsDelta: computeStatsDelta(speakerStats, newStats),
        timestamp: Date.now(),
      };

      // Ответ, шкалы и возможное новое намерение — один атомарный
      // логический шаг. Сам персонаж остаётся absent: remote не меняет
      // activeCharacterIds и не возвращает его в обычную маршрутизацию.
      const remotePatch: SceneSessionPatch = {
        statsPatch:
          target.id === character.id
            ? { leader: newStats }
            : { participants: { [target.id]: newStats } },
        sourceKind: "user_turn",
        sourceSnapshotAt: Date.now(),
      };
      if (isGroupScene && (parsed.intention || parsed.resolvedIntention)) {
        remotePatch.participantMemoryPatch = {
          [target.id]: {
            intention: parsed.intention
              ? {
                  text: parsed.intention.text,
                  scope: parsed.intention.scope,
                  createdAtMessageId: replyMessage.id,
                  origin: "scene",
                }
              : null,
          },
        };
      }
      await commitPatch(remotePatch, [replyMessage]);
      await reply.revealFate(parsed.text);

      if (isGroupScene) void runSceneUpkeep(null).catch(() => {});
    } catch (cause) {
      if (!isAbortError(cause)) {
        setErrorMsg(
          cause instanceof Error ? cause.message : "Ошибка при получении ответа."
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSending(false);
      setLiveStreamedText("");
      setStreamingCharacterId(null);
    }
  }

  async function updateSecretJournal(
    sessionId: string,
    updater: (journal: SecretEntry[]) => SecretEntry[]
  ) {
    const fresh = await db.sessions.get(sessionId);
    if (!fresh) return;
    await db.sessions.update(sessionId, {
      secretJournal: updater(fresh.secretJournal ?? []),
    });
  }

  /** Персонаж узнал о тайне (сигнал revealed из мета-блока): запись уходит из журнала. */
  async function applyRevealedAliases(
    sessionId: string,
    aliases: string[] | undefined,
    snapshot: SecretEntry[]
  ) {
    if (!aliases || aliases.length === 0) return;
    const ids = resolveRevealedAliases(snapshot, aliases);
    if (ids.length === 0) return;
    await updateSecretJournal(sessionId, (journal) =>
      removeJournalEntries(journal, ids)
    );
  }

  /**
   * Рассказчик-ведущий: только «ответь за меня» (ход игрока).
   * Персонажи видят только открытую часть; рассказчик видит всё.
   */
  async function runNarratorTurn(request: string, secret = false): Promise<boolean> {
    if (!apiConfig || !character || !session || !userProfile || sending) return false;
    const isLocal = isLocalEndpoint(apiConfig.baseUrl);
    if (!apiConfig.apiKey && !isLocal) {
      setErrorMsg("Укажите API-ключ в настройках.");
      return false;
    }

    setSending(true);
    // Пока пишется ход игрока, «печатает» игрок, а не собеседник.
    setNarratorTyping(secret ? "secret" : "open");
    setErrorMsg(null);
    isNearBottomRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    let continueWithCharacters = false;
    let created = false;
    try {
      const full = await db.messages
        .where("sessionId")
        .equals(session.id)
        .sortBy("timestamp");
      const recent = getSliceForContext(
        full,
        apiConfig.contextWindow,
        apiConfig.steppedContextEnabled !== false
      );
      const view = narratorView(recent);
      const directive = buildNarrateDirective(userProfile.name, request, secret);
      const sceneCast = [character, ...othersFor(character.id)];
      const narratorSession = await db.sessions.get(session.id);
      if (!narratorSession) return false;
      const system = buildNarratorSystemPrompt({
        userProfile,
        scene: sceneCast,
        session: narratorSession,
        recentMessages: view,
      });
      // Реплики персонажей подписаны именами, чтобы модель не путала, кто есть кто.
      const historyTurns = messagesToTurns(view, (message) => speakerName(message));
      const tail = composeTurnTail("", directive);
      const turns = fitHistoryToContext(historyTurns, {
        system,
        tail,
        isLocal,
        numCtx: apiConfig.localNumCtx,
        maxTokens: apiConfig.maxTokens,
      });
      turns.push({ role: "user", content: tail });
      const raw = await callBackgroundLLM(apiConfig, system, turns, {
        signal: controller.signal,
      });
      const text = sanitizeNarration(
        cleanNarration(raw),
        userProfile.name,
        sceneCast.map((item) => item.name)
      );
      if (!text) {
        // Текст возвращается в поле ввода (см. InputBar): запрос не «сгорает».
        setErrorMsg(
          "Не удалось написать ход за вас: модель промолчала или ответила за персонажа. Ваш текст сохранён в поле ввода — попробуйте ещё раз."
        );
        return false;
      }

      const now = Date.now();
      const message: Message = {
        id: newId(),
        sessionId: session.id,
        sender: "user",
        channel: secret ? "secret" : "scene",
        authoredBy: "narrator",
        swipes: [text],
        currentSwipeIndex: 0,
        presentCharacterIds: isGroupScene
          ? presentCharacters.map((item) => item.id)
          : undefined,
        timestamp: now,
      };
      await db.messages.add(message);
      const entries = journalEntriesFromMessage(message);
      if (entries.length > 0) {
        await updateSecretJournal(session.id, (journal) => [
          ...journal,
          ...entries,
        ]);
      }
      continueWithCharacters = !secret;
      created = true;
      await db.sessions.update(session.id, { updatedAt: Date.now() });
    } catch (cause) {
      if (isAbortError(cause)) return false;
      setErrorMsg(describeCause(cause));
      return created;
    } finally {
      setNarratorTyping(null);
      setSending(false);
    }

    if (continueWithCharacters) {
      const full = await db.messages
        .where("sessionId")
        .equals(session.id)
        .sortBy("timestamp");
      await callModelAndAppend(full, "normal");
    }

    return true;
  }

  /** Публикация тайной части: секрет становится открытым, запись журнала удаляется. */
  async function publishSecretMessage(message: Message) {
    if (!session) return;
    const swipes = [...message.swipes];
    const current = swipes[message.currentSwipeIndex] ?? "";
    swipes[message.currentSwipeIndex] = publishedTextOf(current);
    await db.messages.update(message.id, { swipes, channel: "scene" });
    await updateSecretJournal(session.id, (journal) =>
      removeEntriesForMessage(journal, message.id)
    );
  }

  async function handleSend(text: string, withFate: boolean) {
    if (!session) return;

    const target = activeTarget;
    const targetIsRemote = target
      ? !presentCharacters.some((item) => item.id === target.id)
      : false;
    const fate = withFate ? { roll: rollFate().roll, revealed: false } : undefined;

    const userMessage: Message = {
      id: newId(),
      sessionId: session.id,
      sender: "user",
      swipes: [text],
      fate,
      currentSwipeIndex: 0,
      addressedTo: target?.id,
      targetCharacterId: target?.id,
      // Помечаем ответ отсутствующему герою как приватный remote-thread:
      // обычные персонажи не должны увидеть даже пользовательскую часть SMS.
      remoteKind: targetIsRemote ? "message" : undefined,
      presentCharacterIds: isGroupScene
        ? presentCharacters.map((item) => item.id)
        : undefined,
      timestamp: Date.now(),
    };

    await db.messages.add(userMessage);
    await db.sessions.update(session.id, {
      updatedAt: Date.now(),
    });
    const newEntries = journalEntriesFromMessage(userMessage);
    if (newEntries.length > 0) {
      await updateSecretJournal(session.id, (journal) => [
        ...journal,
        ...newEntries,
      ]);
    }

    const full = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    setTargetCharacterId(null);

    // Адресат — отсутствующий персонаж, вышедший на связь дистанционно:
    // отвечаем ему отдельной изолированной веткой переписки (ТЗ §6.3).
    if (target && targetIsRemote) {
      await handleRemoteReply(target, full, userMessage);
      return;
    }

    await callModelAndAppend(
      full, "normal", target ? [target] : undefined, target?.name, "user_turn", userMessage
    );
  }

  async function handleContinue() {
    if (!session || sending) return;

    const full = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    // Группа: «Продолжить» передаёт ход следующему, чтобы он среагировал
    // на услышанное, а не повторял предыдущего.
    if (isGroupScene) {
      const next = nextSpeaker(
        presentCharacters.length > 0 ? presentCharacters : participants,
        lastAssistantSpeakerId(full)
      );

      if (!next) return;

      await callModelAndAppend(full, "continue", [next]);
      return;
    }

    await callModelAndAppend(full, "continue");
  }

  async function handleRegenerate(message: Message) {
    if (!allMessages || !session) return;

    const index = allMessages.findIndex((item) => item.id === message.id);
    const context = allMessages.slice(0, index);
    const isLocal = isLocalEndpoint(apiConfig!.baseUrl);
    // Групповая сцена: переписываем реплику того же персонажа, что её написал.
    const speaker = speakerFor(message);
    const speakerStats = statsFor(speaker.id);

    setSending(true);
    setLiveStreamedText("");
    setErrorMsg(null);
    isNearBottomRef.current = true;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const isSteppedWindow = apiConfig!.steppedContextEnabled !== false;
      const recent = getSliceForContext(
        context,
        apiConfig!.contextWindow,
        isSteppedWindow
      );
      const sceneRecent = characterView(recent).filter(
        (item) =>
          !isRemoteThreadMessage(item, participants, presentCharacters)
      );
      const promptSession = await readSessionWithSynopsis(session.id);
      if (!promptSession) return;
      const sceneHistory = projectSceneHistory(
        sceneRecent, speaker.id, isGroupScene && promptSession.strictPresenceFilter === true
      );
      const worldClueTurn = promptSession.scenarioBible ? sceneTurnsSince(context, null) : undefined;
      const otherNames = isGroupScene && session.liveScene === false
        ? participants.filter((member) => member.id !== speaker.id).map((member) => member.name)
        : [];

      const promptParts = buildPromptParts(
        speaker,
        promptSession,
        userProfile!,
        sceneHistory.visibleMessages,
        isLocal,
        isGroupScene
          ? {
              others: othersFor(speaker.id),
              currentStats: speakerStats,
              absent: absentCharacters,
              relations: promptSession.relations,
              chronicleHistory: allMessages,
              historyBeforeRegenerate: context,
              personalMemory: getParticipantMemory(promptSession, speaker.id),
            }
          : undefined,
        isPlayerOocMessage(sceneHistory.history.at(-1)),
        worldClueTurn
      );
      const systemPrompt = promptParts.system;
      const historyTurns = isGroupScene
        ? messagesToTurns(sceneHistory.history, groupHistoryLabel)
        : messagesToTurns(sceneHistory.history);
      const tail = composeTurnTail(promptParts.turnContext);
      const turns = fitHistoryToContext(historyTurns, {
        system: systemPrompt,
        tail,
        isLocal: isLocalEndpoint(apiConfig!.baseUrl),
        numCtx: apiConfig!.localNumCtx,
        maxTokens: apiConfig!.maxTokens,
      });
      if (tail) {
        turns.push({ role: "user", content: tail });
      }

      setStreamingCharacterId(speaker.id);
      setLiveStreamedText("");

      const parsed = await requestRoleplayReply(
        apiConfig!,
        systemPrompt,
        turns,
        (chunk) => {
          if (!controller.signal.aborted) {
            setLiveStreamedText(stripUnauthorizedOtherSpeakerTail(chunk, otherNames));
          }
        },
        speakerStats,
        controller.signal
      );

      if (controller.signal.aborted) return;
      setLastReplyUsage({ sessionId: session.id, usage: parsed.usage });
      if (parsed.metaWarning) showMetaNotice(parsed.metaWarning);

      // Перегенерация тоже формирует единый патч: состояние сцены и новая
      // свайп-реплика записываются атомарно, без промежуточного состояния.
      const regeneratePatch: SceneSessionPatch = {
        sourceKind: "regenerate",
        sourceSnapshotAt: Date.now(),
      };

      if (parsed.returnedNames?.length || parsed.left?.length) {
        const returning = matchReturnedCharacters(
          parsed.returnedNames ?? [],
          absentCharacters.map((item) => item.character)
        );
        const leaving = matchLeftCharacters(parsed.left ?? [], presentCharacters);
        const presentIds = new Set(presentCharacters.map((item) => item.id));
        const returningIds = new Set(returning.map((item) => item.id));
        const leavingIds = new Set(leaving.map((item) => item.character.id));
        const nextIds = participants
          .map((item) => item.id)
          .filter(
            (id) =>
              (presentIds.has(id) || returningIds.has(id)) &&
              !leavingIds.has(id)
          );
        const nextReasons = { ...(session.absentReasons ?? {}) };
        for (const id of returningIds) delete nextReasons[id];
        for (const item of leaving) {
          const reason = item.reason?.trim().slice(0, 120);
          if (reason) nextReasons[item.character.id] = reason;
          else delete nextReasons[item.character.id];
        }
        if (nextIds.length > 0) {
          regeneratePatch.presencePatch = {
            activeCharacterIds: nextIds,
            absentReasons: nextReasons,
          };
        }
      }

      if (parsed.relations?.length) {
        regeneratePatch.relationsPatch = parsed.relations;
      }
      if (isGroupScene && (parsed.intention || parsed.resolvedIntention)) {
        regeneratePatch.participantMemoryPatch = {
          [speaker.id]: {
            intention: parsed.intention
              ? {
                  text: parsed.intention.text,
                  scope: parsed.intention.scope,
                  createdAtMessageId: message.id,
                  origin: "scene",
                }
              : null,
          },
        };
      }
      if (parsed.sceneShift) regeneratePatch.sceneShiftPatch = parsed.sceneShift;

      const newStats = parsed.stats ?? speakerStats;
      regeneratePatch.statsPatch =
        speaker.id === character!.id
          ? { leader: newStats }
          : { participants: { [speaker.id]: newStats } };

      const cleanedText = stripUnauthorizedOtherSpeakerTail(parsed.text ?? "", otherNames);
      let regeneratedText = cleanedText || "...";
      if (worldClueTurn !== undefined && promptParts.firedClue && cleanedText.trim()) {
        regeneratePatch.firedCluePatch = { clueId: promptParts.firedClue.clueId, turnIndex: worldClueTurn };
      }
      const echoMessages: Message[] = [];
      // Общая метка для реплики и её эхо (см. callModelAndAppend).
      const regeneratedAt = Date.now();
      if (isGroupScene && session.liveScene !== false && othersFor(speaker.id).length > 0) {
        const split = splitLiveSceneReactions(
          regeneratedText,
          othersFor(speaker.id),
          speaker.id
        );
        const matched = split.reactions.filter((reaction) => reaction.character);
        const unmatched = split.reactions.filter((reaction) => !reaction.character);
        if (matched.length > 0) {
          regeneratedText = split.mainText;
          if (unmatched.length > 0) {
            regeneratedText += `\n${unmatched
              .map((reaction) => `— **${reaction.rawName}:** ${reaction.text}`)
              .join("\n")}`;
          }
          matched.forEach((reaction, echoIndex) => {
            echoMessages.push({
              id: newId(),
              sessionId: session.id,
              sender: "assistant",
              characterId: reaction.character!.id,
              characterName: reaction.character!.name,
              swipes: [reaction.text],
              currentSwipeIndex: 0,
              presentCharacterIds: presentCharacters.map((item) => item.id),
              isLiveSceneEcho: true,
              timestamp: regeneratedAt + echoIndex + 1,
            });
          });
        }
      }

      if (regeneratePatch.relationsPatch && echoMessages.length > 0) {
        const echoIds = new Set(
          echoMessages
            .map((item) => item.characterId)
            .filter((id): id is string => Boolean(id))
        );
        regeneratePatch.relationsPatch = regeneratePatch.relationsPatch.filter((relation) => {
          const from = matchReturnedCharacters([relation.from], participants)[0];
          const to = relation.to
            ? matchReturnedCharacters([relation.to], participants)[0]
            : undefined;
          return !echoIds.has(from?.id ?? "") && !echoIds.has(to?.id ?? "");
        });
      }

      // Эхо-реакции, шедшие сразу за этой репликой, относились к прежнему
      // варианту ответа. Без удаления они остаются над новым вариантом, а
      // рядом появляются свежие реакции.
      const staleEchoIds: string[] = [];
      for (const item of allMessages.slice(index + 1)) {
        if (!item.isLiveSceneEcho) break;
        staleEchoIds.push(item.id);
      }

      const newSwipes = [...message.swipes, regeneratedText];
      await commitPatch(
        regeneratePatch,
        echoMessages,
        [
          {
            id: message.id,
            patch: {
              swipes: newSwipes,
              currentSwipeIndex: newSwipes.length - 1,
              innerThought: parsed.innerThought,
              statsSnapshot: newStats,
              statsDelta: computeStatsDelta(speakerStats, newStats),
              timestamp: regeneratedAt,
            },
          },
        ],
        staleEchoIds
      );
      await applyRevealedAliases(session.id, parsed.revealedAliases, session.secretJournal ?? []);

      const toastsEnabled = canShowRelationshipToasts(session);

      if (toastsEnabled && parsed.feelingHint && parsed.feelingHint.trim()) {
        showToast({
          title:
            speaker.id === character!.id
              ? parsed.feelingHint.trim()
              : `${getCharacterDisplayName(speaker)}: ${parsed.feelingHint.trim()}`,
          type: "feeling",
        });
      }
    } catch (cause) {
      if (!isAbortError(cause)) {
        setErrorMsg(
          cause instanceof Error ? cause.message : "Ошибка регенерации."
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSending(false);
      setLiveStreamedText("");
      setStreamingCharacterId(null);
    }
  }

  async function compressMemory(): Promise<MemoryRefreshSummary | null> {
    if (!allMessages || !session || !apiConfig || !character || !userProfile) {
      return null;
    }

    // Группа больше не отправляет старый субъективный facts/diary extractor:
    // он не умеет различать общую хронику и личный слой участника. Кнопка
    // ручного обновления в group flow остаётся рабочей, но обновляет только
    // нейтральный summary через тот же безопасный путь.
    // Групповая сцена: у каждого участника своя ЛИЧНАЯ память (заметки и
    // намерение), общей остаётся только хроника. Раньше кнопка в этом случае
    // лишь переадресовывала в панель режиссёра, где обновлялась хроника, а
    // личные заметки не трогались вовсе — разделы «Память» и «Дневник»
    // оставались пустыми при любом провайдере. Теперь кнопка делает работу:
    // извлекает личную память основного персонажа ветки.
    if (isGroupScene) {
      if (allMessages.length < 3) {
        return {
          facts: 0,
          diaryEntries: 0,
          hasSceneEvent: false,
          scope: "group",
          skippedReason:
            "Пока слишком мало сообщений: память появится после нескольких реплик.",
        };
      }

      const freshMessages = await db.messages
        .where("sessionId")
        .equals(session.id)
        .sortBy("timestamp");
      const nameForMessage = (message: Message) =>
        resolveSpeakerName(message, character, charactersById, userProfile.name);
      const fragment = buildPersonalTranscriptSince(
        characterView(freshMessages),
        character.id,
        null,
        nameForMessage,
        32
      );

      if (!fragment.trim()) {
        return {
          facts: 0,
          diaryEntries: 0,
          hasSceneEvent: false,
          scope: "group",
          skippedReason: `В этой сцене ещё нет сообщений, которые видит ${character.name}.`,
        };
      }

      const freshSession = await db.sessions.get(session.id) ?? session;
      const memory = getParticipantMemory(freshSession, character.id);
      const { result, raw } = await requestPersonalExtractionDetailed(
        apiConfig,
        character.name,
        fragment,
        memory.privateNotes,
        memory.intention?.text,
        undefined,
        unknownFactsForSpeaker(freshSession, character.id)
      );

      if (!result) {
        throw new MemoryExtractionError(
          `Модель не вернула личную память (${character.name}) в формате JSON. ` +
            `Ответ модели: «${previewRawAnswer(raw)}»`,
          raw
        );
      }

      const extractionMessageId = freshMessages[freshMessages.length - 1]?.id ?? null;
      const extractedIntention = result.intention
        ? { ...result.intention, createdAtMessageId: extractionMessageId ?? "" }
        : null;

      await commitPatch({
        participantMemoryPatch: {
          [character.id]: {
            privateNotes: result.privateNotes,
            intention: extractedIntention,
            lastExtractedMessageId: extractionMessageId,
          },
        },
        factStatePatch: learnedFactPatch(result, character.id),
        baseNotesSignature: notesSignature(memory.privateNotes),
        baseIntentionSignature: intentionSignature(memory.intention),
        sourceKind: "memory_extraction",
        sourceSnapshotAt: Date.now(),
      });

      return {
        facts: result.privateNotes.length,
        diaryEntries: result.privateNotes.length > 0 ? 1 : 0,
        hasSceneEvent: false,
        scope: "group",
      };
    }

    // Функция вызывается сразу после хода из замыкания старого рендера: `session`
    // и `allMessages` в нём ещё без только что добавленных реплик. Читаем
    // актуальное состояние из базы, иначе память отстаёт на ход, а счётчик
    // порога занижается и экстрактор запускается (и тратит токены) раньше срока.
    const sessionAtStart = await readSessionWithSynopsis(session.id);
    if (!sessionAtStart) return null;
    const freshAll = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    if (freshAll.length < 3) {
      return {
        facts: 0,
        diaryEntries: 0,
        hasSceneEvent: false,
        scope: "solo",
        skippedReason: "Пока слишком мало сообщений: память появится после нескольких реплик.",
      };
    }

    const start = firstUncoveredMessage(freshAll, getSynopsisEntries(sessionAtStart).map(({ toMessageId }) => toMessageId));
    const targetMessages = characterView(freshAll.slice(start)).slice(-20);
    if (!targetMessages.length) {
      return { facts: 0, diaryEntries: 0, hasSceneEvent: false, scope: "solo", skippedReason: "После синопсиса пока нет новых реплик." };
    }

    const transcript = targetMessages
      .map(
        (message) =>
          `${speakerName(message)}: ${message.swipes[message.currentSwipeIndex]}`
      )
      .join("\n");

    try {
      const existingFacts = (sessionAtStart.extractedFacts || []).map((fact) => ({
        keys: fact.keys,
        content: fact.content,
        isPinned: fact.isPinned ?? false,
      }));

      const result = await extractMemoriesAndDiary(
        apiConfig,
        character.name,
        userProfile.name,
        transcript,
        existingFacts,
        othersInScene
      );

      const updatedFacts = result.activeFacts.map((fact) => ({
        id: newId(),
        keys: fact.keys || [],
        content: fact.content,
        createdAt: Date.now(),
        isPinned: fact.isPinned ?? false,
      }));

      const saved = await db.transaction("rw", db.sessions, async () => {
        const latest = await db.sessions.get(session.id);
        if (!latest) return null;
        const diary = latest.diary ?? [];
        const synopsis = appendExtractedSynopsis(latest, sessionAtStart, result.summary ?? "", targetMessages);
        await db.sessions.update(session.id, {
          ...synopsis,
          ...(synopsis ? { storyLog: [...(latest.storyLog ?? []), {
            id: newId(), timestamp: Date.now(), text: result.summary.trim(),
          }] } : {}),
          diary: [...diary, {
            id: newId(), timestamp: Date.now(), entryNumber: diary.length + 1, thought: result.diaryThought, mood: result.mood,
          }],
          extractedFacts: updatedFacts,
          memoryExtractedCount: freshAll.length,
          updatedAt: Date.now(),
        });
        return { hasSceneEvent: Boolean(synopsis) };
      });
      if (!saved) return null;

      lastExtractedMsgCountRef.current = freshAll.length;
      memoryFailStreakRef.current = 0;
      memoryRetryNotBeforeRef.current = 0;
      unsavedMessagesRef.current = 0;

      // Видно, что память действительно пишется (и сколько записей ушло).
      if (canShowRelationshipToasts(session)) {
        showToast({
          title: `Память обновлена: ${updatedFacts.length} якорей, дневник${saved.hasSceneEvent ? " и синопсис" : ""}`,
          type: "status",
        });
      }

      return {
        facts: updatedFacts.length,
        diaryEntries: 1,
        hasSceneEvent: saved.hasSceneEvent,
        scope: "solo",
      };
    } catch (cause) {
      console.error("Memory extract error:", cause);
      throw cause;
    }
  }

  async function handleRefreshSummary(): Promise<SummaryRefreshResult | null> {
    if (!session || !apiConfig || !character || !userProfile) return null;
    const snapshot = await readSessionWithSynopsis(session.id);
    if (!snapshot) return null;
    const previousSummary = getSynopsisText(snapshot);
    const manual = getManualSynopsis(snapshot);

    if (isGroupScene) {
      const freshMessages = await db.messages
        .where("sessionId")
        .equals(session.id)
        .sortBy("timestamp");
      const start = manual ? firstUncoveredMessage(freshMessages, [manual.toMessageId]) : 0;
      const spans = sceneChronicleSpans(snapshot, freshMessages.slice(start));
      if (!spans.length) return manual ? { summary: previousSummary, changed: false } : null;

      const entries = await requestSegmentedChronicle(apiConfig, spans);
      if (entries === null) {
        throw new Error(
          "Модель не вернула хронику с корректными номерами фрагментов. Повторите актуализацию."
        );
      }

      const summaryText = joinChronicleEntries(manual ? [manual, ...entries] : entries);
      await commitChronicle(snapshot, spans, start, freshMessages.length, entries, "replace");
      const processedId = freshMessages[freshMessages.length - 1].id;
      chronicleCursor.current = { sessionId: snapshot.id, attemptedId: processedId, processedId };
      return { summary: summaryText, changed: summaryText !== previousSummary };
    }

    const generated = snapshot.chronicleEntries?.filter((entry) => !entry.manual) ?? [];
    if (manual && !generated.length) return { summary: previousSummary, changed: false };
    const storyLogText = (snapshot.storyLog || [])
      .map((event, index) => `Эпизод ${index + 1}: ${event.text}`)
      .join("\n");

    const sourceText = manual ? joinChronicleEntries(generated) : previousSummary || storyLogText.trim() || "Начало истории.";

    try {
      const freshSummary = await directCompressStoryToSummary(
        apiConfig,
        character.name,
        userProfile.name,
        sourceText,
        othersInScene
      );

      if (!freshSummary.trim()) {
        throw new Error(
          "Модель не прислала текст синопсиса. Повторите запрос или выберите другую модель."
        );
      }

      const summaryText = await db.transaction("rw", db.sessions, db.messages, async () => {
        const latest = await db.sessions.get(session.id);
        if (!latest || !sameSynopsis(latest, snapshot)) {
          throw new Error("Синопсис изменился во время актуализации. Повторите её при необходимости.");
        }
        let chronicleEntries = latest.chronicleEntries;
        if (generated.length) {
          const history = await db.messages.where("sessionId").equals(latest.id).sortBy("timestamp");
          const entry = makeSynopsisEntry({ ...latest, chronicleEntries: generated }, freshSummary, history);
          entry.fromMessageId = generated[0].fromMessageId;
          entry.toMessageId = generated.at(-1)?.toMessageId;
          chronicleEntries = [entry];
        }
        const summary = chronicleEntries?.length ? getSynopsisText({ manualSynopsis: manual, chronicleEntries }) : freshSummary.trim();
        await db.sessions.update(latest.id, { summary, chronicleEntries, updatedAt: Date.now() });
        return summary;
      });

      return { summary: summaryText, changed: summaryText !== previousSummary };
    } catch (cause) {
      console.error("Refresh summary error:", cause);
      throw cause;
    }
  }

  async function handleRebuildChronicle(): Promise<ChronicleRefreshSummary | null> {
    if (!allMessages || !session || !apiConfig || !character || !userProfile) {
      return null;
    }

    const { messages: sourceMessages, transcript } = buildChronicleTranscript(allMessages, speakerName, {
      numbered: true,
      exclude: isGroupScene ? excludeFromGroupChronicle : undefined,
    });
    if (sourceMessages.length < 2) {
      return { episodes: 0, skippedReason: "Для хроники нужно хотя бы два сообщения." };
    }

    try {
      const rawEpisodes = await extractFullChronicleFromChat(
        apiConfig,
        character.name,
        userProfile.name,
        transcript,
        othersInScene
      );

      if (rawEpisodes.length === 0) {
        throw new Error(
          "Модель не вернула ни одного эпизода для хроники. Повторите запрос или выберите другую модель."
        );
      }

      const firstMessageTime =
        sourceMessages[0]?.timestamp || Date.now() - 3600000;

      const lastMessageTime =
        sourceMessages[sourceMessages.length - 1]?.timestamp || Date.now();

      const timeStep =
        (lastMessageTime - firstMessageTime) /
        Math.max(1, rawEpisodes.length - 1);

      const newStoryLog: StoryLogEntry[] = rawEpisodes.map((text, index) => ({
        id: newId(),
        timestamp: Math.round(firstMessageTime + index * timeStep),
        text: text.replace(/^\d+[\.\)]\s*/, "").trim(),
      }));

      await db.sessions.update(session.id, {
        storyLog: newStoryLog,
        updatedAt: Date.now(),
      });

      return { episodes: newStoryLog.length };
    } catch (cause) {
      console.error("Rebuild chronicle error:", cause);
      throw cause;
    }
  }

  async function handleToggleNovelMode() {
    if (!session) return;

    const next = !novelMode;
    const container = scrollRef.current;

    if (next) {
      const anchor = captureReadingAnchor();

      savedChatPositionRef.current = {
        anchor,
        scrollTop: container?.scrollTop ?? 0,
      };

      pendingReadingPositionRef.current = {
        mode: "novel",
        anchor,
        fallbackScrollTop: 0,
      };
    } else {
      const savedPosition = savedChatPositionRef.current;

      pendingReadingPositionRef.current = {
        mode: "chat",
        anchor: savedPosition?.anchor ?? null,
        fallbackScrollTop: savedPosition?.scrollTop ?? 0,
      };
    }

    setNovelMode(next);

    await db.sessions.update(session.id, {
      novelMode: next,
    });
  }

  const handleUpdateThoughtMode = async (mode: ThoughtMode) => {
    if (!session) return;
    await db.sessions.update(session.id, { thoughtMode: mode });
  };

  const stats = session.currentStats;

  /**
   * Последний сдвиг шкал каждого участника: берём самый свежий ответ
   * соответствующего персонажа. Если данных об ответе нет (старые сообщения
   * или ответ без мета-блока) — оставляем undefined и панель ничего не
   * показывает; подтягивать более старые дельты нельзя, это был бы уже
   * не «последний ответ».
   *
   * Важно: это обычное вычисление, а не useMemo — компонент выше делает
   * ранний return, пока данные не загрузились, и любой хук после этой
   * точки ломает порядок хуков между рендерами («Rendered more hooks»).
   * Цикл дешёвый: обрывается на первом ответе каждого участника.
   */
  const lastStatsDeltas: Record<string, RelationshipDelta | undefined> = {};

  for (let index = allMessages.length - 1; index >= 0; index -= 1) {
    const message = allMessages[index];
    if (
      message.sender !== "assistant" ||
      message.isLiveSceneEcho ||
      isRemoteThreadMessage(message, participants, presentCharacters)
    ) {
      continue;
    }

    const speakerId = message.characterId ?? character.id;
    if (speakerId in lastStatsDeltas) continue;

    lastStatsDeltas[speakerId] = message.statsDelta;
  }

  const activeWallpaper = session.wallpaperUrl || character.wallpaperUrl;
  const blurValue = session.wallpaperBlur ?? 0;
  const dimValue = session.wallpaperDim ?? 0.55;

  const characterTagline =
    character.tagline?.trim() ||
    character.genre?.trim() ||
    (character.tags && character.tags.length > 0 ? character.tags.join(" · ") : "") ||
    (!session.mysteryMode && session.currentStats?.statusTitle) ||
    "";

  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-row overflow-hidden bg-[#090b10] text-content",
        embedded
          ? "relative h-full min-h-0"
          : "fixed inset-0 z-40 h-screen supports-[height:100dvh]:h-dvh"
      )}
      style={
        !embedded && viewportBox.height !== null
          ? { height: `${viewportBox.height}px`, top: `${viewportBox.top}px`, bottom: "auto" }
          : undefined
      }
    >
      {/* Колонка чата; справа от неё на десктопе встаёт панель режиссёра. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {activeWallpaper && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
        >
          <img
            src={activeWallpaper}
            alt=""
            draggable={false}
            className="h-full w-full object-cover object-center"
            style={{
              filter: blurValue ? `blur(${blurValue}px)` : undefined,
              transform: blurValue ? "scale(1.08)" : undefined,
            }}
          />
          <div
            className="absolute inset-0 bg-[#090b10]"
            style={{ opacity: dimValue }}
          />
        </div>
      )}

      {/* Шапка чата: назад, кто в сцене, название, отношения, режиссёр */}
      <header className="relative z-20 shrink-0 border-b border-white/[0.06] bg-panel/90 pt-[env(safe-area-inset-top)] backdrop-blur-2xl">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-1 px-1.5 sm:gap-1.5 sm:px-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="Вернуться из чата"
            title="Назад"
            className={cn("btn btn--ghost btn--round", embedded && "hidden")}
          >
            <ArrowLeft size={22} aria-hidden="true" />
          </button>

          {isGroupScene && (
            <SceneAvatarStack
              present={presentCharacters.length > 0 ? presentCharacters : participants}
              hasRemoteContact={remotePendingCharacters.length > 0}
              onClick={() => setPresenceOpen(true)}
              label={`Кто в сцене: ${presentCharacters.length} из ${participants.length}`}
            />
          )}

          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl py-1 pl-1 text-left"
          >
            {!isGroupScene && (
              <Avatar
                src={character.avatarUrl}
                name={getCharacterDisplayName(character)}
                size={38}
                className="shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold leading-tight text-content transition-colors group-hover:text-accent-soft-text">
                {getCharacterDisplayName(character)}
              </p>
              <p
                className={cn(
                  "truncate text-xs leading-tight",
                  remotePendingCharacters.length > 0 ? "text-sky-200" : "text-content-secondary"
                )}
              >
                {isGroupScene
                  ? remotePendingCharacters.length > 0
                    ? `новое сообщение: ${remotePendingCharacters.map(getCharacterDisplayName).join(", ")}`
                    : `в кадре: ${
                        presentCharacters.map(getCharacterDisplayName).join(", ") || "никого"
                      }${absentCharacters.length > 0 ? ` · за кадром ${absentCharacters.length}` : ""}`
                  : characterTagline}
              </p>
            </div>
          </button>

          <StatsBadge
            stats={stats}
            onClick={() => setStatsOpen(true)}
            mysteryHidden={!!session.mysteryMode}
          />

          <button
            type="button"
            // На десктопе панель — колонка справа: кнопка её и открывает, и прячет.
            onClick={() => setDirectorOpen((prev) => (embedded ? !prev : true))}
            aria-label="Панель режиссёра"
            aria-pressed={embedded ? directorOpen : undefined}
            title={embedded && directorOpen ? "Скрыть панель режиссёра" : "Панель режиссёра"}
            className={cn("btn btn--ghost btn--round", embedded && directorOpen && "bg-accent-soft text-accent-soft-text")}
          >
            <SlidersHorizontal size={21} aria-hidden="true" />
          </button>
        </div>

        {isGroupScene && (
          <ScenePresenceBar
            cast={participants}
            present={presentCharacters}
            disabled={sending}
            onToggle={(target, isPresent) => void applyPresence(target, isPresent)}
          />
        )}
        <RelationshipToast toast={toast} className="absolute top-full mt-3" />
      </header>

      {/* Лента сообщений */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={cn(
          "relative z-10 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain",
          !novelMode && "flex flex-col-reverse"
        )}
      >
        {novelMode ? (
          <NovelReader
            messages={allMessages}
            character={character}
            userProfile={userProfile}
            resolveSpeakerName={(message) => getCharacterDisplayName(speakerFor(message))}
            revealingFateId={revealingFateId}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col-reverse gap-1 px-2.5 py-4 sm:px-6">
            {sending &&
              (narratorTyping ? (
                <TypingBubble
                  name={userProfile.name}
                  avatarUrl={userProfile.avatarUrl}
                  side="user"
                  idleLabel={narratorTyping === "secret" ? "действует тайно…" : "пишет ход…"}
                  thinkingLabel={
                    narratorTyping === "secret"
                      ? "продумывает тайный ход…"
                      : "подбирает слова…"
                  }
                />
              ) : (
                <TypingBubble
                  name={getCharacterDisplayName(typingCharacter)}
                  avatarUrl={typingCharacter.avatarUrl}
                  streamedText={liveStreamedText}
                  withAvatar
                />
              ))}

            {errorMsg && (
              <ErrorBubble
                character={character}
                error={errorMsg}
                onRetry={() => void handleRetry()}
                onDismiss={() => setErrorMsg(null)}
              />
            )}

            {reversedMessages.map((message, index) => {
              const previousMessage = reversedMessages[index + 1];
              const nextMessage = index > 0 ? reversedMessages[index - 1] : undefined;
              const isNewDay =
                !previousMessage ||
                new Date(message.timestamp).toDateString() !==
                  new Date(previousMessage.timestamp).toDateString();
              // Серия реплик одного автора: имя над первой, аватар у последней,
              // между сериями — отступ побольше (как в мессенджерах).
              const startsSeries = isNewDay || !sameAuthor(message, previousMessage);
              const endsSeries =
                !nextMessage ||
                !sameAuthor(message, nextMessage) ||
                new Date(message.timestamp).toDateString() !==
                  new Date(nextMessage.timestamp).toDateString();

              return (
                <React.Fragment key={message.id}>
                  <div className={cn(startsSeries && "pt-2.5")}>
                  <MessageBubble
                    groupScene={isGroupScene}
                    showName={startsSeries}
                    showAvatar={endsSeries}
                    onPreviewAvatar={setAvatarPreview}
                    animateFate={message.id === revealingFateId}
                    message={message}
                    character={speakerFor(message)}
                    userProfile={userProfile}
                    isLastAssistant={message.id === lastAssistantId}
                    isLastUser={
                      message.id === lastMessage?.id &&
                      lastMessage?.sender === "user"
                    }
                    disableTypewriter={apiConfig?.streamEnabled !== false}
                    onRetry={handleRetry}
                    onEdit={async (text) => {
                      const swipes = [...message.swipes];
                      swipes[message.currentSwipeIndex] = text;
                      await db.messages.update(message.id, { swipes });
                    }}
                    onDelete={() => setPendingDeleteId(message.id)}
                    onSwipe={async (direction) => {
                      const next = message.currentSwipeIndex + direction;
                      if (next < 0 || next >= message.swipes.length) return;
                      await db.messages.update(message.id, {
                        currentSwipeIndex: next,
                      });
                    }}
                    onRegenerate={() => handleRegenerate(message)}
                    mysteryHidden={!!session.mysteryMode}
                    onShowThought={() => setThoughtMessage(message)}
                    onPublish={
                      message.channel === "secret" ||
                      hasSecretSpans(message.swipes[message.currentSwipeIndex] ?? "")
                        ? () => void publishSecretMessage(message)
                        : undefined
                    }
                  />
                  </div>

                  {isNewDay && (
                    <div className="flex justify-center pb-1 pt-3">
                      <span className="rounded-full bg-black/35 px-3 py-1 text-xs font-medium text-content-secondary backdrop-blur-md">
                        {formatDateDivider(message.timestamp)}
                      </span>
                    </div>
                  )}
                </React.Fragment>
              );
            })}

            {hasMore && (
              <div className="flex justify-center py-3">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimit((prev) => Math.min(prev + PAGE_STEP, totalCount))
                  }
                  className="btn btn--secondary btn--sm"
                >
                  <MessagesSquare size={14} />
                  <span>Показать предыдущие сообщения</span>
                </button>
              </div>
            )}

            {allMessages.length === 0 && !sending && !errorMsg && (
              <div className="glass-card mx-auto my-12 max-w-sm p-8 text-center backdrop-blur-xl">
                <MessagesSquare size={28} className="mx-auto mb-3 text-accent" />
                <p className="text-sm font-semibold text-zinc-100">
                  В этой ветке пока нет сообщений
                </p>
                <p className="mt-1 text-xs text-content-secondary">
                  Напишите реплику или передайте ход персонажу.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Нижняя консоль ввода */}
      <div className="relative z-20 shrink-0 border-t border-white/[0.06] bg-panel/90 backdrop-blur-2xl">
        <div className="relative mx-auto max-w-3xl">
          {showScrollBottom && (
            <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-end px-4 pb-3">
              <button
                type="button"
                onClick={() => scrollToBottom(true)}
                title="К последним сообщениям"
                aria-label="К последним сообщениям"
                className="btn btn--secondary btn--round pointer-events-auto bg-sheet/90 shadow-xl backdrop-blur-xl"
              >
                <ChevronDown size={22} aria-hidden="true" />
              </button>
            </div>
          )}

          {metaNotice && (
            <div
              role="status"
              className="mx-3 mb-2 flex items-start gap-2 rounded-2xl border border-warning/25 bg-warning/[0.08] px-3 py-2 text-[11px] leading-relaxed text-warning"
            >
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span className="flex-1">{metaNotice}</span>
              <button
                type="button"
                onClick={() => setMetaNotice(null)}
                aria-label="Скрыть уведомление"
                className="shrink-0 rounded-lg px-1.5 text-warning/70 hover:text-warning"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <InputBar
            onSend={handleSend}
            onNarrate={(hint, secret) => runNarratorTurn(hint, secret)}
            onOpenDirector={() => setDirectorOpen(true)}
            onRequestSuggestions={handleGetSuggestions}
            onContinue={handleContinue}
            onStop={handleStop}
            sending={sending}
            characterName={getCharacterDisplayName(character)}
            groupScene={isGroupScene}
            novelMode={novelMode}
            onToggleNovelMode={() => void handleToggleNovelMode()}
            participants={
              isGroupScene
                ? [
                    ...presentCharacters.map((item) => ({
                      id: item.id,
                      name: item.name,
                      displayName: item.displayName,
                      avatarUrl: item.avatarUrl,
                      remote: false,
                    })),
                    ...remotePendingCharacters.map((item) => ({
                      id: item.id,
                      name: item.name,
                      displayName: item.displayName,
                      avatarUrl: item.avatarUrl,
                      remote: true,
                    })),
                  ]
                : undefined
            }
            targetId={activeTarget?.id ?? null}
            onSelectTarget={setTargetCharacterId}
          />
        </div>
      </div>
      </div>

      {isGroupScene && (
        <ScenePresenceSheet
          open={presenceOpen}
          onClose={() => setPresenceOpen(false)}
          cast={participants}
          present={presentCharacters}
          remoteIds={remotePendingCharacters.map((item) => item.id)}
          absentReasons={session.absentReasons}
          disabled={sending}
          onToggle={handleTogglePresence}
        />
      )}

      <StatsPanel
        open={statsOpen}
        onClose={() => setStatsOpen(false)}
        mysteryHidden={!!session.mysteryMode}
        stats={stats}
        delta={lastStatsDeltas[character.id]}
        participants={
          isGroupScene
            ? participants.map((item) => ({
                id: item.id,
                name: getCharacterDisplayName(item),
                avatarUrl: item.avatarUrl,
                stats: statsFor(item.id),
                delta: lastStatsDeltas[item.id],
              }))
            : undefined
        }
        activeParticipantId={character.id}
      />

      <DirectorPanel
        docked={embedded}
        open={directorOpen}
        onClose={() => setDirectorOpen(false)}
        session={session}
        messageCount={totalCount}
        onUpdateNotes={(notes) =>
          db.sessions.update(session.id, { directorNotes: notes })
        }
        onUpdateSummary={(summary) =>
          saveSessionSynopsis(session.id, summary)
        }
        onUpdateDim={(dim) =>
          db.sessions.update(session.id, { wallpaperDim: dim })
        }
        onUpdateBlur={(blur) =>
          db.sessions.update(session.id, { wallpaperBlur: blur })
        }
        onUpdateWallpaper={(url) =>
          db.sessions.update(session.id, { wallpaperUrl: url })
        }
        onToggleDynamicEvents={(enabled) =>
          db.sessions.update(session.id, {
            dynamicEvents: enabled,
            suspenseMode: enabled ? false : session.suspenseMode,
          })
        }
        onToggleSuspenseMode={(enabled) =>
          db.sessions.update(session.id, {
            suspenseMode: enabled,
            dynamicEvents: enabled ? false : session.dynamicEvents,
          })
        }
        onToggleNaturalSpeech={(enabled) =>
          db.sessions.update(session.id, { naturalSpeech: enabled })
        }
        onToggleToasts={(enabled) =>
          db.sessions.update(session.id, {
            showRelationshipToasts: enabled && !session.mysteryMode,
          })
        }
        onTogglePacing={(enabled) =>
          db.sessions.update(session.id, { realisticPacing: enabled })
        }
        onUpdateThoughtMode={handleUpdateThoughtMode}
        onRequestTurn={(characterId) => void handleRequestTurn(characterId)}
        onTogglePresence={(characterId, isPresent, reason) => {
          const target = participants.find((item) => item.id === characterId);
          if (!target) return;
          void applyPresence(target, isPresent, reason);
        }}
        onToggleLiveScene={(enabled) => {
          void commitPatch({
            settingsPatch: { liveScene: enabled },
            sourceKind: "user_turn",
            sourceSnapshotAt: Date.now(),
          });
        }}
        onUpdateParticipantMemory={(characterId, patch) =>
          commitPatch({
            participantMemoryPatch: { [characterId]: patch },
            sourceKind: "user_turn",
            sourceSnapshotAt: Date.now(),
          })
        }
        onToggleOffscreenLife={(enabled) => {
          void commitPatch({
            settingsPatch: { offscreenLifeEnabled: enabled },
            sourceKind: "user_turn",
            sourceSnapshotAt: Date.now(),
          });
        }}
        onUpdateOffscreenInterval={(interval) => {
          if (!Number.isFinite(interval)) return;
          const normalizedInterval = Math.min(
            OFFSCREEN_TICK_INTERVAL_MAX,
            Math.max(OFFSCREEN_TICK_INTERVAL_MIN, Math.round(interval))
          );
          void commitPatch({
            settingsPatch: { offscreenTickInterval: normalizedInterval },
            sourceKind: "user_turn",
            sourceSnapshotAt: Date.now(),
          });
        }}
        onApplyScenePatch={commitPatch}
        presentIds={presentCharacters.map((item) => item.id)}
        sending={sending}
        onOpenInspector={() => setInspectorOpen(true)}
        onCompressMemory={compressMemory}
        onRefreshSummary={handleRefreshSummary}
      />

      <ConfirmDialog
        open={pendingDeleteId !== null}
        tone="danger"
        title="Удалить эту и все последующие реплики?"
        description="История ветки будет откатана до выбранного сообщения. Восстановить удалённое нельзя."
        confirmLabel="Удалить"
        onClose={() => setPendingDeleteId(null)}
        onConfirm={async () => {
          if (!pendingDeleteId) return;
          await rewindToMessage(session.id, pendingDeleteId, false);
          lastExtractedMsgCountRef.current = Math.min(
            lastExtractedMsgCountRef.current,
            Math.max(0, allMessages.length - 1)
          );
          setPendingDeleteId(null);
        }}
      />

      <PromptDialog
        open={presencePrompt !== null}
        title={`Убрать ${presencePrompt ? getCharacterDisplayName(presencePrompt) : "персонажа"} из сцены?`}
        description="Персонаж уходит за кадр: он не сможет отвечать, и модель не будет говорить за него. Причину можно указать — она попадёт в контекст сцены."
        label="Где он сейчас"
        placeholder="ушёл в гараж, спит, уехал…"
        initialValue={
          presencePrompt
            ? session.absentReasons?.[presencePrompt.id] ?? ""
            : ""
        }
        confirmLabel="Убрать из сцены"
        onClose={() => setPresencePrompt(null)}
        onConfirm={async (reason) => {
          const target = presencePrompt;
          setPresencePrompt(null);
          if (target) await applyPresence(target, false, reason);
        }}
      />

      <AvatarPreview character={avatarPreview} onClose={() => setAvatarPreview(null)} />

      <ThoughtModal
        open={!!thoughtMessage && !session.mysteryMode}
        onClose={() => setThoughtMessage(null)}
        thought={session.mysteryMode ? "" : thoughtMessage?.innerThought ?? ""}
        // В группе мысль принадлежит автору реплики, а не лидеру ветки.
        characterName={getCharacterDisplayName(thoughtMessage ? speakerFor(thoughtMessage) : character)}
        avatarUrl={thoughtMessage ? speakerFor(thoughtMessage).avatarUrl : character.avatarUrl}
        timestamp={thoughtMessage?.timestamp}
      />

      <CharacterProfileModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        character={character}
        session={session}
        messageCount={totalCount}
        onManualExtractMemory={compressMemory}
        onRebuildChronicle={handleRebuildChronicle}
        onDeleteFact={async (factId) => {
          const updated = (session.extractedFacts || []).filter(
            (fact) => fact.id !== factId
          );
          await db.sessions.update(session.id, { extractedFacts: updated });
        }}
        onAddFact={async (content) => {
          const newFact = {
            id: newId(),
            keys: ["Ручное"],
            content,
            createdAt: Date.now(),
            isPinned: true,
          };
          const updated = [...(session.extractedFacts || []), newFact];
          await db.sessions.update(session.id, { extractedFacts: updated });
        }}
        onTogglePinFact={async (factId) => {
          const updated = (session.extractedFacts || []).map((fact) =>
            fact.id === factId ? { ...fact, isPinned: !fact.isPinned } : fact
          );
          await db.sessions.update(session.id, { extractedFacts: updated });
        }}
        onUpdateFact={async (factId, content) => {
          const updated = (session.extractedFacts || []).map((fact) =>
            fact.id === factId ? { ...fact, content } : fact
          );
          await db.sessions.update(session.id, { extractedFacts: updated });
        }}
        onDeleteStoryEvent={async (eventId) => {
          const updated = (session.storyLog || []).filter(
            (event) => event.id !== eventId
          );
          await db.sessions.update(session.id, { storyLog: updated });
        }}
        onDeleteDiaryEntry={async (entryId) => {
          const updated = (session.diary || []).filter(
            (entry) => entry.id !== entryId
          );
          await db.sessions.update(session.id, { diary: updated });
        }}
      />

      {apiConfig && userProfile && (
        <PromptInspectorModal
          open={inspectorOpen}
          onClose={() => setInspectorOpen(false)}
          character={character}
          session={session}
          userProfile={userProfile}
          apiConfig={apiConfig}
          contextMessages={currentContextSlice}
          chronicleHistory={inspectorOpen ? allMessages : undefined}
          currentTurnIndex={inspectorOpen && session.scenarioBible ? sceneTurnsSince(allMessages ?? [], null) : undefined}
          lastAssistantMessage={lastAssistantMessage}
          participants={participants}
          absent={absentCharacters}
          speakerId={lastAssistantMessage?.characterId ?? character.id}
          lastUsage={lastReplyUsage?.sessionId === session.id ? lastReplyUsage.usage : undefined}
        />
      )}
    </div>
  );
}

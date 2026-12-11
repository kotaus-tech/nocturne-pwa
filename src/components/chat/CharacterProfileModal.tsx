import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  User,
  Sparkles,
  ScrollText,
  Heart,
  Brain,
  Trash2,
  Loader2,
  Wand2,
  Pin,
  PinOff,
  Plus,
  Pencil,
  Check,
  X,
  RotateCw,
  AlertTriangle,
  Copy,
  Info,
} from "lucide-react";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { ImagePromptModal } from "../common/ImagePromptModal";
import type { Character, ChatSession } from "../../types";
import {
  MemoryExtractionError,
  type ChronicleRefreshSummary,
  type MemoryRefreshSummary,
} from "../../services/memoryEngine";
import { copyTextToClipboard } from "../../utils/clipboard";
import { cn } from "../../utils/cn";
import { getCharacterDisplayName } from "../../utils/characterName";
import { MysteryPlaceholder } from "../common/MysteryPlaceholder";

/**
 * Сообщение под вкладками персонажа. Общее для всех вкладок (Память, Дневник,
 * Хроника): раньше ошибка рисовалась только внутри вкладки «Память», а кнопка
 * «Актуализировать» есть ещё и в «Дневнике» — поэтому сбой выглядел как
 * «покрутилось и ничего не произошло».
 */
type MemoryFeedback = {
  kind: "error" | "success" | "info";
  text: string;
  /** Сырой ответ модели — показываем, когда он есть: причина видна без консоли. */
  raw?: string;
};

/** Склонение: 1 якорь, 2 якоря, 5 якорей. */
function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

interface Props {
  open: boolean;
  onClose: () => void;
  character: Character;
  session: ChatSession;
  messageCount?: number;
  onManualExtractMemory?: () => Promise<MemoryRefreshSummary | null>;
  onRebuildChronicle?: () => Promise<ChronicleRefreshSummary | null>;
  onDeleteFact?: (factId: string) => void;
  onAddFact?: (content: string) => void;
  onTogglePinFact?: (factId: string) => void;
  onUpdateFact?: (factId: string, content: string) => void;
  onDeleteStoryEvent?: (eventId: string) => void;
  onDeleteDiaryEntry?: (entryId: string) => void;
}

type ProfileTab = "bio" | "story" | "diary" | "facts";

const TABS: {
  key: ProfileTab;
  label: string;
  icon: typeof User;
}[] = [
  { key: "bio", label: "Анкета", icon: User },
  { key: "story", label: "Хроника", icon: ScrollText },
  { key: "diary", label: "Дневник", icon: Heart },
  { key: "facts", label: "Память", icon: Brain },
];

function getMessageNoun(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;

  if (mod100 >= 11 && mod100 <= 19) return "сообщений";
  if (mod10 === 1) return "сообщение";
  if (mod10 >= 2 && mod10 <= 4) return "сообщения";
  return "сообщений";
}

interface EmptyStateProps {
  icon: typeof User;
  title: string;
  description?: string;
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-3 py-9 text-center">
      <span
        aria-hidden="true"
        className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 text-accent"
      >
        <Icon size={23} strokeWidth={1.6} />
      </span>

      <p className="text-base font-medium text-content-secondary">
        {title}
      </p>

      {description && (
        <p className="mt-2 max-w-md text-sm leading-relaxed text-content-muted">
          {description}
        </p>
      )}
    </div>
  );
}

const ACTION_BUTTON = "btn btn--accent btn--sm min-h-10 shrink-0";

const ICON_BUTTON = "btn btn--ghost btn--round h-9 min-h-9 w-9 shrink-0 text-content-muted";

export function CharacterProfileModal({
  open,
  onClose,
  character,
  session,
  messageCount = 0,
  onManualExtractMemory,
  onRebuildChronicle,
  onDeleteFact,
  onAddFact,
  onTogglePinFact,
  onUpdateFact,
  onDeleteStoryEvent,
  onDeleteDiaryEntry,
}: Props) {
  const [activeTab, setActiveTab] = useState<ProfileTab>("bio");
  const [loadingExtract, setLoadingExtract] = useState(false);
  const [loadingChronicle, setLoadingChronicle] = useState(false);
  const [memoryFeedback, setMemoryFeedback] = useState<MemoryFeedback | null>(null);
  const [chronicleFeedback, setChronicleFeedback] = useState<MemoryFeedback | null>(null);
  const [copiedRaw, setCopiedRaw] = useState(false);
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [newFactContent, setNewFactContent] = useState("");

  const [editingFactId, setEditingFactId] = useState<string | null>(
    null
  );
  const [editFactContent, setEditFactContent] = useState("");

  const id = useId();
  const tabListRef = useRef<HTMLDivElement>(null);

  // Режим тайны: дневник, хроника, личная память и факты показываются заглушками.
  const mystery = Boolean(session.mysteryMode);
  const diary = session.diary || [];
  const storyLog = session.storyLog || [];

  // Личная память участника групповой сцены. В группе субъективные мысли
  // хранятся здесь (participantMemory), а не в общих session.diary /
  // session.extractedFacts — поэтому разделы «Память» и «Дневник» выглядели
  // пустыми, хотя память собиралась.
  const personalMemory = session.participantMemory?.[character.id] ?? null;
  const personalNotes = personalMemory?.privateNotes ?? [];
  const personalIntention = personalMemory?.intention ?? null;

  // Существующая сортировка: закреплённые факты первыми.
  const facts = [...(session.extractedFacts || [])].sort((a, b) => {
    if (Boolean(a.isPinned) === Boolean(b.isPinned)) return 0;
    return a.isPinned ? -1 : 1;
  });

  const handleExtract = async () => {
    if (!onManualExtractMemory || loadingExtract) return;

    setLoadingExtract(true);
    setMemoryFeedback(null);
    setCopiedRaw(false);

    try {
      const result = await onManualExtractMemory();

      if (!result) {
        setMemoryFeedback({
          kind: "info",
          text: "Данные этой ветки ещё не загрузились — попробуйте ещё раз.",
        });
      } else if (result.skippedReason) {
        setMemoryFeedback({ kind: "info", text: result.skippedReason });
      } else if (result.scope === "group") {
        setMemoryFeedback({
          kind: "success",
          text:
            `Личная память обновлена (${getCharacterDisplayName(character)}): ` +
            `${result.facts} ${plural(result.facts, "заметка", "заметки", "заметок")}. ` +
            "Общая хроника обновляется кнопкой в панели режиссёра.",
        });
      } else {
        const parts = [
          `${result.facts} ${plural(result.facts, "якорь", "якоря", "якорей")}`,
        ];
        if (result.diaryEntries > 0) parts.push("запись в дневник");
        if (result.hasSceneEvent) parts.push("событие сцены");
        setMemoryFeedback({
          kind: "success",
          text: `Память обновлена: ${parts.join(" · ")}.`,
        });
      }
    } catch (cause) {
      // Раньше ошибка уходила в никуда: индикатор гас, а разделы памяти
      // оставались прежними — со стороны это выглядело как «кнопка не работает».
      setMemoryFeedback({
        kind: "error",
        text:
          cause instanceof Error && cause.message
            ? cause.message
            : "Не удалось обновить память и дневник.",
        raw:
          cause instanceof MemoryExtractionError && cause.rawAnswer
            ? cause.rawAnswer
            : undefined,
      });
    } finally {
      setLoadingExtract(false);
    }
  };

  const handleRebuildChronicleClick = async () => {
    if (!onRebuildChronicle || loadingChronicle) return;

    setLoadingChronicle(true);
    setChronicleFeedback(null);
    setCopiedRaw(false);

    try {
      const result = await onRebuildChronicle();

      if (!result) {
        setChronicleFeedback({
          kind: "info",
          text: "Данные этой ветки ещё не загрузились — попробуйте ещё раз.",
        });
      } else if (result.skippedReason) {
        setChronicleFeedback({ kind: "info", text: result.skippedReason });
      } else {
        setChronicleFeedback({
          kind: "success",
          text: `Хроника обновлена: ${result.episodes} ${plural(
            result.episodes,
            "эпизод",
            "эпизода",
            "эпизодов"
          )}.`,
        });
      }
    } catch (cause) {
      setChronicleFeedback({
        kind: "error",
        text:
          cause instanceof Error && cause.message
            ? cause.message
            : "Не удалось собрать хронику по диалогу.",
        raw:
          cause instanceof MemoryExtractionError && cause.rawAnswer
            ? cause.rawAnswer
            : undefined,
      });
    } finally {
      setLoadingChronicle(false);
    }
  };

  const handleAddManualFact = (event: FormEvent) => {
    event.preventDefault();

    if (!newFactContent.trim() || !onAddFact) return;

    onAddFact(newFactContent.trim());
    setNewFactContent("");
  };

  const handleStartEdit = (factId: string, content: string) => {
    setEditingFactId(factId);
    setEditFactContent(content);
  };

  const handleCancelEdit = () => {
    setEditingFactId(null);
    setEditFactContent("");
  };

  const handleSaveEdit = (factId: string) => {
    if (!editFactContent.trim() || !onUpdateFact) return;

    onUpdateFact(factId, editFactContent.trim());
    setEditingFactId(null);
    setEditFactContent("");
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number;

    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % TABS.length;
        break;
      case "ArrowLeft":
        nextIndex = (index - 1 + TABS.length) % TABS.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = TABS.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    setActiveTab(TABS[nextIndex].key);

    const buttons =
      tabListRef.current?.querySelectorAll<HTMLButtonElement>(
        "[role='tab']"
      );

    buttons?.[nextIndex]?.focus({ preventScroll: true });
  };

  const hasBio = Boolean(
    character.description ||
      character.personality ||
      character.scenario
  );

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        variant="sheet"
        size="lg"
        title={getCharacterDisplayName(character)}
      >
        <div className="space-y-4">
          <header className="flex items-center gap-3.5">
            <Avatar src={character.avatarUrl} name={getCharacterDisplayName(character)} size={60} ring />
            <div className="min-w-0 flex-1">
              {character.tagline && (
                <p className="line-clamp-2 text-sm leading-snug text-zinc-300">{character.tagline}</p>
              )}
              <p className="mt-0.5 truncate text-[13px] text-content-muted">
                {session.title ? `${session.title} · ` : ""}
                <span className="tabular-nums">
                  {messageCount} {getMessageNoun(messageCount)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPromptModalOpen(true)}
              aria-label="Промпт для арта"
              title="Промпт для арта"
              className="btn btn--accent btn--round h-10 min-h-10 w-10"
            >
              <Wand2 size={18} aria-hidden="true" />
            </button>
          </header>

          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Разделы профиля и памяти"
            className="grid grid-cols-4 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]"
          >
            {TABS.map(({ key, label }, index) => {
              const selected = activeTab === key;

              return (
                <button
                  key={key}
                  id={`${id}-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`${id}-panel-${key}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(key)}
                  onKeyDown={(event) =>
                    handleTabKeyDown(event, index)
                  }
                  className={cn(
                    "min-h-10 min-w-0 rounded-[11px] px-1 text-[13px] font-semibold whitespace-nowrap",
                    "transition-colors motion-reduce:transition-none",
                    selected ? "bg-accent-solid text-on-accent" : "text-content-secondary hover:text-content"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div
            id={`${id}-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`${id}-tab-${activeTab}`}
            tabIndex={0}
            className="min-w-0 rounded-xl"
          >
            {/* Итог обновления виден из любой вкладки: кнопка «Актуализировать»
                есть и в «Дневнике», и в «Памяти», и в «Хронике», поэтому ошибка
                не должна прятаться в одной из них. */}
            {[chronicleFeedback, memoryFeedback]
              .filter((item): item is MemoryFeedback => Boolean(item))
              .map((item, index) => (
                <div
                  key={`${item.kind}-${index}`}
                  role={item.kind === "error" ? "alert" : "status"}
                  className={cn(
                    "mb-5 rounded-xl border p-3.5",
                    item.kind === "error" && "border-danger/30 bg-danger/5",
                    item.kind === "success" && "border-success/30 bg-success/5",
                    item.kind === "info" && "border-border bg-surface-2"
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    {item.kind === "error" ? (
                      <AlertTriangle
                        size={16}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-danger"
                      />
                    ) : item.kind === "success" ? (
                      <Check
                        size={16}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-success"
                      />
                    ) : (
                      <Info
                        size={16}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-content-muted"
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "text-sm leading-relaxed",
                          item.kind === "error" ? "text-danger" : "text-content"
                        )}
                      >
                        {item.text}
                      </p>

                      {item.raw && (
                        <div className="mt-2">
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextToClipboard(item.raw || "");
                              setCopiedRaw(true);
                              window.setTimeout(() => setCopiedRaw(false), 2000);
                            }}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-2.5 py-1 text-xs font-semibold text-content-secondary hover:bg-surface-3"
                          >
                            {copiedRaw ? (
                              <Check size={13} aria-hidden="true" className="text-success" />
                            ) : (
                              <Copy size={13} aria-hidden="true" />
                            )}
                            {copiedRaw ? "Скопировано" : "Скопировать ответ модели"}
                          </button>
                          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-3 p-2.5 text-xs leading-relaxed text-content-secondary">
                            {item.raw.slice(0, 4000)}
                          </pre>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}

            {activeTab === "bio" && (
              <div className="space-y-4">
                {hasBio ? (
                  <>
                    {character.description && (
                      <section>
                        <h4 className="section-label mb-1.5 ml-1">Внешность и описание</h4>

                        <p className="glass-card whitespace-pre-wrap px-3.5 py-3 text-[15px] leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                          {character.description}
                        </p>
                      </section>
                    )}

                    {character.personality && (
                      <section>
                        <h4 className="section-label mb-1.5 ml-1">Характер и повадки</h4>

                        {mystery ? (
                          <MysteryPlaceholder lines={3} />
                        ) : (
                          <p className="glass-card whitespace-pre-wrap px-3.5 py-3 text-[15px] leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                            {character.personality}
                          </p>
                        )}
                      </section>
                    )}

                    {character.scenario && (
                      <section>
                        <h4 className="section-label mb-1.5 ml-1">Сценарий</h4>

                        {mystery ? (
                          <MysteryPlaceholder lines={3} />
                        ) : (
                          <p className="glass-card whitespace-pre-wrap px-3.5 py-3 text-[15px] leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                            {character.scenario}
                          </p>
                        )}
                      </section>
                    )}
                  </>
                ) : (
                  <EmptyState
                    icon={User}
                    title="Подробная анкета пока не заполнена"
                    description="Описание, характер и сценарий можно заполнить в редакторе персонажа."
                  />
                )}
              </div>
            )}

            {activeTab === "story" && (
              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 text-[13px] leading-snug text-content-secondary">
                    Эпизоды сюжета по порядку
                    <span className="tabular-nums text-content-muted"> · {storyLog.length}</span>
                  </p>

                  <button
                    type="button"
                    onClick={() => void handleRebuildChronicleClick()}
                    disabled={loadingChronicle || !onRebuildChronicle}
                    aria-busy={loadingChronicle}
                    className={ACTION_BUTTON}
                    title="Проанализировать весь чат и восстановить 50-70+ подробных эпизодов"
                  >
                    {loadingChronicle ? (
                      <Loader2
                        size={17}
                        aria-hidden="true"
                        className="shrink-0 animate-spin"
                      />
                    ) : (
                      <RotateCw
                        size={17}
                        aria-hidden="true"
                        className="shrink-0"
                      />
                    )}
                    Собрать заново
                  </button>
                </div>

                {loadingChronicle && (
                  <p
                    role="status"
                    className="mb-4 text-sm leading-relaxed text-content-secondary"
                  >
                    Формируем хронику по истории диалога…
                  </p>
                )}

                {storyLog.length === 0 ? (
                  <div>
                    <EmptyState
                      icon={ScrollText}
                      title="Хроника пока пуста"
                      description="Нейросеть может проанализировать все сообщения и сформировать подробную хронику эпизодов."
                    />

                    <button
                      type="button"
                      onClick={() =>
                        void handleRebuildChronicleClick()
                      }
                      disabled={
                        loadingChronicle || !onRebuildChronicle
                      }
                      className="mx-auto flex min-h-12 max-w-full items-center justify-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm font-semibold text-accent transition-colors hover:bg-accent/15 disabled:opacity-40 motion-reduce:transition-none"
                    >
                      {loadingChronicle ? (
                        <Loader2
                          size={18}
                          aria-hidden="true"
                          className="shrink-0 animate-spin"
                        />
                      ) : (
                        <Sparkles
                          size={18}
                          aria-hidden="true"
                          className="shrink-0"
                        />
                      )}

                      <span>
                        Сгенерировать Хронику ({messageCount} сообщ.)
                      </span>
                    </button>
                  </div>
                ) : (
                  <ol className="glass-card overflow-hidden">
                    {storyLog.map((event, index) => (
                      <li key={event.id} className="glass-row flex gap-3 py-3 pl-3.5 pr-1.5">
                        <span className="w-6 shrink-0 pt-0.5 text-[13px] font-bold tabular-nums text-accent-soft-text">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          {mystery ? (
                            <MysteryPlaceholder lines={2} />
                          ) : (
                            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                              {event.text}
                            </p>
                          )}
                          {!!event.timestamp && (
                            <p className="text-xs tabular-nums text-content-muted">
                              {new Date(event.timestamp).toLocaleDateString("ru-RU", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                          )}
                        </div>
                        {onDeleteStoryEvent && (
                          <button
                            type="button"
                            onClick={() => onDeleteStoryEvent(event.id)}
                            aria-label={`Удалить эпизод ${index + 1} из хроники`}
                            title="Удалить запись из хроники"
                            className={cn(ICON_BUTTON, "hover:text-danger")}
                          >
                            <X size={16} aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {activeTab === "diary" && (
              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 text-[13px] leading-snug text-content-secondary">
                    Мысли о вас и прошедших сценах
                  </p>

                  <button
                    type="button"
                    onClick={() => void handleExtract()}
                    disabled={
                      loadingExtract || !onManualExtractMemory
                    }
                    aria-busy={loadingExtract}
                    className={ACTION_BUTTON}
                  >
                    {loadingExtract ? (
                      <Loader2
                        size={17}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : (
                      <Sparkles size={17} aria-hidden="true" />
                    )}
                    Записать мысль
                  </button>
                </div>

                {loadingExtract && (
                  <p
                    role="status"
                    className="mb-4 text-sm text-content-secondary"
                  >
                    Обрабатываем память и дневник…
                  </p>
                )}

                {personalNotes.length > 0 && (
                  <section className="mb-5 rounded-2xl border border-accent/20 bg-accent/[0.04] p-4 sm:p-5">
                    <h5 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-accent">
                      <Brain size={16} aria-hidden="true" />
                Личные заметки · {getCharacterDisplayName(character)}
                    </h5>

                    <ul className="space-y-2.5">
                      {personalNotes.map((note, index) => (
                        <li
                          key={`${index}-${note.slice(0, 16)}`}
                          className="flex gap-2.5 text-sm leading-relaxed text-content-secondary"
                        >
                          <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/60" />
                          {mystery ? (
                            <MysteryPlaceholder lines={1} className="min-w-0 flex-1 p-2" />
                          ) : (
                            <span className="min-w-0 [overflow-wrap:anywhere]">{note}</span>
                          )}
                        </li>
                      ))}
                    </ul>

                    {personalIntention?.text && (
                      mystery ? (
                        <div className="mt-4 border-t border-white/[0.06] pt-3">
                          <MysteryPlaceholder lines={1} />
                        </div>
                      ) : (
                      <p className="mt-4 border-t border-white/[0.06] pt-3 text-sm leading-relaxed text-content-muted">
                        <span className="font-semibold text-content-secondary">Намерение: </span>
                        {personalIntention.text}
                      </p>
                      )
                    )}
                  </section>
                )}

                {diary.length === 0 ? (
                  <EmptyState
                    icon={Heart}
                    title="В дневнике пока нет записей"
                    description={
                      personalNotes.length > 0
                        ? "Личные записи персонажа показаны выше — они живут в памяти сцены."
                        : "Они формируются автоматически каждые 8 сообщений или по кнопке «Записать мысль»."
                    }
                  />
                ) : (
                  <div className="space-y-2.5">
                    {diary
                      .slice()
                      .reverse()
                      .map((entry) => (
                        <section
                          key={entry.id}
                          className="glass-card py-3 pl-3.5 pr-1.5"
                        >
                          <div className="mb-2 flex items-center gap-2">
                            {entry.mood && !mystery && (
                              <span className="inline-flex min-h-6 max-w-[60%] items-center truncate rounded-full bg-accent/[0.14] px-2.5 text-xs font-semibold text-accent-soft-text">
                                {entry.mood}
                              </span>
                            )}
                            <h5 className="min-w-0 flex-1 truncate text-xs tabular-nums text-content-muted">
                              запись {entry.entryNumber}
                              {entry.timestamp
                                ? ` · ${new Date(entry.timestamp).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}`
                                : ""}
                            </h5>

                            <div className="flex shrink-0 items-center">

                              {onDeleteDiaryEntry && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDeleteDiaryEntry(entry.id)
                                  }
                                  aria-label={`Удалить запись дневника ${entry.entryNumber}`}
                                  title="Удалить запись"
                                  className={cn(ICON_BUTTON, "hover:text-danger")}
                                >
                                  <Trash2
                                    size={17}
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
                            </div>
                          </div>

                          {mystery ? (
                            <MysteryPlaceholder lines={3} />
                          ) : (
                            <p className="novel-font whitespace-pre-wrap pr-2 text-base italic leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                              {entry.thought}
                            </p>
                          )}
                        </section>
                      ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "facts" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 text-[13px] leading-snug text-content-secondary">
                    Активные якоря памяти, до 18 фактов
                  </p>

                  <button
                    type="button"
                    onClick={() => void handleExtract()}
                    disabled={
                      loadingExtract || !onManualExtractMemory
                    }
                    aria-busy={loadingExtract}
                    className={ACTION_BUTTON}
                  >
                    {loadingExtract ? (
                      <Loader2
                        size={17}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : (
                      <Brain size={17} aria-hidden="true" />
                    )}
                    Актуализировать
                  </button>
                </div>

                {loadingExtract && (
                  <p
                    role="status"
                    className="text-sm text-content-secondary"
                  >
                    Обрабатываем память и дневник…
                  </p>
                )}

                {personalNotes.length > 0 && (
                  <section className="mb-5 rounded-2xl border border-accent/20 bg-accent/[0.04] p-4 sm:p-5">
                    <h5 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-accent">
                      <Brain size={16} aria-hidden="true" />
                Личная память · {getCharacterDisplayName(character)}
                    </h5>

                    <ul className="space-y-2.5">
                      {personalNotes.map((note, index) => (
                        <li
                          key={`${index}-${note.slice(0, 16)}`}
                          className="flex gap-2.5 text-sm leading-relaxed text-content-secondary"
                        >
                          <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/60" />
                          {mystery ? (
                            <MysteryPlaceholder lines={1} className="min-w-0 flex-1 p-2" />
                          ) : (
                            <span className="min-w-0 [overflow-wrap:anywhere]">{note}</span>
                          )}
                        </li>
                      ))}
                    </ul>

                    {personalIntention?.text && (
                      mystery ? (
                        <div className="mt-4 border-t border-white/[0.06] pt-3">
                          <MysteryPlaceholder lines={1} />
                        </div>
                      ) : (
                      <p className="mt-4 border-t border-white/[0.06] pt-3 text-sm leading-relaxed text-content-muted">
                        <span className="font-semibold text-content-secondary">Намерение: </span>
                        {personalIntention.text}
                      </p>
                      )
                    )}
                  </section>
                )}

                <form onSubmit={handleAddManualFact} className="flex items-end gap-2">
                  <label htmlFor={`${id}-new-fact`} className="sr-only">
                    Новый факт
                  </label>
                  <textarea
                    id={`${id}-new-fact`}
                    rows={1}
                    placeholder="Впишите факт или важную деталь"
                    value={newFactContent}
                    onChange={(event) => setNewFactContent(event.target.value)}
                    className="input-field min-h-[46px] flex-1 resize-y"
                  />
                  <button
                    type="submit"
                    disabled={!newFactContent.trim() || !onAddFact}
                    aria-label="Добавить факт"
                    className="btn btn--primary btn--round h-[46px] min-h-[46px] w-[46px] rounded-[14px]"
                  >
                    <Plus size={20} aria-hidden="true" />
                  </button>
                </form>

                {facts.length === 0 ? (
                  <EmptyState
                    icon={Brain}
                    title="Пока нет сохранённых фактов"
                    description="В процессе общения персонаж сохраняет важные моменты. Вы также можете добавить факт вручную."
                  />
                ) : (
                  <div className="glass-card overflow-hidden">
                    {facts.map((fact, index) => {
                      const isEditing = !mystery && editingFactId === fact.id;
                      const editId = `${id}-edit-fact-${index}`;

                      return (
                        <section
                          key={fact.id}
                          className={cn("glass-row py-3 pl-3.5 pr-1.5", fact.isPinned && "bg-accent/[0.05]")}
                        >
                          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 empty:hidden">
                            {fact.isPinned && (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
                                <Pin size={13} aria-hidden="true" />
                                Закреплено
                              </span>
                            )}

                            {!mystery && fact.keys.map((key, keyIndex) => (
                              <span
                                key={keyIndex}
                                className="max-w-full rounded-md bg-white/[0.06] px-1.5 py-0.5 text-xs text-content-muted [overflow-wrap:anywhere]"
                              >
                                #{key}
                              </span>
                            ))}
                          </div>

                          {isEditing ? (
                            <div className="space-y-3">
                              <label
                                htmlFor={editId}
                                className="block text-sm font-medium text-content-secondary"
                              >
                                Текст факта
                              </label>

                              <textarea
                                id={editId}
                                rows={4}
                                value={editFactContent}
                                onChange={(event) =>
                                  setEditFactContent(event.target.value)
                                }
                                className="input-field resize-y"
                                autoFocus
                              />

                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={handleCancelEdit}
                                  className={ACTION_BUTTON}
                                >
                                  <X size={17} aria-hidden="true" />
                                  Отмена
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveEdit(fact.id)
                                  }
                                  disabled={!editFactContent.trim()}
                                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover active:bg-accent-pressed disabled:opacity-40 motion-reduce:transition-none"
                                >
                                  <Check
                                    size={17}
                                    aria-hidden="true"
                                  />
                                  Сохранить
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              {mystery ? (
                                <MysteryPlaceholder lines={2} />
                              ) : (
                                <p className="whitespace-pre-wrap pr-2 text-[15px] leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
                                  {fact.content}
                                </p>
                              )}

                              <div className="mt-1 flex flex-wrap items-center justify-end gap-0.5">
                                {onTogglePinFact && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onTogglePinFact(fact.id)
                                    }
                                    aria-pressed={!!fact.isPinned}
                                    aria-label={
                                      fact.isPinned
                                        ? "Открепить факт"
                                        : "Закрепить факт"
                                    }
                                    title={
                                      fact.isPinned
                                        ? "Открепить"
                                        : "Закрепить навсегда"
                                    }
                                    className={cn(
                                      ICON_BUTTON,
                                      fact.isPinned && "bg-accent/[0.18] text-accent-soft-text"
                                    )}
                                  >
                                    {fact.isPinned ? (
                                      <Pin
                                        size={17}
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <PinOff
                                        size={17}
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                )}

                                {onUpdateFact && !mystery && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStartEdit(
                                        fact.id,
                                        fact.content
                                      )
                                    }
                                    aria-label="Редактировать факт"
                                    title="Редактировать текст"
                                    className={ICON_BUTTON}
                                  >
                                    <Pencil
                                      size={17}
                                      aria-hidden="true"
                                    />
                                  </button>
                                )}

                                {onDeleteFact && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onDeleteFact(fact.id)
                                    }
                                    aria-label="Удалить факт"
                                    title="Удалить факт"
                                    className={cn(ICON_BUTTON, "hover:text-danger")}
                                  >
                                    <Trash2
                                      size={17}
                                      aria-hidden="true"
                                    />
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </section>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ImagePromptModal
        open={promptModalOpen}
        onClose={() => setPromptModalOpen(false)}
        character={character}
      />
    </>
  );
}

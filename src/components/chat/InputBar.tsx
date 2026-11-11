import {
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  BookOpen,
  Clapperboard,
  Dices,
  Drama,
  Eye,
  EyeOff,
  Lightbulb,
  Loader2,
  LockKeyhole,
  MessageSquareText,
  Play,
  Plus,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { rollFate } from "../../services/dice";
import { insertSecretMarker } from "../../services/secretChannel";
import { Avatar } from "../common/Avatar";
import { Modal } from "../common/Modal";
import { cn } from "../../utils/cn";

/** Максимальная высота поля ввода: около 5 строк, дальше — прокрутка внутри поля. */
const TEXTAREA_MAX_PX = 132;
const TEXTAREA_MIN_PX = 44;

interface Props {
  onSend: (text: string) => void;
  onOpenDirector: () => void;
  onRequestSuggestions: () => Promise<string[]>;
  /** Продолжает текущую сцену отдельным сообщением без имитации реплики игрока. */
  onContinue: () => void;
  /** Прерывает текущую генерацию, если она идёт. */
  onStop?: () => void;
  sending: boolean;
  characterName?: string;
  /** В ветке несколько персонажей — «Продолжить» передаёт ход следующему. */
  groupScene?: boolean;
  /** Групповая сцена: присутствующие и ожидающие дистанционные контакты. */
  participants?: {
    id: string;
    name: string;
    avatarUrl?: string;
    remote?: boolean;
  }[];
  /** Выбранный адресат: его ответ ждём следующим. */
  targetId?: string | null;
  onSelectTarget?: (characterId: string) => void;
  /** «Ответь за меня»: рассказчик пишет ход игрока. secret=true — персонажи не узнают. */
  onNarrate?: (hint: string, secret: boolean) => void | boolean | Promise<boolean | void>;
  /** Режим книги: переключается из листа действий. */
  novelMode?: boolean;
  onToggleNovelMode?: () => void;
}

/**
 * Композер чата: одна строка «+ · поле · отправить». Все действия живут в
 * нижнем листе за «+», а выбранный режим (ход за меня, вне роли, кубик,
 * адресат) показывается чипом над полем — только пока он включён. Так на
 * телефоне с открытой клавиатурой чату остаётся почти весь экран.
 */
export function InputBar({
  onSend,
  onOpenDirector,
  onRequestSuggestions,
  onContinue,
  onStop,
  sending,
  characterName = "персонажу",
  groupScene = false,
  participants,
  targetId,
  onSelectTarget,
  onNarrate,
  novelMode = false,
  onToggleNovelMode,
}: Props) {
  const [text, setText] = useState("");
  const [ooc, setOoc] = useState(false);
  const [fateRoll, setFateRoll] = useState(false);
  /** Режим «ответь за меня»: открыто / тайно. Включается в листе, применяется при отправке. */
  const [narrateMode, setNarrateMode] = useState<null | "open" | "secret">(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);

  const taRef = useRef<HTMLTextAreaElement>(null);

  const autoGrow = () => {
    const element = taRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(
      TEXTAREA_MAX_PX,
      Math.max(TEXTAREA_MIN_PX, element.scrollHeight)
    )}px`;
  };

  const resetHeight = () => {
    if (taRef.current) taRef.current.style.height = "auto";
  };

  const send = () => {
    if (sending) return;

    if (narrateMode) {
      if (!onNarrate) return;
      const hint = text.trim();
      const mode = narrateMode;
      setText("");
      setNarrateMode(null);
      setSuggestions([]);
      resetHeight();
      // Ход не написался (ошибка, пустой ответ, «Стоп») — возвращаем игроку его
      // подсказку и режим, чтобы повторить, а не вводить всё заново. Если за это
      // время он уже начал печатать другое, его текст не затираем.
      void Promise.resolve(onNarrate(hint, mode === "secret")).then((ok) => {
        if (ok !== false) return;
        setText((current) => (current ? current : hint));
        setNarrateMode((current) => current ?? mode);
      });
      return;
    }

    if (!text.trim()) return;

    let finalText = text.trim();
    if (ooc) {
      finalText = `[OOC: ${finalText}]`;
    }
    if (fateRoll) {
      const fate = rollFate();
      finalText = `${finalText} ${fate.tag}`;
    }

    onSend(finalText);

    setText("");
    setOoc(false);
    setFateRoll(false);
    setNarrateMode(null);
    setSuggestions([]);
    resetHeight();
  };

  /** Вставляет маркер секрета в позицию курсора и возвращает фокус в поле. */
  const insertSecret = () => {
    const element = taRef.current;
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    const { value, caret } = insertSecretMarker(text, start, end);
    setText(value);
    // Лист закрывается анимацией: фокус возвращаем, когда поле снова доступно.
    window.setTimeout(() => {
      const field = taRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(caret, caret);
      autoGrow();
    }, 220);
  };

  const handleFetchSuggestions = async () => {
    if (loadingSuggestions || sending) return;
    setLoadingSuggestions(true);

    try {
      const results = await onRequestSuggestions();
      setSuggestions(results);
    } catch {
      setSuggestions([]);
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const handleSelectSuggestion = (suggestion: string) => {
    setText(suggestion);
    setSuggestions([]);
    taRef.current?.focus();
    requestAnimationFrame(autoGrow);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }

    const isTouchDevice =
      typeof window !== "undefined" &&
      ("ontouchstart" in window ||
        navigator.maxTouchPoints > 0 ||
        window.matchMedia("(pointer: coarse)").matches);

    if (event.key === "Enter" && !event.shiftKey) {
      if (isTouchDevice) return;
      event.preventDefault();
      send();
    }
  };

  /** Действие из листа: выполняем и закрываем лист. */
  const runAction = (action: () => void) => {
    setActionsOpen(false);
    action();
  };

  const pickNarrate = (mode: "open" | "secret") => {
    setOoc(false);
    setNarrateMode((prev) => (prev === mode ? null : mode));
    window.setTimeout(() => taRef.current?.focus(), 220);
  };

  const showTargets = Boolean(participants && participants.length > 1 && onSelectTarget);
  const target = participants?.find((item) => item.id === targetId) ?? null;
  const hasChips = Boolean(narrateMode || ooc || fateRoll || target);

  const placeholder = narrateMode
    ? narrateMode === "secret"
      ? "Тайный ход за вас: уточните или оставьте пустым"
      : "Ход за вас: уточните или оставьте пустым"
    : fateRoll
      ? "Опишите рискованное действие"
      : ooc
        ? "Сообщение вне роли"
        : `Что вы скажете ${characterName}?`;

  const canSend = !sending && (Boolean(text.trim()) || Boolean(narrateMode));

  return (
    <div className="px-2.5 pb-[max(10px,env(safe-area-inset-bottom))] pt-2 sm:px-4">
      {suggestions.length > 0 && (
        <section
          aria-label="Предложенные варианты ответа"
          className="mb-2 overflow-hidden rounded-3xl border border-white/[0.1] bg-sheet/95 p-3 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
        >
          <div className="flex items-center justify-between pb-2">
            <h3 className="section-label flex items-center gap-1.5">
              <Sparkles size={13} className="text-accent" aria-hidden="true" />
              <span>Варианты реплик</span>
            </h3>
            <button
              type="button"
              onClick={() => setSuggestions([])}
              aria-label="Скрыть варианты"
              className="btn btn--ghost btn--round h-9 min-h-9 w-9"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="max-h-[30vh] space-y-1.5 overflow-y-auto overscroll-contain">
            {suggestions.map((suggestion, index) => (
              <button
                key={index}
                type="button"
                onClick={() => handleSelectSuggestion(suggestion)}
                className="block w-full rounded-2xl border border-glass-border bg-white/[0.04] px-3.5 py-2.5 text-left text-sm leading-relaxed text-content-secondary transition-colors hover:border-accent/40 hover:text-content"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </section>
      )}

      {hasChips && (
        <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Включённые режимы">
          {narrateMode && (
            <ActiveChip
              label={narrateMode === "secret" ? "За меня · тайно" : "За меня · открыто"}
              onClear={() => setNarrateMode(null)}
            />
          )}
          {ooc && <ActiveChip label="Вне роли" onClear={() => setOoc(false)} tone="warning" />}
          {fateRoll && (
            <ActiveChip label="Кубик судьбы" onClear={() => setFateRoll(false)} tone="warning" />
          )}
          {target && onSelectTarget && (
            <button
              type="button"
              onClick={() => onSelectTarget(target.id)}
              aria-label={`Сбросить адресата: ${target.name}`}
              className="chip pl-1"
            >
              <Avatar src={target.avatarUrl} name={target.name} size={22} />
              <span className="max-w-[10rem] truncate">
                {target.remote ? `Ответ ${target.name} · вне сцены` : `Отвечает: ${target.name}`}
              </span>
              <X size={14} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={() => setActionsOpen(true)}
          aria-label="Действия"
          aria-haspopup="dialog"
          className={cn(
            "btn btn--secondary btn--round",
            hasChips && "border-accent-soft-border text-accent-soft-text"
          )}
        >
          <Plus size={22} aria-hidden="true" />
        </button>

        <div
          className={cn(
            "flex min-w-0 flex-1 items-end rounded-[22px] border bg-[#10141d] transition-colors",
            "border-white/[0.1] focus-within:border-accent/60"
          )}
        >
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              autoGrow();
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Сообщение"
            className="block min-h-[44px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-4 py-[11px] text-[15px] leading-[1.45] text-content placeholder:text-content-muted focus:outline-none"
          />
        </div>

        {sending && onStop ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Остановить генерацию"
            title="Прервать генерацию"
            className="btn btn--danger btn--round"
          >
            <Square size={15} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={send}
            disabled={!canSend}
            aria-label="Отправить"
            className="btn btn--primary btn--round disabled:opacity-35"
          >
            {sending ? (
              <Loader2 size={20} className="animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUp size={22} strokeWidth={2.2} aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      <Modal
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        variant="sheet"
        size="md"
        title="Действия"
      >
        <div className="space-y-5">
          <ActionGroup title="Ход">
            <ActionTile
              icon={<Play size={20} fill="currentColor" aria-hidden="true" />}
              label="Продолжить"
              hint={groupScene ? "Ход следующему" : undefined}
              disabled={sending}
              onClick={() => runAction(onContinue)}
            />
            <ActionTile
              icon={
                loadingSuggestions ? (
                  <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Lightbulb size={20} aria-hidden="true" />
                )
              }
              label="Подсказки"
              disabled={loadingSuggestions || sending}
              onClick={() => runAction(() => void handleFetchSuggestions())}
            />
            <ActionTile
              icon={<Dices size={20} aria-hidden="true" />}
              label="Кубик судьбы"
              pressed={fateRoll}
              onClick={() => runAction(() => setFateRoll((prev) => !prev))}
            />
          </ActionGroup>

          <ActionGroup title="Ответить за меня">
            <ActionTile
              icon={<Eye size={20} aria-hidden="true" />}
              label="Открыто"
              accent
              pressed={narrateMode === "open"}
              disabled={sending || !onNarrate}
              onClick={() => runAction(() => pickNarrate("open"))}
            />
            <ActionTile
              icon={<EyeOff size={20} aria-hidden="true" />}
              label="Тайно"
              accent
              pressed={narrateMode === "secret"}
              disabled={sending || !onNarrate}
              onClick={() => runAction(() => pickNarrate("secret"))}
            />
            <ActionTile
              icon={<LockKeyhole size={20} aria-hidden="true" />}
              label="Тайный фрагмент"
              hint="Видит только рассказчик"
              onClick={() => runAction(insertSecret)}
            />
          </ActionGroup>

          {showTargets && participants && onSelectTarget && (
            <section className="space-y-2">
              <h3 className="section-label">Кто отвечает</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Кому адресована реплика">
                <button
                  type="button"
                  aria-pressed={!targetId}
                  onClick={() => runAction(() => targetId && onSelectTarget(targetId))}
                  className="chip chip--lg"
                >
                  Авто
                </button>
                {participants.map((participant) => (
                  <button
                    key={participant.id}
                    type="button"
                    aria-pressed={targetId === participant.id}
                    disabled={sending}
                    onClick={() => runAction(() => onSelectTarget(participant.id))}
                    className={cn(
                      "chip chip--lg pl-1.5 disabled:opacity-40",
                      participant.remote && "border-sky-300/30"
                    )}
                  >
                    <span className="relative flex">
                      <Avatar src={participant.avatarUrl} name={participant.name} size={26} />
                      {participant.remote && (
                        <span
                          aria-hidden="true"
                          className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-sheet bg-sky-300"
                        />
                      )}
                    </span>
                    <span className="max-w-[9rem] truncate">
                      {participant.name}
                      {participant.remote ? " · вне сцены" : ""}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <h3 className="section-label">Ещё</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={ooc}
                onClick={() =>
                  runAction(() => {
                    setNarrateMode(null);
                    setOoc((prev) => !prev);
                  })
                }
                className={cn("btn btn--secondary w-full", ooc && "btn--accent")}
              >
                <Drama size={18} aria-hidden="true" />
                <span>Вне роли</span>
              </button>
              <button
                type="button"
                onClick={() => runAction(onOpenDirector)}
                className="btn btn--secondary w-full"
              >
                <Clapperboard size={18} aria-hidden="true" />
                <span>Режиссёр</span>
              </button>
              {onToggleNovelMode && (
                <button
                  type="button"
                  aria-pressed={novelMode}
                  onClick={() => runAction(onToggleNovelMode)}
                  className={cn("btn btn--secondary col-span-2 w-full", novelMode && "btn--accent")}
                >
                  {novelMode ? (
                    <MessageSquareText size={18} aria-hidden="true" />
                  ) : (
                    <BookOpen size={18} aria-hidden="true" />
                  )}
                  <span>{novelMode ? "Вернуться к чату" : "Читать как книгу"}</span>
                </button>
              )}
            </div>
          </section>
        </div>
      </Modal>
    </div>
  );
}

function ActionGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="section-label">{title}</h3>
      <div className="grid grid-cols-3 gap-2">{children}</div>
    </section>
  );
}

/** Плитка действия в листе: иконка и подпись, область нажатия 76 px. */
function ActionTile({
  icon,
  label,
  hint,
  onClick,
  disabled = false,
  pressed,
  accent = false,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
  /** Переключаемое действие: подсвечено, пока включено. */
  pressed?: boolean;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={cn(
        "flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 py-2 text-center",
        "text-[13px] font-semibold leading-tight transition-colors disabled:opacity-40",
        pressed
          ? "border-accent-soft-border bg-[rgba(139,92,246,0.22)] text-accent-soft-text"
          : accent
            ? "border-accent/35 bg-accent/10 text-accent-soft-text hover:bg-accent/15"
            : "border-glass-border bg-glass text-content hover:bg-glass-strong"
      )}
    >
      {icon}
      <span>{label}</span>
      {hint && <span className="text-[11px] font-medium text-content-muted">{hint}</span>}
    </button>
  );
}

/** Чип включённого режима над полем ввода: нажатие выключает режим. */
function ActiveChip({
  label,
  onClear,
  tone = "accent",
}: {
  label: string;
  onClear: () => void;
  tone?: "accent" | "warning";
}) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Выключить: ${label}`}
      className={cn(
        "chip",
        tone === "warning"
          ? "border-warning/45 bg-warning/10 text-warning"
          : "chip--active"
      )}
    >
      <span>{label}</span>
      <X size={14} strokeWidth={2.4} aria-hidden="true" />
    </button>
  );
}

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  RefreshCw,
  RotateCcw,
  Trash2,
  BrainCircuit,
  EyeOff,
  Check,
  X,
  Copy,
  Eye,
  Dices,
  Sparkles,
  AlertCircle,
  XCircle,
  CheckCircle2,
  MessageCircle,
  MoreHorizontal,
} from "lucide-react";
import { Avatar } from "../common/Avatar";
import { renderRoleplayText } from "../../utils/textRenderer";
import { splitSecretSpans, hasSecretSpans } from "../../services/secretChannel";
import { parseFateTag, type FateOutcome } from "../../services/dice";
import { formatMessageTime } from "../../utils/date";
import type { Character, Message, UserProfile } from "../../types";
import { cn } from "../../utils/cn";
import { copyTextToClipboard } from "../../utils/clipboard";

interface Props {
  message: Message;
  character: Character;
  userProfile: UserProfile;
  isLastAssistant: boolean;
  isLastUser?: boolean;
  disableTypewriter?: boolean;
  /**
   * Групповая сцена: над первой репликой серии подписано имя персонажа.
   * В личной ветке собеседник один, имя лишнее; аватар есть в обоих случаях.
   */
  groupScene?: boolean;
  /** Первая реплика в серии одного автора: над ней подпись с именем. */
  showName?: boolean;
  /** Последняя реплика в серии: у неё аватар, у остальных пустое место. */
  showAvatar?: boolean;
  onPreviewAvatar?: (character: Character) => void;
  onRetry?: () => void;
  onEdit: (text: string) => void;
  onDelete: () => void;
  onSwipe: (direction: -1 | 1) => void;
  onRegenerate: () => void;
  onShowThought: () => void;
  /** Режим тайны: мысль не открывается, вместо кнопки — заглушка. */
  mysteryHidden?: boolean;
  /** Тайная часть сообщения становится открытой; запись журнала удаляется. */
  onPublish?: () => void;
}

/** Цвета имён в групповой сцене: светлые, читаются на тёмном стекле. */
const NAME_COLORS = ["#f0abfc", "#7dd3fc", "#fcd34d", "#86efac", "#fca5a5", "#c4b5fd", "#5eead4"];

function nameColorFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(hash) % NAME_COLORS.length];
}

export function MessageBubble({
  message,
  character,
  userProfile,
  isLastAssistant,
  isLastUser,
  disableTypewriter = false,
  groupScene = false,
  showName = true,
  showAvatar = true,
  onPreviewAvatar,
  onRetry,
  onEdit,
  onDelete,
  onSwipe,
  onRegenerate,
  onShowThought,
  mysteryHidden = false,
  onPublish,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  /** Копировать / править / удалить открываются нажатием на сообщение. */
  const [actionsOpen, setActionsOpen] = useState(false);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);
  const reducedMotion = useReducedMotion();

  const isUser = message.sender === "user";
  const fullText = message.swipes[message.currentSwipeIndex] ?? "";
  const fateInfo = parseFateTag(fullText);
  const cleanDisplayContent = fateInfo ? fateInfo.cleanText : fullText;

  const isOOC =
    cleanDisplayContent.startsWith("[OOC:") ||
    cleanDisplayContent.startsWith("[Вне роли:");
  // Тайный ход рассказчика целиком (канал secret) либо маркеры внутри реплики игрока.
  const wholeSecret = message.channel === "secret";
  const hasInlineSecret = hasSecretSpans(fullText);
  const writtenForPlayer = message.authoredBy === "narrator";

  const timeString = formatMessageTime(message.timestamp);
  const senderName = isUser ? userProfile.name : character.name;
  const isRemote = !isUser && Boolean(message.remoteKind);
  const remoteLabel =
    message.remoteKind === "sms"
      ? "SMS"
      : message.remoteKind === "call_missed"
        ? "Пропущенный звонок"
        : message.remoteKind === "social_post"
          ? "Публикация"
          : message.remoteKind === "message"
            ? "Сообщение из-за кадра"
            : "";

  const isBrandNew =
    !isUser &&
    isLastAssistant &&
    !disableTypewriter &&
    Date.now() - message.timestamp < 4000;

  const shouldReveal = isBrandNew && !reducedMotion;

  const [isTyping, setIsTyping] = useState(shouldReveal);
  const [displayedLength, setDisplayedLength] = useState(
    shouldReveal ? 0 : cleanDisplayContent.length
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!shouldReveal) {
      setDisplayedLength(cleanDisplayContent.length);
      setIsTyping(false);
      return;
    }

    setDisplayedLength(0);
    setIsTyping(true);

    let current = 0;
    const step = Math.max(1, Math.floor(cleanDisplayContent.length / 50));

    const interval = setInterval(() => {
      current += step;
      if (current >= cleanDisplayContent.length) {
        setDisplayedLength(cleanDisplayContent.length);
        setIsTyping(false);
        clearInterval(interval);
      } else {
        setDisplayedLength(current);
      }
    }, 16);

    return () => clearInterval(interval);
  }, [cleanDisplayContent, shouldReveal]);

  const handleCopy = async () => {
    try {
      await copyTextToClipboard(cleanDisplayContent);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {}
  };

  const handleSaveEdit = () => {
    const tagMatch = fullText.match(/\[🎲 Проверка судьбы:[\s\S]*?\]/i);
    const newFullText = tagMatch
      ? `${draft.trim()} ${tagMatch[0]}`
      : draft.trim();

    onEdit(newFullText);
    setEditing(false);
    setActionsOpen(false);
  };

  /** Нажатие на пузырь открывает действия; выделение текста — нет. */
  const handleBubbleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (editing || isTyping) return;
    if ((event.target as HTMLElement).closest("button, a, textarea")) return;
    const selection = window.getSelection?.();
    if (selection && selection.toString().length > 0) return;
    setActionsOpen((prev) => !prev);
  };

  const visibleText = isTyping
    ? cleanDisplayContent.slice(0, displayedLength)
    : cleanDisplayContent;

  const showGroupIdentity = groupScene && !isUser;
  const hasThought = !isUser && Boolean(message.innerThought);
  const canPublish = Boolean(onPublish && (hasInlineSecret || wholeSecret));
  const canRetry = Boolean(isUser && isLastUser && onRetry);
  const hasSwipes = !isUser && message.swipes.length > 1;
  const canRegenerate = !isUser && isLastAssistant;
  const showToolbar =
    !editing &&
    !isTyping &&
    (actionsOpen || hasThought || canPublish || canRetry || hasSwipes || canRegenerate);

  const iconButton =
    "flex h-10 w-10 items-center justify-center rounded-full text-content-muted transition-colors hover:bg-white/[0.08] hover:text-content active:scale-95";

  return (
    <div
      id={`msg-${message.id}`}
      className={cn(
        "group/msg flex w-full min-w-0 items-end gap-2 scroll-mt-24",
        isUser ? "justify-end" : "justify-start"
      )}
    >
      {!isUser &&
        (showAvatar ? (
          <Avatar
            src={character.avatarUrl}
            name={character.name}
            size={30}
            onPreview={onPreviewAvatar && (() => onPreviewAvatar(character))}
            // Под пузырём может быть панель (40 px + отступ): аватар держим у
            // нижнего края самого пузыря, а не панели.
            className={cn("shrink-0", showToolbar && "mb-11")}
          />
        ) : (
          <span aria-hidden="true" className="w-[30px] shrink-0" />
        ))}

      <div
        className={cn(
          "flex min-w-0 flex-col gap-1",
          "max-w-[88%] sm:max-w-[78%]",
          editing && "w-full",
          isUser ? "items-end" : "items-start"
        )}
      >
        <div
          onClick={handleBubbleClick}
          className={cn(
            "chat-bubble relative min-w-0 max-w-full border px-3.5 pb-1.5 pt-2 text-[15px] leading-[1.5]",
            editing && "w-full",
            isUser ? "chat-bubble--user" : "chat-bubble--assistant",
            isUser
              ? "rounded-[18px] rounded-br-md"
              : showName || !groupScene
                ? "rounded-[18px] rounded-bl-md"
                : "rounded-[18px] rounded-l-md",
            isOOC
              ? "border-dashed border-warning/40 bg-surface-2/90 text-zinc-200"
              : isRemote
                ? "border-sky-300/25 bg-sky-950/40 text-content"
                : isUser
                  ? "border-[var(--message-user-border)] bg-[var(--message-user)] text-content"
                  : "border-[var(--message-assistant-border)] bg-[var(--message-assistant)] text-content backdrop-blur-md"
          )}
        >
          {(showGroupIdentity && showName) ||
          writtenForPlayer ||
          ((wholeSecret || hasInlineSecret) && !writtenForPlayer) ||
          (isRemote && remoteLabel) ? (
            <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
              {showGroupIdentity && showName && (
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: nameColorFor(character.id) }}
                >
                  {senderName}
                </span>
              )}
              {writtenForPlayer && (
                <span className="text-[11px] font-medium text-[var(--message-user-meta)]">
                  написано за вас · {wholeSecret ? "тайно" : "открыто"}
                </span>
              )}
              {(wholeSecret || hasInlineSecret) && !writtenForPlayer && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                  <EyeOff size={11} aria-hidden="true" />
                  тайная часть
                </span>
              )}
              {isRemote && remoteLabel && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-200">
                  <MessageCircle size={11} aria-hidden="true" />
                  {remoteLabel}
                </span>
              )}
            </div>
          ) : null}

          {isOOC && !editing && (
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-warning">
              Вне роли · OOC
            </p>
          )}

          {fateInfo && !editing && (
            <div className="mb-1.5">
              <FateBadge outcome={fateInfo.outcome} label={fateInfo.label} />
            </div>
          )}

          {editing ? (
            <div className="space-y-2.5 py-1">
              <textarea
                autoFocus
                rows={4}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-label="Текст реплики"
                className="input-field text-sm leading-relaxed"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="btn btn--secondary btn--sm"
                >
                  <X size={14} aria-hidden="true" />
                  <span>Отмена</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="btn btn--primary btn--sm"
                >
                  <Check size={14} aria-hidden="true" />
                  <span>Сохранить</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rp-text">
              {wholeSecret ? (
                <SecretBlock>{renderRoleplayText(visibleText)}</SecretBlock>
              ) : (
                splitSecretSpans(visibleText).map((segment, index) =>
                  segment.secret ? (
                    <SecretBlock key={index}>
                      {renderRoleplayText(segment.text)}
                    </SecretBlock>
                  ) : (
                    <span key={index}>{renderRoleplayText(segment.text)}</span>
                  )
                )
              )}
              {isTyping && (
                <span className="ml-1 inline-block h-3.5 w-1 translate-y-0.5 rounded-full bg-accent animate-pulse" />
              )}
            </div>
          )}

          {!editing && (
            <div
              className={cn(
                "mt-0.5 text-right text-[11px] tabular-nums",
                isUser ? "text-[var(--message-user-meta)]" : "text-content-muted"
              )}
            >
              {timeString}
            </div>
          )}
        </div>

        {showToolbar && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-1",
              isUser ? "justify-end" : "justify-start"
            )}
          >
            {hasThought && mysteryHidden && (
              <span
                role="note"
                aria-label="Мысль скрыта режимом тайны"
                className="chip border-dashed text-content-muted"
              >
                <EyeOff size={14} aria-hidden="true" />
                <span>Мысль скрыта</span>
              </span>
            )}

            {hasThought && !mysteryHidden && (
              <button type="button" onClick={onShowThought} className="chip chip--active">
                <BrainCircuit size={15} aria-hidden="true" />
                <span>Мысль</span>
              </button>
            )}

            {canPublish && (
              <button
                type="button"
                onClick={onPublish}
                title="Сделать тайную часть открытой: персонажи её увидят"
                className="chip chip--active"
              >
                <Eye size={14} aria-hidden="true" />
                <span>Опубликовать</span>
              </button>
            )}

            {canRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="chip border-warning/40 bg-warning/10 text-warning"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Повторить</span>
              </button>
            )}

            {hasSwipes && (
              <div className="flex items-center rounded-full border border-glass-border bg-glass px-0.5 text-content-muted">
                <button
                  type="button"
                  onClick={() => onSwipe(-1)}
                  disabled={message.currentSwipeIndex <= 0}
                  aria-label="Предыдущий вариант"
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:text-content disabled:opacity-30"
                >
                  <ChevronLeft size={17} aria-hidden="true" />
                </button>
                <span className="px-0.5 text-xs font-semibold tabular-nums text-zinc-300">
                  {message.currentSwipeIndex + 1}/{message.swipes.length}
                </span>
                <button
                  type="button"
                  onClick={() => onSwipe(1)}
                  disabled={message.currentSwipeIndex >= message.swipes.length - 1}
                  aria-label="Следующий вариант"
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:text-content disabled:opacity-30"
                >
                  <ChevronRight size={17} aria-hidden="true" />
                </button>
              </div>
            )}

            {canRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label="Перегенерировать ответ"
                title="Перегенерировать ответ"
                className={cn(iconButton, "hover:text-accent")}
              >
                <RefreshCw size={17} aria-hidden="true" />
              </button>
            )}

            {actionsOpen && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  aria-label="Скопировать текст"
                  title="Скопировать текст"
                  className={iconButton}
                >
                  {copied ? (
                    <Check size={17} className="text-success" aria-hidden="true" />
                  ) : (
                    <Copy size={17} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(cleanDisplayContent);
                    setEditing(true);
                  }}
                  aria-label="Редактировать реплику"
                  title="Редактировать реплику"
                  className={iconButton}
                >
                  <Pencil size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  aria-label="Удалить реплику"
                  title="Удалить реплику"
                  className={cn(iconButton, "hover:bg-danger/10 hover:text-danger")}
                >
                  <Trash2 size={17} aria-hidden="true" />
                </button>
              </>
            )}

            {!actionsOpen && (
              <MoreButton onClick={() => setActionsOpen(true)} className={iconButton} />
            )}
          </div>
        )}

        {!showToolbar && !editing && !isTyping && (
          // Без панели под сообщением кнопка «ещё» видна при наведении и с
          // клавиатуры; на телефоне действия открываются нажатием на пузырь.
          <div className={cn("flex h-0 items-start", isUser ? "justify-end" : "justify-start")}>
            <MoreButton
              onClick={() => setActionsOpen(true)}
              className={cn(
                iconButton,
                "-mt-1 h-8 w-8 opacity-0 focus-visible:opacity-100 group-hover/msg:opacity-100"
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function MoreButton({ onClick, className }: { onClick: () => void; className: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Действия с сообщением"
      title="Копировать, изменить, удалить"
      className={className}
    >
      <MoreHorizontal size={17} aria-hidden="true" />
    </button>
  );
}

function FateBadge({
  outcome,
  label,
}: {
  outcome: FateOutcome;
  label: string;
}) {
  const configs = {
    triumph: {
      className: "border-success/30 bg-success/10 text-success",
      icon: Sparkles,
    },
    success: {
      className: "border-info/30 bg-info/10 text-info",
      icon: CheckCircle2,
    },
    twist: {
      className: "border-warning/30 bg-warning/10 text-warning",
      icon: AlertCircle,
    },
    fail: {
      className: "border-danger/30 bg-danger/10 text-danger",
      icon: XCircle,
    },
  };

  const config = configs[outcome] || configs.success;
  const Icon = config.icon;

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
        config.className
      )}
    >
      <Dices size={13} className="shrink-0" aria-hidden="true" />
      <span>{label}</span>
      <Icon size={13} className="shrink-0" aria-hidden="true" />
    </div>
  );
}

/** Тайный фрагмент: отдельный блок с пунктирной рамкой и значком. Виден только автору и рассказчику. */
function SecretBlock({ children }: { children: ReactNode }) {
  return (
    <span className="my-1 block rounded-xl border border-dashed border-accent/35 bg-accent/[0.06] px-3 py-2">
      <span className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-accent">
        <EyeOff size={10} aria-hidden="true" />
        тайно
      </span>
      {children}
    </span>
  );
}

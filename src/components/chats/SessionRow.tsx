import {
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  MoreVertical,
  Copy,
  Pencil,
  Trash2,
  Download,
  BookOpen,
  FileText,
  AlertCircle,
  Loader2,
  Pin,
  GripVertical,
} from "lucide-react";
import { db, toggleSessionPin } from "../../db";
import { Avatar } from "../common/Avatar";
import type { Character, ChatSession } from "../../types";
import {
  cloneSession,
  deleteSessionCascade,
  renameSession,
} from "../../utils/sessionActions";
import { exportChatSession } from "../../utils/chatExport";
import type { StoryExportFormat } from "../../utils/storyExport";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { PromptDialog } from "../common/PromptDialog";
import { StoryExportDialog } from "./StoryExportDialog";
import { cn } from "../../utils/cn";
import { formatChatListTime } from "../../utils/date";

interface Props {
  session: ChatSession;
  character?: Character;
  /** Групповая сцена: второй участник для двойного аватара. */
  secondCharacter?: Character;
  /** Ветка открыта рядом (десктоп, три колонки) — строка подсвечена. */
  active?: boolean;
  onOpen: () => void;
  isDraggable?: boolean;
  onDragStartHandle?: (event: React.PointerEvent) => void;
}

export function SessionRow({
  session,
  character,
  secondCharacter,
  active = false,
  onOpen,
  isDraggable = false,
  onDragStartHandle,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ openUpward: false, maxHeight: 310 });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [storyFormat, setStoryFormat] = useState<StoryExportFormat | null>(null);

  const menuId = useId();
  const menuAreaRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const lastMessage = useLiveQuery(async () => {
    const all = await db.messages
      .where("sessionId")
      .equals(session.id)
      .sortBy("timestamp");

    return all[all.length - 1];
  }, [session.id]);

  const preview = lastMessage
    ? stripMeta(lastMessage.swipes[lastMessage.currentSwipeIndex] ?? "")
    : "";

  const characterName = character?.name ?? "Персонаж удалён";
  const isPinned = !!session.isPinned;
  const isGroup = (session.characterIds?.length ?? 0) > 0;
  // Группа узнаётся по названию сцены, личная ветка — по имени собеседника.
  const rowTitle = isGroup ? session.title || characterName : characterName;
  const branchTitle =
    !isGroup && session.title && session.title !== characterName ? session.title : "";
  // Кто сказал последнее слово: «Вы: …» или «Имя: …» в группе.
  const previewAuthor = !lastMessage
    ? ""
    : lastMessage.sender === "user"
      ? "Вы: "
      : isGroup
        ? `${lastMessage.characterName || characterName}: `
        : "";

  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  };

  useEffect(() => {
    if (!menuOpen) return;

    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });

    const handleOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuAreaRef.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMenuOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };

    document.addEventListener("pointerdown", handleOutsidePointer);
    document.addEventListener("keydown", handleEscape, true);

    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      document.removeEventListener("keydown", handleEscape, true);
    };
  }, [menuOpen]);

  const toggleMenu = () => {
    if (menuOpen) {
      closeMenu();
      return;
    }

    const trigger = triggerRef.current;
    if (trigger) {
      const triggerRect = trigger.getBoundingClientRect();
      const scrollContainer = trigger.closest<HTMLElement>(".overflow-y-auto, [role='dialog'], main");
      const containerRect = scrollContainer?.getBoundingClientRect();

      const topBoundary = Math.max(0, containerRect?.top ?? 0);
      const bottomBoundary = Math.min(
        window.innerHeight,
        containerRect?.bottom ?? window.innerHeight
      );

      const below = bottomBoundary - triggerRect.bottom;
      const above = triggerRect.top - topBoundary;

      const openUpward = below < 310 && above > below;
      setMenuPosition({ openUpward, maxHeight: Math.max(0, Math.floor((openUpward ? above : below) - 8)) });
    }

    setMenuOpen(true);
  };

  const runAction = async (action: () => Promise<unknown>) => {
    closeMenu(true);
    setActionError(null);
    setBusy(true);

    try {
      await action();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Не удалось выполнить действие."
      );
    } finally {
      setBusy(false);
    }
  };

  const actionClass =
    "flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-content-secondary transition-colors hover:bg-surface-3 hover:text-content active:bg-surface-3";

  const openStoryExport = (format: StoryExportFormat) => {
    closeMenu(true);
    setStoryFormat(format);
  };

  return (
    <div
      className={cn(
        "group/row relative rounded-2xl transition-colors",
        active
          ? "bg-accent/[0.14]"
          : "hover:bg-white/[0.04]",
        menuOpen && "z-20 bg-white/[0.04]"
      )}
    >
      <div className="flex items-center gap-1 py-1.5 pl-1.5 pr-1">
        {/* Ручка захвата для Drag-and-Drop закрепленных веток */}
        {isDraggable && (
          <div
            onPointerDown={onDragStartHandle}
            className="touch-none flex h-10 w-5 shrink-0 cursor-grab items-center justify-center rounded-lg text-content-muted opacity-60 transition-opacity hover:text-accent group-hover/row:opacity-100 active:cursor-grabbing"
            title="Зажмите и перетащите для изменения порядка"
          >
            <GripVertical size={15} />
          </div>
        )}

        {/* Основная кликабельная область строки чата */}
        <button
          type="button"
          onClick={onOpen}
          aria-current={active ? "true" : undefined}
          className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 rounded-xl py-1 pl-1.5 text-left"
        >
          {isGroup && secondCharacter ? (
            <span className="relative h-[52px] w-[52px] shrink-0">
              <Avatar
                src={character?.avatarUrl}
                name={characterName}
                size={40}
                className="absolute left-0 top-0"
              />
              <Avatar
                src={secondCharacter.avatarUrl}
                name={secondCharacter.name}
                size={30}
                className="absolute bottom-0 right-0 ring-2 ring-bg"
              />
            </span>
          ) : (
            <Avatar
              src={character?.avatarUrl}
              name={characterName}
              size={52}
              className="shrink-0"
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-content">
                {rowTitle}
                {branchTitle && (
                  <span className="font-normal text-content-muted"> · {branchTitle}</span>
                )}
              </span>
              <time
                dateTime={
                  Number.isFinite(session.updatedAt)
                    ? new Date(session.updatedAt).toISOString()
                    : undefined
                }
                className="shrink-0 text-xs tabular-nums text-content-muted"
              >
                {formatChatListTime(session.updatedAt)}
              </time>
            </div>

            <div className="mt-0.5 flex items-center gap-1.5">
              <p className="min-w-0 flex-1 truncate text-sm text-content-secondary">
                {preview ? (
                  <>
                    {previewAuthor && <span className="text-zinc-300">{previewAuthor}</span>}
                    {preview}
                  </>
                ) : (
                  <span className="text-content-muted">Пока без сообщений</span>
                )}
              </p>
              {isPinned && (
                <Pin
                  size={14}
                  aria-label="Закреплена"
                  className="shrink-0 rotate-45 text-content-muted"
                />
              )}
            </div>
          </div>
        </button>

        {/* Меню действий с сессией */}
        <div
          ref={menuAreaRef}
          className="relative shrink-0 self-center"
          onBlur={(event) => {
            const nextTarget = event.relatedTarget;
            if (
              nextTarget instanceof Node &&
              !event.currentTarget.contains(nextTarget)
            ) {
              setMenuOpen(false);
            }
          }}
        >
          <button
            ref={triggerRef}
            type="button"
            disabled={busy}
            aria-label={`Действия с веткой «${session.title}»`}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={toggleMenu}
            className={cn(
              "flex h-10 w-9 items-center justify-center rounded-xl transition-all",
              menuOpen
                ? "bg-accent/20 text-accent"
                : "text-content-muted hover:bg-white/[0.06] hover:text-content"
            )}
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <MoreVertical size={18} strokeWidth={1.8} />
            )}
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              id={menuId}
              role="group"
              aria-label="Действия с веткой"
              style={{ maxHeight: menuPosition.maxHeight }}
              className={cn(
                "absolute right-0 z-30 w-56 overflow-y-auto overscroll-contain rounded-2xl border border-white/[0.08]",
                "bg-[#141824]/95 p-1.5 shadow-2xl backdrop-blur-2xl",
                menuPosition.openUpward ? "bottom-full mb-2" : "top-full mt-2"
              )}
            >
              {/* Кнопка закрепления / открепления */}
              <button
                type="button"
                className={actionClass}
                onClick={() => void runAction(() => toggleSessionPin(session.id))}
              >
                <Pin size={14} className={isPinned ? "rotate-45 fill-accent text-accent" : ""} />
                <span>{isPinned ? "Открепить ветку" : "Закрепить ветку"}</span>
              </button>

              <button
                type="button"
                className={actionClass}
                onClick={() => {
                  closeMenu(true);
                  setRenameOpen(true);
                }}
              >
                <Pencil size={14} />
                <span>Переименовать</span>
              </button>

              <button
                type="button"
                className={actionClass}
                onClick={() => void runAction(() => cloneSession(session))}
              >
                <Copy size={14} />
                <span>Клонировать ветку</span>
              </button>

              <button
                type="button"
                className={actionClass}
                onClick={() => void runAction(() => exportChatSession(session.id))}
              >
                <Download size={14} />
                <span>Экспорт чата (.json)</span>
              </button>

              <button type="button" className={actionClass} onClick={() => openStoryExport("html")}>
                <BookOpen size={14} aria-hidden="true" />
                <span>Скачать для чтения (.html)</span>
              </button>

              <button type="button" className={actionClass} onClick={() => openStoryExport("md")}>
                <FileText size={14} aria-hidden="true" />
                <span>Скачать для анализа (.md)</span>
              </button>

              <div className="my-1 border-t border-white/[0.06]" />

              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-danger hover:bg-danger/10 active:bg-danger/15"
                onClick={() => {
                  closeMenu(true);
                  setDeleteOpen(true);
                }}
              >
                <Trash2 size={14} />
                <span>Удалить ветку</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mx-3 mb-3 flex items-start gap-2 rounded-xl bg-danger/5 p-2.5 text-xs text-danger"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <p className="min-w-0 [overflow-wrap:anywhere]">{actionError}</p>
        </div>
      )}

      <PromptDialog
        open={renameOpen}
        title="Переименовать ветку"
        label="Название"
        initialValue={session.title}
        placeholder="Например: «Ночь в замке»"
        maxLength={120}
        required
        onClose={() => setRenameOpen(false)}
        onConfirm={(title) => runAction(() => renameSession(session.id, title))}
      />

      <ConfirmDialog
        open={deleteOpen}
        tone="danger"
        title="Удалить ветку диалога?"
        description={`Ветка «${session.title}» и все её сообщения будут удалены без возможности восстановления.`}
        confirmLabel="Удалить"
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => runAction(() => deleteSessionCascade(session.id))}
      />

      {storyFormat && (
        <StoryExportDialog sessionId={session.id} format={storyFormat} onClose={() => setStoryFormat(null)} />
      )}
    </div>
  );
}

function stripMeta(text: string): string {
  return text
    .replace(/```meta[\s\S]*?```/i, "")
    .replace(/\*/g, "")
    .trim();
}

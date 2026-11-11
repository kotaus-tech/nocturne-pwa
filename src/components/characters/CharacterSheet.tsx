import { useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowLeft,
  Pencil,
  Trash2,
  Copy,
  Download,
  Upload,
  FileJson,
  ImageDown,
  Loader2,
  AlertCircle,
  MessagesSquare,
  Sparkles,
  Pin,
  Wand2,
  Users,
  Heart,
  MoreHorizontal,
} from "lucide-react";
import { db, toggleCharacterFavorite } from "../../db";
import type { Character } from "../../types";
import {
  createSession,
  deleteCharacterCascade,
} from "../../utils/sessionActions";
import { exportCharacterFullBundle } from "../../utils/characterExport";
import {
  exportCharacterCardJson,
  exportCharacterCardPng,
} from "../../utils/characterCardFile";
import { SessionRow } from "../chats/SessionRow";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { ImagePromptModal } from "../common/ImagePromptModal";
import { ChatImportModal } from "../chats/ChatImportModal";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { GroupSceneModal } from "./GroupSceneModal";
import { renderRoleplayText } from "../../utils/textRenderer";
import { newId } from "../../utils/id";
import { cn } from "../../utils/cn";

interface CharacterSheetProps {
  character: Character | null;
  onClose: () => void;
  onEdit: (character: Character) => void;
  onOpenSession: (sessionId: string) => void;
}

export function CharacterSheet({
  character: characterProp,
  onClose,
  onEdit,
  onOpenSession,
}: CharacterSheetProps) {
  // Родитель отдаёт снимок персонажа на момент открытия. «Избранное» и «Закрепить»
  // пишут прямо в базу, поэтому актуальную запись читаем оттуда: иначе иконки
  // меняются только при повторном открытии карточки.
  const liveCharacter = useLiveQuery(
    () => (characterProp ? db.characters.get(characterProp.id) : undefined),
    [characterProp?.id]
  );
  const character = characterProp ? (liveCharacter ?? characterProp) : characterProp;
  const sessions = useLiveQuery(async () => {
    if (!character) return [];
    const list = await db.sessions
      .where("characterId")
      .equals(character.id)
      .sortBy("updatedAt");
    return list.reverse();
  }, [character?.id]);

  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pending, setPending] = useState<
    "create" | "delete" | "duplicate" | "export" | "card" | "cardPng" | null
  >(null);
  const [operationError, setOperationError] = useState<string | null>(null);

  if (!character) return null;

  const handleCreateSession = async () => {
    if (pending) return;
    setPending("create");
    setOperationError(null);

    try {
      const session = await createSession(character);
      onOpenSession(session.id);
      onClose();
    } catch (cause) {
      setOperationError(
        cause instanceof Error ? cause.message : "Не удалось создать ветку диалога."
      );
    } finally {
      setPending(null);
    }
  };

  const handleDelete = async () => {
    if (pending) return;

    setPending("delete");
    try {
      await deleteCharacterCascade(character.id);
      onClose();
    } catch (cause) {
      setOperationError(
        cause instanceof Error ? cause.message : "Не удалось удалить персонажа."
      );
    } finally {
      setPending(null);
    }
  };

  const handleDuplicate = async () => {
    if (pending) return;
    setPending("duplicate");
    try {
      const duplicated: Character = {
        ...character,
        id: newId(),
        name: `${character.name} (копия)`,
        createdAt: Date.now(),
      };
      await db.characters.add(duplicated);
      onClose();
    } catch (cause) {
      setOperationError(
        cause instanceof Error ? cause.message : "Не удалось дублировать персонажа."
      );
    } finally {
      setPending(null);
    }
  };

  const handleTogglePin = async () => {
    await db.characters.update(character.id, { isPinned: !character.isPinned });
  };

  const handleFullExport = async () => {
    if (pending) return;
    setPending("export");
    setOperationError(null);

    try {
      await exportCharacterFullBundle(character.id);
    } catch (cause) {
      setOperationError(
        cause instanceof Error ? cause.message : "Не удалось экспортировать архив персонажа."
      );
    } finally {
      setPending(null);
    }
  };

  const handleCardExport = () => {
    if (!character || pending) return;
    setOperationError(null);

    try {
      exportCharacterCardJson(character);
    } catch (cause) {
      setOperationError(
        cause instanceof Error
          ? cause.message
          : "Не удалось экспортировать карточку персонажа."
      );
    }
  };

  const handleCardPngExport = async () => {
    if (!character || pending) return;
    setPending("cardPng");
    setOperationError(null);

    try {
      await exportCharacterCardPng(character);
    } catch (cause) {
      setOperationError(
        cause instanceof Error
          ? cause.message
          : "Не удалось подготовить PNG-карточку."
      );
    } finally {
      setPending(null);
    }
  };

  const originTag = character.originTag?.trim() || "Оригинальный персонаж";
  const firstImpression = character.firstImpression?.trim() || character.personality?.trim();
  const startingPoint = character.startingPoint?.trim() || character.scenario?.trim();
  const tags = character.tags?.filter((t) => t.trim().length > 0) ?? [];
  const genre = character.genre?.trim();
  const isFavorite = !!character.isFavorite;

  /** Действие из листа «Ещё»: лист закрывается, затем выполняется действие. */
  const runMore = (action: () => void) => {
    setMoreOpen(false);
    window.setTimeout(action, 180);
  };

  const moreItems: { label: string; hint?: string; icon: ReactNode; danger?: boolean; busy?: boolean; run: () => void }[] = [
    {
      label: "Промпт для изображения",
      hint: "Портрет или сцена для генератора картинок",
      icon: <Wand2 size={19} aria-hidden="true" />,
      run: () => setPromptModalOpen(true),
    },
    {
      label: "Дублировать",
      hint: "Копия карточки без веток",
      icon: <Copy size={19} aria-hidden="true" />,
      busy: pending === "duplicate",
      run: () => void handleDuplicate(),
    },
    {
      label: "Импортировать ветку",
      hint: "Диалог из файла .json",
      icon: <Upload size={19} aria-hidden="true" />,
      run: () => setImportModalOpen(true),
    },
    {
      label: "Полный архив (.json)",
      hint: "Персонаж со всеми ветками, дневниками и памятью",
      icon: <Download size={19} aria-hidden="true" />,
      busy: pending === "export",
      run: () => void handleFullExport(),
    },
    {
      label: "Карточка V2 (.json)",
      hint: "Для SillyTavern, Risu, Chub, JanitorAI",
      icon: <FileJson size={19} aria-hidden="true" />,
      run: handleCardExport,
    },
    {
      label: "Карточка в PNG",
      hint: "Карточка внутри изображения с аватаром",
      icon: <ImageDown size={19} aria-hidden="true" />,
      busy: pending === "cardPng",
      run: () => void handleCardPngExport(),
    },
    {
      label: "Удалить персонажа",
      icon: <Trash2 size={19} aria-hidden="true" />,
      danger: true,
      run: () => setDeleteOpen(true),
    },
  ];

  const roundTop =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-zinc-100 backdrop-blur-md transition-colors hover:bg-black/60";

  return (
    <>
      <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-bg text-content">
        {/* Шапка поверх обложки: назад, избранное, закрепление, «ещё» */}
        <div className="sticky top-0 z-20 flex items-center gap-2 px-3 pb-2 pt-[max(10px,env(safe-area-inset-top))] lg:px-6">
          <button type="button" onClick={onClose} aria-label="Назад к библиотеке" className={roundTop}>
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => void toggleCharacterFavorite(character.id)}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? "Убрать из избранного" : "В избранное"}
            className={cn(roundTop, isFavorite && "text-[var(--relationship-affection)]")}
          >
            <Heart size={20} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handleTogglePin()}
            aria-pressed={!!character.isPinned}
            aria-label={character.isPinned ? "Открепить" : "Закрепить вверху библиотеки"}
            className={cn(roundTop, character.isPinned && "text-accent-soft-text")}
          >
            <Pin size={19} className={character.isPinned ? "rotate-45" : ""} fill={character.isPinned ? "currentColor" : "none"} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label="Ещё действия"
            aria-haspopup="dialog"
            className={roundTop}
          >
            <MoreHorizontal size={21} aria-hidden="true" />
          </button>
        </div>

        <div className="mx-auto -mt-[62px] w-full max-w-5xl lg:mt-0 lg:px-8 lg:pb-12">
          <div className="lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start lg:gap-10">
            {/* Обложка: на телефоне — на всю ширину, на десктопе — портрет слева */}
            <div className="relative h-[min(62vh,560px)] w-full overflow-hidden bg-surface-2 lg:sticky lg:top-20 lg:aspect-[3/4] lg:h-auto lg:rounded-3xl lg:border lg:border-white/[0.08]">
              {character.avatarUrl ? (
                <img
                  src={character.avatarUrl}
                  alt=""
                  className="h-full w-full object-cover object-[center_20%]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Avatar name={character.name} size={120} />
                </div>
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(9,11,16,0.55)_0%,rgba(9,11,16,0)_22%,rgba(9,11,16,0)_50%,rgba(9,11,16,1)_100%)] lg:bg-[linear-gradient(180deg,rgba(9,11,16,0.3)_0%,rgba(9,11,16,0)_30%)]"
              />
            </div>

            <div className="relative z-10 -mt-28 px-4 lg:mt-0 lg:px-0 lg:pt-4">
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-content-secondary">
                {genre ? `${genre} · ${originTag}` : originTag}
              </p>
              <h1 className="mt-1 text-[32px] font-bold leading-tight tracking-tight text-content lg:text-4xl">
                {character.name}
              </h1>
              {character.tagline && (
                <p className="mt-1.5 text-[15px] leading-snug text-accent-soft-text">{character.tagline}</p>
              )}
              {tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-white/[0.1] bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-zinc-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {operationError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-3.5 text-sm text-danger"
                >
                  <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
                  <span>{operationError}</span>
                </div>
              )}

              {/* Главные действия */}
              <div className="mt-5 space-y-2">
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => void handleCreateSession()}
                  className="btn btn--primary min-h-12 w-full text-[15px] lg:w-auto lg:px-8"
                >
                  {pending === "create" ? (
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={18} aria-hidden="true" />
                  )}
                  <span>Начать историю</span>
                </button>
                <div className="grid grid-cols-2 gap-2 lg:flex">
                  <button
                    type="button"
                    onClick={() => setGroupOpen(true)}
                    title="Собрать сцену, где этот персонаж — лидер"
                    className="btn btn--secondary w-full lg:w-auto"
                  >
                    <Users size={17} aria-hidden="true" />
                    <span>Групповая сцена</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEdit(character)}
                    className="btn btn--secondary w-full lg:w-auto"
                  >
                    <Pencil size={17} aria-hidden="true" />
                    <span>Редактировать</span>
                  </button>
                </div>
              </div>

              {character.description && (
                <section className="mt-7 space-y-2">
                  <h2 className="section-label">Описание</h2>
                  <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-300">
                    {character.description}
                  </p>
                </section>
              )}

              {(firstImpression || startingPoint) && (
                <div className="mt-6 space-y-2.5">
                  {firstImpression && (
                    <section className="glass-card p-4">
                      <h2 className="section-label">За первым впечатлением</h2>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-content-secondary">
                        {firstImpression}
                      </p>
                    </section>
                  )}
                  {startingPoint && (
                    <section className="glass-card p-4">
                      <h2 className="section-label">Точка отсчёта</h2>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-content-secondary">
                        {startingPoint}
                      </p>
                    </section>
                  )}
                </div>
              )}

              {character.firstMessage?.trim() && (
                <section className="mt-7 space-y-2.5">
                  <h2 className="section-label">Первое сообщение</h2>
                  <div className="flex items-end gap-2">
                    <Avatar src={character.avatarUrl} name={character.name} size={30} className="shrink-0" />
                    <div className="chat-bubble chat-bubble--assistant min-w-0 rounded-[18px] rounded-bl-md border border-[var(--message-assistant-border)] bg-[var(--message-assistant)] px-3.5 py-2.5 text-[15px]">
                      <div className="rp-text">{renderRoleplayText(character.firstMessage)}</div>
                    </div>
                  </div>
                </section>
              )}

              <section className="mt-8 space-y-2.5 pb-10">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="section-label">
                    Ветки диалога{sessions && sessions.length > 0 ? ` · ${sessions.length}` : ""}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(true)}
                    className="btn btn--ghost btn--sm text-[#c4b5fd]"
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>Импорт</span>
                  </button>
                </div>

                {sessions === undefined ? (
                  <div role="status" className="flex items-center gap-2 py-4 text-sm text-content-secondary">
                    <Loader2 size={16} className="animate-spin text-accent" aria-hidden="true" />
                    <span>Загружаем ветки…</span>
                  </div>
                ) : sessions.length > 0 ? (
                  <ul className="-mx-1.5">
                    {sessions.map((session) => (
                      <li key={session.id}>
                        <SessionRow
                          session={session}
                          character={character}
                          onOpen={() => {
                            onOpenSession(session.id);
                            onClose();
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="flex items-center gap-3 rounded-2xl border border-dashed border-white/[0.1] p-4">
                    <MessagesSquare size={20} className="shrink-0 text-content-muted" aria-hidden="true" />
                    <p className="text-sm text-content-secondary">
                      Историй с этим персонажем пока нет. Нажмите «Начать историю».
                    </p>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} variant="sheet" size="sm" title={character.name}>
        <div className="glass-card overflow-hidden">
          {moreItems.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={item.busy}
              onClick={() => runMore(item.run)}
              className="glass-row flex min-h-[58px] w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03] disabled:opacity-50"
            >
              <span
                className={cn(
                  "flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl",
                  item.danger ? "bg-danger/10 text-danger" : "bg-white/[0.07] text-content"
                )}
              >
                {item.busy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : item.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block text-[15px] font-semibold", item.danger ? "text-danger" : "text-content")}>
                  {item.label}
                </span>
                {item.hint && <span className="block text-xs text-content-secondary">{item.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        tone="danger"
        title={`Удалить персонажа «${character.name}»?`}
        description="Вместе с ним будут удалены все его ветки диалогов, дневники и воспоминания. Действие необратимо."
        confirmLabel="Удалить персонажа"
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => handleDelete()}
      />

      <ImagePromptModal
        open={promptModalOpen}
        onClose={() => setPromptModalOpen(false)}
        character={character}
      />

      <GroupSceneModal
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        lockedId={character.id}
        onCreated={(sessionId) => {
          onOpenSession(sessionId);
          onClose();
        }}
      />

      <ChatImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        initialCharacterId={character.id}
        onSuccess={(sessionId) => {
          setImportModalOpen(false);
          onOpenSession(sessionId);
          onClose();
        }}
      />
    </>
  );
}
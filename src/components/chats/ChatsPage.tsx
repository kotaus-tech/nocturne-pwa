import { useCallback, useState, useMemo, type DragEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Reorder, useDragControls } from "framer-motion";
import { MessagesSquare, Search, Upload, X } from "lucide-react";
import { db, updatePinnedSessionsOrder } from "../../db";
import { SessionRow } from "./SessionRow";
import { PinnedChatDragHandle } from "./PinnedChatDragHandle";
import { ChatImportModal } from "./ChatImportModal";
import type { Character, ChatSession } from "../../types";
import { cn } from "../../utils/cn";

interface ChatsPageProps {
  onOpenSession: (sessionId: string) => void;
  /** Ветка, открытая рядом (десктоп): её строка подсвечивается. */
  activeSessionId?: string | null;
  /**
   * `column` — средняя колонка десктопа рядом с открытым чатом: без больших
   * отступов страницы, список прокручивается сам.
   */
  variant?: "page" | "column";
}

type ChatFilter = "all" | "solo" | "group" | "pinned";

const FILTERS: { value: ChatFilter; label: string }[] = [
  { value: "all", label: "Все" },
  { value: "solo", label: "Личные" },
  { value: "group", label: "Группы" },
  { value: "pinned", label: "Закреплённые" },
];

const isGroupSession = (session: ChatSession) => (session.characterIds?.length ?? 0) > 0;

/** Компонент для плавной перестановки закрепленного чата */
function ReorderablePinnedItem({
  session,
  character,
  secondCharacter,
  active,
  onOpen,
}: {
  session: ChatSession;
  character?: Character;
  secondCharacter?: Character;
  active: boolean;
  onOpen: () => void;
}) {
  const dragControls = useDragControls();
  const startDrag = useCallback((event: PointerEvent) => dragControls.start(event), [dragControls]);

  return (
    <Reorder.Item
      value={session}
      dragListener={false}
      dragControls={dragControls}
      className="relative select-none"
    >
      <SessionRow
        session={session}
        character={character}
        secondCharacter={secondCharacter}
        active={active}
        onOpen={onOpen}
        reorderHandle={<PinnedChatDragHandle startDrag={startDrag} />}
      />
    </Reorder.Item>
  );
}

export function ChatsPage({
  onOpenSession,
  activeSessionId = null,
  variant = "page",
}: ChatsPageProps) {
  const sessions = useLiveQuery(
    () => db.sessions.orderBy("updatedAt").reverse().toArray(),
    []
  );
  const characters = useLiveQuery(() => db.characters.toArray(), []);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [draggedFile, setDraggedFile] = useState<File | null>(null);
  const [isWindowDragOver, setIsWindowDragOver] = useState(false);
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [query, setQuery] = useState("");

  const charMap = useMemo(
    () => new Map((characters ?? []).map((c) => [c.id, c])),
    [characters]
  );

  const loading = sessions === undefined || characters === undefined;
  const isColumn = variant === "column";

  // Поиск по названию ветки и именам участников; фильтры — по типу ветки.
  const visibleSessions = useMemo(() => {
    if (!sessions) return [];
    const needle = query.trim().toLowerCase();

    return sessions.filter((session) => {
      if (filter === "solo" && isGroupSession(session)) return false;
      if (filter === "group" && !isGroupSession(session)) return false;
      if (filter === "pinned" && !session.isPinned) return false;
      if (!needle) return true;

      const names = [session.characterId, ...(session.characterIds ?? [])]
        .map((id) => charMap.get(id)?.name ?? "")
        .join(" ");
      return `${session.title} ${names}`.toLowerCase().includes(needle);
    });
  }, [sessions, filter, query, charMap]);

  // Закреплённые сверху (их порядок задаёт игрок), остальные — по свежести.
  const { pinnedSessions, unpinnedSessions } = useMemo(() => {
    const pinned = visibleSessions
      .filter((s) => !!s.isPinned)
      .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0));

    const unpinned = visibleSessions
      .filter((s) => !s.isPinned)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return { pinnedSessions: pinned, unpinnedSessions: unpinned };
  }, [visibleSessions]);

  // Перетаскивать закреплённые можно, только когда виден весь их список.
  const canReorderPinned = !query.trim() && (filter === "all" || filter === "pinned");

  const handleReorderPinned = (newOrder: ChatSession[]) => {
    void updatePinnedSessionsOrder(newOrder.map((s) => s.id));
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (!isWindowDragOver) setIsWindowDragOver(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsWindowDragOver(false);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsWindowDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.name.endsWith(".json")) {
      setDraggedFile(file);
      setImportModalOpen(true);
    }
  };

  const openImport = () => {
    setDraggedFile(null);
    setImportModalOpen(true);
  };

  const rowProps = (session: ChatSession) => ({
    session,
    character: charMap.get(session.characterId),
    secondCharacter: session.characterIds?.[0]
      ? charMap.get(session.characterIds[0])
      : undefined,
    active: session.id === activeSessionId,
    onOpen: () => onOpenSession(session.id),
  });

  const hasAnySessions = Boolean(sessions && sessions.length > 0);

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative w-full",
        isColumn
          ? "flex h-full flex-col"
          : "mx-auto max-w-3xl px-[max(8px,env(safe-area-inset-left))] pb-8 pt-[max(8px,env(safe-area-inset-top))] sm:px-6 sm:pt-8"
      )}
    >
      {/* Оверлей при Drag-and-Drop файла на всю страницу */}
      {isWindowDragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-md">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-sheet p-8 text-center shadow-2xl">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/20 text-accent">
              <Upload size={32} />
            </div>
            <p className="text-base font-bold text-zinc-100">
              Отпустите JSON-файл для импорта ветки
            </p>
            <p className="text-xs text-content-secondary">
              Откроется окно предварительного просмотра диалога
            </p>
          </div>
        </div>
      )}

      <header className={cn("shrink-0", isColumn ? "px-4 pb-2 pt-4" : "px-2 pb-2")}>
        <div className="flex h-12 items-center gap-2">
          <h1 className={cn("min-w-0 flex-1 font-bold tracking-tight text-content", isColumn ? "text-[22px]" : "text-[26px]")}>
            Чаты
          </h1>
          <button
            type="button"
            onClick={openImport}
            aria-label="Импорт чата"
            title="Импорт чата из файла"
            className="btn btn--ghost btn--round"
          >
            <Upload size={20} aria-hidden="true" />
          </button>
        </div>

        {hasAnySessions && (
          <>
            <div className="relative mt-1">
              <Search
                size={18}
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-content-muted"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск по чатам"
                aria-label="Поиск по чатам"
                className="h-[42px] w-full rounded-full border border-transparent bg-white/[0.06] pl-10 pr-10 text-[15px] text-content placeholder:text-content-muted focus:border-accent/50 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Очистить поиск"
                  className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Какие чаты показать"
              className="no-scrollbar -mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-1"
            >
              {FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={filter === item.value}
                  onClick={() => setFilter(item.value)}
                  className="chip shrink-0"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      <div className={cn(isColumn ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4" : "")}>
        {loading ? (
          <div role="status" aria-label="Загрузка чатов">
            <div aria-hidden="true" className="space-y-1">
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="flex items-center gap-3 p-3">
                  <div className="h-[52px] w-[52px] shrink-0 rounded-full bg-surface-3" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="h-3.5 w-1/3 rounded bg-surface-3" />
                    <div className="h-2.5 w-2/3 rounded bg-surface-2" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : hasAnySessions ? (
          visibleSessions.length > 0 ? (
            <div>
              {pinnedSessions.length > 0 &&
                (canReorderPinned ? (
                  <Reorder.Group
                    axis="y"
                    values={pinnedSessions}
                    onReorder={handleReorderPinned}
                    aria-label="Закреплённые чаты"
                  >
                    {pinnedSessions.map((session) => (
                      <ReorderablePinnedItem key={session.id} {...rowProps(session)} />
                    ))}
                  </Reorder.Group>
                ) : (
                  <ul aria-label="Закреплённые чаты">
                    {pinnedSessions.map((session) => (
                      <li key={session.id}>
                        <SessionRow {...rowProps(session)} />
                      </li>
                    ))}
                  </ul>
                ))}

              {unpinnedSessions.length > 0 && (
                <ul aria-label="Чаты">
                  {unpinnedSessions.map((session) => (
                    <li key={session.id}>
                      <SessionRow {...rowProps(session)} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="px-4 py-10 text-center text-sm text-content-secondary">
              Ничего не нашлось. Попробуйте другое слово или фильтр.
            </p>
          )
        ) : (
          <section className="flex flex-col items-center px-4 py-12 text-center">
            <div
              aria-hidden="true"
              className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/10 text-accent"
            >
              <MessagesSquare size={26} strokeWidth={1.6} />
            </div>

            <h2 className="text-lg font-semibold tracking-tight text-content">
              Здесь начнётся ваша история
            </h2>

            <p className="mt-2 max-w-sm text-sm leading-relaxed text-content-secondary">
              Пока нет ни одной ветки диалога. Выберите персонажа в библиотеке или импортируйте сохранённый файл.
            </p>

            <button type="button" onClick={openImport} className="btn btn--primary mt-5">
              <Upload size={16} aria-hidden="true" />
              <span>Импортировать ветку (.json)</span>
            </button>
          </section>
        )}
      </div>

      <ChatImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        initialFile={draggedFile}
        onSuccess={(sessionId) => {
          setImportModalOpen(false);
          onOpenSession(sessionId);
        }}
      />
    </div>
  );
}

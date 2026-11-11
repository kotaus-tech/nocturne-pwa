import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Search, X } from "lucide-react";
import { db } from "../../db";
import type { TabKey } from "../layout/BottomNav";
import {
  searchEverything,
  type GlobalSearchHit,
  type GlobalSearchKind,
} from "../../services/globalSearch";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
  onNavigate: (tab: TabKey) => void;
}

const KIND_META: Record<GlobalSearchKind, { label: string; tab: TabKey }> = {
  character: { label: "Персонажи", tab: "characters" },
  session: { label: "Ветки", tab: "chats" },
  message: { label: "Реплики", tab: "chats" },
  lore: { label: "Миры", tab: "lore" },
  diary: { label: "Дневники", tab: "diary" },
  memory: { label: "Память", tab: "memory" },
};

/**
 * Поиск по всему миру игрока: персонажи, ветки, реплики, лорбуки, дневники и
 * память. Данные читаются один раз при открытии — этого хватает, а держать
 * подписку на все сообщения ради поиска слишком дорого.
 */
export function GlobalSearchModal({ open, onClose, onOpenSession, onNavigate }: Props) {
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<GlobalSearchKind | "all">("all");
  const inputRef = useRef<HTMLInputElement>(null);

  const data = useLiveQuery(
    async () => {
      const [characters, sessions, messages] = await Promise.all([
        db.characters.toArray(),
        db.sessions.orderBy("updatedAt").reverse().toArray(),
        db.messages.toArray(),
      ]);

      return { characters, sessions, messages };
    },
    [open],
    undefined
  );

  useEffect(() => {
    if (!open) {
      setQuery("");
      setKindFilter("all");
      return;
    }

    const timer = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const hits = useMemo(
    () => (data ? searchEverything(query, data) : []),
    [data, query]
  );

  const grouped = useMemo(() => {
    const map = new Map<GlobalSearchKind, GlobalSearchHit[]>();
    for (const hit of hits) {
      const list = map.get(hit.kind) ?? [];
      list.push(hit);
      map.set(hit.kind, list);
    }
    return [...map.entries()];
  }, [hits]);

  const openHit = (hit: GlobalSearchHit) => {
    onClose();

    if (hit.sessionId) {
      onOpenSession(hit.sessionId);
      return;
    }

    onNavigate(KIND_META[hit.kind].tab);
  };

  if (!open) return null;

  // Фильтр по разделу, которого нет в новых результатах, сбрасывается на «Все».
  const activeKind = grouped.some(([kind]) => kind === kindFilter) ? kindFilter : "all";
  const visibleGroups = activeKind === "all" ? grouped : grouped.filter(([kind]) => kind === activeKind);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 backdrop-blur-sm sm:items-start sm:px-4 sm:pt-[8vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Поиск по моему миру"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex w-full flex-col overflow-hidden bg-sheet pt-[env(safe-area-inset-top)] sm:max-h-[80vh] sm:max-w-2xl sm:rounded-3xl sm:border sm:border-white/[0.09] sm:pt-0 sm:shadow-2xl">
        <div className="flex items-center gap-1.5 py-2 pl-3 pr-2">
          <div className="relative min-w-0 flex-1">
            <Search
              size={18}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-accent-soft-text"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && hits[0]) openHit(hits[0]);
              }}
              placeholder="Персонаж, реплика, мир…"
              aria-label="Поисковый запрос"
              className="h-[46px] w-full rounded-full border border-accent/50 bg-surface-2 pl-10 pr-10 text-base text-content outline-none placeholder:text-content-muted"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Очистить запрос"
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>

          <button type="button" onClick={onClose} aria-label="Закрыть поиск" className="btn btn--ghost min-h-11 px-2.5 text-accent-soft-text">
            Отмена
          </button>
        </div>

        {grouped.length > 0 && (
          <div role="group" aria-label="Где искать" className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3">
            <button type="button" aria-pressed={activeKind === "all"} onClick={() => setKindFilter("all")} className="chip shrink-0">
              Все <span className="font-medium text-content-muted">{hits.length}</span>
            </button>
            {grouped.map(([kind, list]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={activeKind === kind}
                onClick={() => setKindFilter(kind)}
                className="chip shrink-0"
              >
                {KIND_META[kind].label} <span className="font-medium text-content-muted">{list.length}</span>
              </button>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          {!data && (
            <div className="flex items-center gap-2 py-6 text-sm text-content-secondary">
              <Loader2 size={16} className="animate-spin text-accent" aria-hidden="true" />
              <span>Открываем вашу библиотеку…</span>
            </div>
          )}

          {data && query.trim().length < 2 && (
            <p className="py-6 text-sm leading-relaxed text-content-muted">
              Начните вводить хотя бы два символа — поиск пройдёт по персонажам, веткам, репликам, мирам, дневникам и памяти.
            </p>
          )}

          {data && query.trim().length >= 2 && hits.length === 0 && (
            <p className="py-6 text-sm text-content-muted">Ничего не нашлось. Попробуйте другое слово или имя героя.</p>
          )}

          {visibleGroups.map(([kind, list]) => (
            <section key={kind} className="space-y-2">
              <h3 className="section-label ml-1">{KIND_META[kind].label}</h3>
              <ul className="glass-card overflow-hidden">
                {list.map((hit) => (
                  <li key={`${hit.kind}-${hit.id}`} className="glass-row">
                    <button
                      type="button"
                      onClick={() => openHit(hit)}
                      className="block min-h-14 w-full px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.04] focus-visible:outline-none"
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-content">
                          {highlight(hit.title, query)}
                        </span>
                        {hit.subtitle && (
                          <span className="max-w-[45%] shrink-0 truncate text-xs text-content-muted">{hit.subtitle}</span>
                        )}
                      </span>
                      {hit.snippet && (
                        <span className="mt-0.5 line-clamp-2 block text-[13px] leading-relaxed text-content-secondary">
                          {highlight(hit.snippet, query)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Подсвечивает первое совпадение запроса в строке (без учёта регистра и «ё»). */
function highlight(text: string, query: string): ReactNode {
  const q = normalize(query.trim());
  if (q.length < 2) return text;
  const index = normalize(text).indexOf(q);
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded-[3px] bg-accent/35 px-0.5 text-white">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е");
}

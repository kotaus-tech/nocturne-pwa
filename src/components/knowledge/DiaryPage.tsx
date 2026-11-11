import { useState, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Lock, NotebookPen, Search, Trash2 } from "lucide-react";
import { db } from "../../db";
import { Avatar } from "../common/Avatar";
import { cn } from "../../utils/cn";
import type { DiaryEntry, Character, ChatSession } from "../../types";
import {
  CharacterFilterChips,
  KnowledgeEmpty,
  KnowledgeHeader,
  KnowledgeSearch,
  groupByCharacter,
} from "./KnowledgeParts";

export function DiaryPage({ onBack }: { onBack?: () => void }) {
  const [query, setQuery] = useState("");
  // На телефоне поиск спрятан за иконкой в шапке: лента важнее.
  const [searchOpen, setSearchOpen] = useState(false);
  const [characterFilter, setCharacterFilter] = useState<string>("all");

  const characters = useLiveQuery(() => db.characters.toArray(), []);
  const sessions = useLiveQuery(() => db.sessions.toArray(), []);

  const characterMap = useMemo(
    () => new Map((characters ?? []).map((c) => [c.id, c])),
    [characters]
  );

  const allEntries = useMemo(() => {
    if (!sessions || !characters) return [];
    const list: {
      entry: DiaryEntry;
      session: ChatSession;
      character: Character;
    }[] = [];

    for (const session of sessions) {
      const character = characterMap.get(session.characterId);
      if (!character) continue;

      for (const entry of session.diary ?? []) {
        list.push({ entry, session, character });
      }
    }

    return list.sort((a, b) => b.entry.timestamp - a.entry.timestamp);
  }, [sessions, characters, characterMap]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allEntries.filter((item) => {
      if (characterFilter !== "all" && item.character.id !== characterFilter) {
        return false;
      }
      if (!q) return true;
      // В режиме тайны текст и настроение скрыты: по ним не ищем, иначе
      // список раскрыл бы содержимое косвенно.
      const searchable = !item.session.mysteryMode;
      return (
        (searchable && item.entry.thought.toLowerCase().includes(q)) ||
        (searchable && !!item.entry.mood && item.entry.mood.toLowerCase().includes(q)) ||
        item.character.name.toLowerCase().includes(q)
      );
    });
  }, [allEntries, query, characterFilter]);

  const chipItems = useMemo(
    () => groupByCharacter(allEntries).map((group) => ({ character: group.character, count: group.items.length })),
    [allEntries]
  );

  const deleteDiaryEntry = async (sessionId: string, entryId: string) => {
    const session = await db.sessions.get(sessionId);
    if (!session) return;

    const updated = (session.diary || []).filter((e) => e.id !== entryId);
    await db.sessions.update(sessionId, { diary: updated });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-8 lg:pt-7">
      <KnowledgeHeader
        title="Дневники"
        subtitle="Мысли, которые герои не говорят вслух. Записи появляются сами, когда сцена задевает их за живое."
        onBack={onBack}
        action={
          allEntries.length > 0 ? (
            <span className="lg:hidden">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="Поиск"
                aria-expanded={searchOpen}
                className="btn btn--ghost btn--round"
              >
                <Search size={20} aria-hidden="true" />
              </button>
            </span>
          ) : undefined
        }
      />

      {allEntries.length === 0 ? (
        <KnowledgeEmpty
          icon={<NotebookPen size={24} aria-hidden="true" />}
          title="Дневники пока пусты"
          text="Когда диалог становится эмоционально глубоким, персонажи делают записи в личном дневнике."
        />
      ) : (
        <>
          <div className={cn(!searchOpen && !query && "hidden lg:block")}>
            <KnowledgeSearch value={query} onChange={setQuery} placeholder="Поиск по записям и настроению" />
          </div>
          <CharacterFilterChips
            items={chipItems}
            value={characterFilter}
            onChange={setCharacterFilter}
            total={allEntries.length}
          />

          {filteredEntries.length === 0 ? (
            <p className="py-8 text-center text-sm text-content-secondary">Записей не найдено.</p>
          ) : (
            <div className="space-y-3 pt-1">
              {filteredEntries.map(({ entry, session, character }) => (
                <article key={entry.id} className="glass-card space-y-2.5 py-3.5 pl-3.5 pr-2">
                  <div className="flex items-center gap-2.5">
                    <Avatar src={character.avatarUrl} name={character.name} size={36} />
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-sm font-bold text-content">
                        {character.name}
                        {entry.entryNumber > 0 && (
                          <span className="font-medium text-content-muted"> · запись {entry.entryNumber}</span>
                        )}
                      </h2>
                      <p className="truncate text-xs text-content-muted">
                        {formatEntryDate(entry.timestamp)} · {session.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteDiaryEntry(session.id, entry.id)}
                      aria-label="Удалить запись"
                      className="btn btn--ghost btn--round h-10 min-h-10 w-10 text-content-muted hover:text-danger"
                    >
                      <Trash2 size={17} aria-hidden="true" />
                    </button>
                  </div>

                  {session.mysteryMode ? (
                    <p className="flex items-center gap-2 text-sm text-content-secondary">
                      <Lock size={15} aria-hidden="true" />
                      Скрыто режимом тайны
                    </p>
                  ) : (
                    <div className="space-y-2.5 pr-1.5">
                      {entry.mood && (
                        <span className="inline-flex min-h-[26px] items-center rounded-full bg-accent/[0.14] px-2.5 text-xs font-semibold text-accent-soft-text">
                          {entry.mood}
                        </span>
                      )}
                      <p className="novel-font whitespace-pre-wrap text-base italic leading-relaxed text-zinc-200">
                        {entry.thought}
                      </p>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function formatEntryDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

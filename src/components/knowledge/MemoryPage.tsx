import { useState, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BrainCircuit, Lock, Pin, Plus, Trash2 } from "lucide-react";
import { db } from "../../db";
import { Avatar } from "../common/Avatar";
import { Modal } from "../common/Modal";
import { cn } from "../../utils/cn";
import { newId } from "../../utils/id";
import type { ExtractedFact, Character, ChatSession } from "../../types";
import {
  CharacterFilterChips,
  CharacterGroup,
  KnowledgeEmpty,
  KnowledgeHeader,
  KnowledgeSearch,
  groupByCharacter,
} from "./KnowledgeParts";

export function MemoryPage({ onBack }: { onBack?: () => void }) {
  const [query, setQuery] = useState("");
  const [characterFilter, setCharacterFilter] = useState<string>("all");
  const [newFactContent, setNewFactContent] = useState("");
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [addingOpen, setAddingOpen] = useState(false);

  const characters = useLiveQuery(() => db.characters.toArray(), []);
  const sessions = useLiveQuery(() => db.sessions.toArray(), []);

  const characterMap = useMemo(
    () => new Map((characters ?? []).map((c) => [c.id, c])),
    [characters]
  );

  // Сбор всех фактов из всех сессий
  const allFacts = useMemo(() => {
    if (!sessions || !characters) return [];
    const list: {
      fact: ExtractedFact;
      session: ChatSession;
      character: Character;
    }[] = [];

    for (const session of sessions) {
      const character = characterMap.get(session.characterId);
      if (!character) continue;

      for (const fact of session.extractedFacts ?? []) {
        list.push({ fact, session, character });
      }
    }

    return list.sort((a, b) => {
      if (a.fact.isPinned && !b.fact.isPinned) return -1;
      if (!a.fact.isPinned && b.fact.isPinned) return 1;
      return b.fact.createdAt - a.fact.createdAt;
    });
  }, [sessions, characters, characterMap]);

  const filteredFacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allFacts.filter((item) => {
      if (characterFilter !== "all" && item.character.id !== characterFilter) {
        return false;
      }
      if (!q) return true;
      // В режиме тайны текст и ключи скрыты: поиск по ним не работает,
      // иначе список раскрыл бы содержимое косвенно.
      const searchable = !item.session.mysteryMode;
      return (
        (searchable && item.fact.content.toLowerCase().includes(q)) ||
        (searchable && item.fact.keys.some((k) => k.toLowerCase().includes(q))) ||
        item.character.name.toLowerCase().includes(q)
      );
    });
  }, [allFacts, query, characterFilter]);

  const togglePin = async (sessionId: string, factId: string) => {
    const session = await db.sessions.get(sessionId);
    if (!session) return;

    const updated = (session.extractedFacts || []).map((f) =>
      f.id === factId ? { ...f, isPinned: !f.isPinned } : f
    );
    await db.sessions.update(sessionId, { extractedFacts: updated });
  };

  const deleteFact = async (sessionId: string, factId: string) => {
    const session = await db.sessions.get(sessionId);
    if (!session) return;

    const updated = (session.extractedFacts || []).filter((f) => f.id !== factId);
    await db.sessions.update(sessionId, { extractedFacts: updated });
  };

  const groups = useMemo(() => groupByCharacter(filteredFacts), [filteredFacts]);
  const chipItems = useMemo(
    () => groupByCharacter(allFacts).map((group) => ({ character: group.character, count: group.items.length })),
    [allFacts]
  );

  // Факт пишется в ветку персонажа, поэтому выбрать можно только тех, с кем есть чат.
  const charactersWithChats = useMemo(() => {
    const ids = new Set((sessions ?? []).map((s) => s.characterId));
    return (characters ?? []).filter((c) => ids.has(c.id));
  }, [sessions, characters]);

  const openAdding = () => {
    const preferred =
      characterFilter !== "all" && charactersWithChats.some((c) => c.id === characterFilter)
        ? characterFilter
        : charactersWithChats[0]?.id;
    if (!preferred) return;
    setSelectedCharId(preferred);
    setAddingOpen(true);
  };

  const handleCreateFact = async () => {
    if (!newFactContent.trim() || !selectedCharId) return;
    const session = (sessions || []).find((s) => s.characterId === selectedCharId);
    if (!session) return;

    const newFact: ExtractedFact = {
      id: newId(),
      keys: ["Заметка"],
      content: newFactContent.trim(),
      createdAt: Date.now(),
      isPinned: true,
    };

    const updated = [...(session.extractedFacts || []), newFact];
    await db.sessions.update(session.id, { extractedFacts: updated });
    setNewFactContent("");
    setAddingOpen(false);
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-8 lg:pt-7">
      <KnowledgeHeader
        title="Память"
        subtitle="Факты и обещания, которые модель вынесла из ваших диалогов. Закреплённые попадают в каждый запрос."
        onBack={onBack}
        action={
          charactersWithChats.length > 0 ? (
            <button type="button" onClick={openAdding} aria-label="Добавить факт" className="btn btn--accent btn--round">
              <Plus size={22} aria-hidden="true" />
            </button>
          ) : undefined
        }
      />

      {allFacts.length === 0 ? (
        <KnowledgeEmpty
          icon={<BrainCircuit size={24} aria-hidden="true" />}
          title="Память пуста"
          text="По мере диалогов модель сама выносит сюда важные факты. Добавить свой можно кнопкой «+»."
        />
      ) : (
        <>
          <KnowledgeSearch value={query} onChange={setQuery} placeholder="Поиск по фактам и персонажам" />
          <CharacterFilterChips
            items={chipItems}
            value={characterFilter}
            onChange={setCharacterFilter}
            total={allFacts.length}
          />

          {groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-content-secondary">Ничего не нашлось.</p>
          ) : (
            <div className="space-y-6 pt-1">
              {groups.map((group) => (
                <CharacterGroup key={group.character.id} character={group.character} count={group.items.length}>
                  {group.items.map(({ fact, session }) => (
                    <div key={fact.id} className="glass-row flex items-start gap-1 py-3 pl-3.5 pr-1.5">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {session.mysteryMode ? (
                          <p className="flex items-center gap-2 text-sm text-content-secondary">
                            <Lock size={15} aria-hidden="true" />
                            Скрыто режимом тайны
                          </p>
                        ) : (
                          <p className="novel-font whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-200">
                            {fact.content}
                          </p>
                        )}
                        <p className="truncate text-xs text-content-muted">
                          {fact.isPinned && "Закреплено · "}
                          {session.title} · {formatFactDate(fact.createdAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void togglePin(session.id, fact.id)}
                        aria-pressed={!!fact.isPinned}
                        aria-label={fact.isPinned ? "Открепить" : "Закрепить"}
                        className={cn(
                          "btn btn--round h-10 min-h-10 w-10",
                          fact.isPinned ? "bg-accent/[0.18] text-accent-soft-text" : "btn--ghost text-content-muted"
                        )}
                      >
                        <Pin size={17} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteFact(session.id, fact.id)}
                        aria-label="Удалить воспоминание"
                        className="btn btn--ghost btn--round h-10 min-h-10 w-10 text-content-muted hover:text-danger"
                      >
                        <Trash2 size={17} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </CharacterGroup>
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={addingOpen}
        onClose={() => setAddingOpen(false)}
        variant="sheet"
        size="sm"
        title="Новый факт"
        footer={
          <button
            type="button"
            onClick={() => void handleCreateFact()}
            disabled={!newFactContent.trim() || !selectedCharId}
            className="btn btn--primary w-full"
          >
            Сохранить в память
          </button>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="ml-1 text-[13px] font-semibold text-zinc-300">Кто запомнит</p>
            <div role="group" aria-label="Кто запомнит" className="flex flex-wrap gap-2">
              {charactersWithChats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={selectedCharId === c.id}
                  onClick={() => setSelectedCharId(c.id)}
                  className="chip chip--lg pl-1.5"
                >
                  <Avatar src={c.avatarUrl} name={c.name} size={28} />
                  <span className="max-w-[10rem] truncate">{c.name}</span>
                </button>
              ))}
            </div>
          </div>
          <label className="block space-y-1.5">
            <span className="ml-1 block text-[13px] font-semibold text-zinc-300">Что запомнить навсегда</span>
            <textarea
              rows={4}
              value={newFactContent}
              onChange={(e) => setNewFactContent(e.target.value)}
              placeholder="Например: Алекс подарил мне серебряный кулон"
              className="input-field resize-none"
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}

function formatFactDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

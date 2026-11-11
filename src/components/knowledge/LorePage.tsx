import { useState, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BookOpen } from "lucide-react";
import { db } from "../../db";
import { Switch } from "../common/Switch";
import { CharacterEditor } from "../characters/CharacterEditor";
import { cn } from "../../utils/cn";
import type { LorebookEntry, Character } from "../../types";
import {
  CharacterFilterChips,
  CharacterGroup,
  KnowledgeEmpty,
  KnowledgeHeader,
  KnowledgeSearch,
  groupByCharacter,
} from "./KnowledgeParts";

export function LorePage({ onBack }: { onBack?: () => void }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Character | null>(null);
  const [characterFilter, setCharacterFilter] = useState<string>("all");

  const characters = useLiveQuery(() => db.characters.toArray(), []);

  const allLore = useMemo(() => {
    if (!characters) return [];
    const list: { entry: LorebookEntry; character: Character }[] = [];

    for (const character of characters) {
      for (const entry of character.lorebook ?? []) {
        list.push({ entry, character });
      }
    }
    return list;
  }, [characters]);

  const chipItems = useMemo(
    () => groupByCharacter(allLore).map((group) => ({ character: group.character, count: group.items.length })),
    [allLore]
  );

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = allLore.filter((item) => {
      if (characterFilter !== "all" && item.character.id !== characterFilter) return false;
      if (!q) return true;
      return (
        item.entry.content.toLowerCase().includes(q) ||
        item.entry.keys.some((k) => k.toLowerCase().includes(q)) ||
        item.character.name.toLowerCase().includes(q)
      );
    });
    return groupByCharacter(filtered);
  }, [allLore, query, characterFilter]);

  const toggleLoreActive = async (characterId: string, entryId: string) => {
    const char = await db.characters.get(characterId);
    if (!char) return;

    const updated = char.lorebook.map((e) =>
      e.id === entryId ? { ...e, isActive: !e.isActive } : e
    );
    await db.characters.update(characterId, { lorebook: updated });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-8 lg:pt-7">
      <KnowledgeHeader
        title="Миры и знания"
        subtitle="Места, магия, термины. Запись попадает в запрос, когда в разговоре звучит один из её ключей."
        onBack={onBack}
      />

      {allLore.length === 0 ? (
        <KnowledgeEmpty
          icon={<BookOpen size={24} aria-hidden="true" />}
          title="Записей пока нет"
          text="Добавить факты о мире можно в редакторе персонажа, вкладка «База»."
        />
      ) : (
        <>
          <KnowledgeSearch value={query} onChange={setQuery} placeholder="Ключ, термин или текст записи" />
          <CharacterFilterChips
            items={chipItems}
            value={characterFilter}
            onChange={setCharacterFilter}
            total={allLore.length}
          />

          {groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-content-secondary">Ничего не нашлось.</p>
          ) : (
            <div className="space-y-6 pt-1">
              {groups.map((group) => (
                <CharacterGroup
                  key={group.character.id}
                  character={group.character}
                  count={group.items.length}
                  action={
                    <button
                      type="button"
                      onClick={() => setEditing(group.character)}
                      className="btn btn--ghost btn--sm -mr-2 text-accent-soft-text"
                    >
                      Править в карточке
                    </button>
                  }
                >
                  {group.items.map(({ entry, character }) => (
                    <div key={entry.id} className="glass-row flex items-start gap-3 py-3 pl-3.5 pr-1.5">
                      <div className={cn("min-w-0 flex-1 transition-opacity", !entry.isActive && "opacity-55")}>
                        {entry.keys.length > 0 && (
                          <div className="mb-1.5 flex flex-wrap gap-1">
                            {entry.keys.map((key) => (
                              <span
                                key={key}
                                className="rounded-md bg-accent/[0.14] px-1.5 py-0.5 text-xs font-medium text-accent-soft-text"
                              >
                                {key}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">{entry.content}</p>
                      </div>
                      <Switch
                        checked={entry.isActive}
                        onChange={() => void toggleLoreActive(character.id, entry.id)}
                        label={`Запись «${entry.keys[0] ?? entry.content.slice(0, 24)}» активна`}
                        className="-mt-1.5"
                      />
                    </div>
                  ))}
                </CharacterGroup>
              ))}
            </div>
          )}
        </>
      )}

      <CharacterEditor
        open={editing !== null}
        initial={editing}
        initialTab="lore"
        onClose={() => setEditing(null)}
        onSave={async (character) => {
          await db.characters.put(character);
          setEditing(null);
        }}
      />
    </div>
  );
}

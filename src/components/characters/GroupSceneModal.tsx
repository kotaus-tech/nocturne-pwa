import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ChevronRight, Loader2, Search, Sparkles, X } from "lucide-react";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { db } from "../../db";
import { createGroupSession } from "../../utils/sessionActions";
import { isCatalogCharacter } from "../../utils/scenarioActions";
import { GROUP_SIZE_MAX, GROUP_SIZE_MIN } from "../../services/characterGenerator";
import { cn } from "../../utils/cn";
import type { Character } from "../../types";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Открывает AI-генератор группы (создание героев с нуля). */
  onOpenGenerator?: () => void;
  /** Персонаж, который уже выбран лидером сцены и не снимается. */
  lockedId?: string;
  onCreated: (sessionId: string) => void;
}

function normalize(value: string): string {
  return value.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").trim();
}

/**
 * Сборка групповой сцены из готовых персонажей библиотеки.
 * Первый выбранный становится лидером сцены (к нему же привязана ветка).
 */
export function GroupSceneModal({
  open,
  onClose,
  onOpenGenerator,
  lockedId,
  onCreated,
}: Props) {
  const characters = useLiveQuery(
    () => db.characters.filter((character) => isCatalogCharacter(character) || character.id === lockedId).toArray(),
    [lockedId]
  );

  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelected(lockedId ? [lockedId] : []);
    setQuery("");
    setError(null);
  }, [open, lockedId]);

  const sorted = useMemo(
    () =>
      [...(characters ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name, "ru", { sensitivity: "base" })
      ),
    [characters]
  );

  const filtered = useMemo(() => {
    const needle = normalize(query);
    if (!needle) return sorted;
    return sorted.filter((item) =>
      normalize(
        [item.name, item.tagline, item.description, item.genre]
          .filter(Boolean)
          .join(" ")
      ).includes(needle)
    );
  }, [sorted, query]);

  const toggle = (character: Character) => {
    if (character.id === lockedId) return;

    setSelected((prev) => {
      if (prev.includes(character.id)) {
        return prev.filter((id) => id !== character.id);
      }
      if (prev.length >= GROUP_SIZE_MAX) return prev;
      return [...prev, character.id];
    });
  };

  const handleCreate = async () => {
    if (creating || selected.length < GROUP_SIZE_MIN || !characters) return;

    const picked = selected
      .map((id) => characters.find((item) => item.id === id))
      .filter((item): item is Character => Boolean(item));

    if (picked.length < GROUP_SIZE_MIN) {
      setError("Выберите хотя бы двух персонажей.");
      return;
    }

    const [leader, ...rest] = picked;

    setCreating(true);
    setError(null);
    try {
      const session = await createGroupSession(leader, rest);
      onCreated(session.id);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось создать сцену."
      );
    } finally {
      setCreating(false);
    }
  };

  const selectedCharacters = selected
    .map((id) => sorted.find((item) => item.id === id))
    .filter((item): item is Character => Boolean(item));

  const enough = selected.length >= GROUP_SIZE_MIN;

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      size="lg"
      title="Групповая сцена"
      footer={
        <div className="flex items-center gap-3">
          <span className={cn("min-w-0 flex-1 text-[13px] leading-snug", enough ? "text-content-secondary" : "text-[#fca5a5]")}>
            {enough
              ? `В сцене будет ${selected.length} героя`
              : `Нужно минимум ${GROUP_SIZE_MIN} героя`}
          </span>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={!enough || creating}
            className="btn btn--primary min-h-12"
          >
            {creating && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            Собрать сцену
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        {onOpenGenerator && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGenerator();
            }}
            className="flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-card)] border border-accent/40 bg-accent/10 py-2 pl-3.5 pr-3 text-left transition-colors hover:bg-accent/15"
          >
            <Sparkles size={20} className="shrink-0 text-accent-soft-text" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-content">Новая группа с нуля</span>
              <span className="block text-xs text-content-secondary">
                Group DNA: модель придумает {GROUP_SIZE_MIN}–{GROUP_SIZE_MAX} героев
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-content-muted" aria-hidden="true" />
          </button>
        )}

        <div className="space-y-1 px-1 pt-1">
          <p className="section-label">Или из готовых</p>
          <p className="text-xs leading-relaxed text-content-muted">
            Герои окажутся в одной истории, будут отвечать по очереди и видеть реплики друг друга.
            Первый выбранный ведёт сцену.
          </p>
        </div>

        {sorted.length > 6 && (
          <div className="relative">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-content-muted"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Найти персонажа"
              aria-label="Поиск персонажа для сцены"
              className="input-field input-field--icon-left input-field--icon-right"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Очистить поиск"
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {selectedCharacters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedCharacters.map((item, index) => (
              <span key={item.id} className="chip chip--active pl-1">
                <Avatar src={item.avatarUrl} name={item.name} size={22} />
                <span className="max-w-[9rem] truncate">{item.name}</span>
                {index === 0 ? (
                  <span className="text-xs font-medium text-content-muted">ведёт</span>
                ) : (
                  item.id !== lockedId && (
                    <button
                      type="button"
                      onClick={() => toggle(item)}
                      aria-label={`Убрать ${item.name}`}
                      className="-mr-1.5 flex h-7 w-7 items-center justify-center rounded-full text-content-muted hover:text-danger"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )
                )}
              </span>
            ))}
            <span className="ml-1 text-xs tabular-nums text-content-muted">
              {selectedCharacters.length}/{GROUP_SIZE_MAX}
            </span>
          </div>
        )}

        {characters === undefined ? (
          <p className="text-sm text-content-muted">Загрузка…</p>
        ) : sorted.length === 0 ? (
          <p className="text-sm leading-relaxed text-content-secondary">
            В библиотеке пока нет персонажей. Создайте их в разделе «Персонажи» или сгенерируйте группу с AI.
          </p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-content-muted">По запросу «{query}» никого не нашлось.</p>
        ) : (
          <ul className="glass-card overflow-hidden">
            {filtered.map((character) => {
              const isSelected = selected.includes(character.id);
              const isLocked = character.id === lockedId;
              const full = !isSelected && selected.length >= GROUP_SIZE_MAX;

              return (
                <li key={character.id} className="glass-row">
                  <button
                    type="button"
                    role="checkbox"
                    onClick={() => toggle(character)}
                    disabled={full || isLocked}
                    aria-checked={isSelected}
                    className={cn(
                      "flex min-h-16 w-full items-center gap-3 py-2 pl-3.5 pr-3.5 text-left transition-colors",
                      isSelected && "bg-accent/[0.08]",
                      (full || isLocked) && !isSelected && "opacity-45"
                    )}
                  >
                    <Avatar src={character.avatarUrl} name={character.name} size={44} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-content">{character.name}</span>
                      <span className="block truncate text-xs text-content-secondary">
                        {character.tagline || character.genre || "Без описания"}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2",
                        isSelected ? "border-accent bg-accent-solid text-white" : "border-white/30"
                      )}
                    >
                      {isSelected && <Check size={14} strokeWidth={3} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

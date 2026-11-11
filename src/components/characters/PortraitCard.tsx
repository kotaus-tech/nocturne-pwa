import { useState, type ReactNode } from "react";
import { Heart, Pin } from "lucide-react";
import { Avatar } from "../common/Avatar";
import type { Character } from "../../types";
import { cn } from "../../utils/cn";

interface PortraitCardProps {
  character: Character;
  onOpen: () => void;
  onToggleFavorite?: () => void;
  /** Закрепить вверху библиотеки. Без обработчика — только значок у закреплённых. */
  onTogglePin?: () => void;
  /** Строка под описанием: «3 ветки», дата и т.п. */
  meta?: ReactNode;
  className?: string;
}

/**
 * Портретная карточка персонажа: изображение во всю карточку, имя и описание
 * поверх затемнения. Карточка — одна кнопка, «в избранное» — отдельная
 * кнопка поверх неё (не вложенная), поэтому обе доступны с клавиатуры.
 */
export function PortraitCard({
  character,
  onOpen,
  onToggleFavorite,
  onTogglePin,
  meta,
  className,
}: PortraitCardProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(character.avatarUrl) && failedSrc !== character.avatarUrl;
  const genre = character.genre?.trim();
  const isFavorite = Boolean(character.isFavorite);

  return (
    <div
      className={cn(
        "group relative isolate overflow-hidden rounded-[18px] border border-white/[0.08] bg-surface-2",
        className
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${character.name}: открыть карточку`}
        className="absolute inset-0 -z-10 block h-full w-full text-left"
      >
        {showImage ? (
          <img
            src={character.avatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailedSrc(character.avatarUrl)}
            className="h-full w-full object-cover object-[center_20%] transition-transform duration-500 group-hover:scale-[1.04] motion-reduce:transition-none"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center pb-10">
            <Avatar name={character.name} size={72} />
          </span>
        )}
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(180deg,rgba(9,11,16,0.35)_0%,rgba(9,11,16,0)_25%,rgba(9,11,16,0)_45%,rgba(9,11,16,0.94)_100%)]"
        />
      </button>

      <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate pl-1 text-[11px] font-semibold text-zinc-200">
          {genre}
        </span>
        {onTogglePin ? (
          <button
            type="button"
            onClick={onTogglePin}
            aria-pressed={Boolean(character.isPinned)}
            aria-label={character.isPinned ? `Открепить ${character.name}` : `Закрепить ${character.name} вверху`}
            className={cn(
              "pointer-events-auto flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm transition-colors",
              character.isPinned ? "text-accent-soft-text" : "text-zinc-100 hover:text-accent-soft-text"
            )}
          >
            <Pin size={15} className={character.isPinned ? "rotate-45" : ""} fill={character.isPinned ? "currentColor" : "none"} aria-hidden="true" />
          </button>
        ) : (
          character.isPinned && (
            <Pin size={14} aria-label="Закреплён" className="shrink-0 rotate-45 text-zinc-200" />
          )
        )}
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? `Убрать ${character.name} из избранного` : `Добавить ${character.name} в избранное`}
            className={cn(
              "pointer-events-auto flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm transition-colors",
              isFavorite ? "text-[var(--relationship-affection)]" : "text-zinc-100 hover:text-[var(--relationship-affection)]"
            )}
          >
            <Heart size={16} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5">
        <p className="truncate text-base font-bold text-content">{character.name}</p>
        {character.tagline && (
          <p className="line-clamp-2 text-xs leading-snug text-zinc-300">{character.tagline}</p>
        )}
        {meta && <p className="mt-0.5 text-[11px] text-content-secondary">{meta}</p>}
      </div>
    </div>
  );
}

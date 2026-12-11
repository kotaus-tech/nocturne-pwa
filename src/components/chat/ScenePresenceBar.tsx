import { Avatar } from "../common/Avatar";
import { Modal } from "../common/Modal";
import { Switch } from "../common/Switch";
import { cn } from "../../utils/cn";
import { getCharacterDisplayName } from "../../utils/characterName";
import type { Character } from "../../types";

/** Открывает подробности присутствия, причины ухода и дистанционные контакты. */
export function SceneAvatarStack({
  present,
  hasRemoteContact,
  onClick,
  label,
}: {
  present: Character[];
  /** Кто-то за кадром прислал сообщение: голубая точка на стопке. */
  hasRemoteContact: boolean;
  onClick: () => void;
  label: string;
}) {
  const shown = present.slice(0, 3);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="relative flex h-11 shrink-0 items-center rounded-full pr-0.5"
    >
      {shown.map((character, index) => (
        <span
          key={character.id}
          className={cn("rounded-full ring-2 ring-panel", index > 0 && "-ml-3")}
        >
          <Avatar src={character.avatarUrl} name={getCharacterDisplayName(character)} size={34} />
        </span>
      ))}
      {present.length > shown.length && (
        <span className="-ml-3 flex h-[34px] w-[34px] items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-content-secondary ring-2 ring-panel">
          +{present.length - shown.length}
        </span>
      )}
      {hasRemoteContact && (
        <span
          aria-hidden="true"
          className="absolute right-0 top-1 h-3 w-3 rounded-full border-2 border-panel bg-sky-300 shadow-[0_0_7px_rgba(125,211,252,0.9)]"
        />
      )}
    </button>
  );
}

interface ScenePresenceSheetProps {
  open: boolean;
  onClose: () => void;
  /** Весь состав сцены. */
  cast: Character[];
  /** Кто сейчас физически в сцене. */
  present: Character[];
  /** Отсутствующие персонажи с непрочитанным дистанционным контактом. */
  remoteIds?: string[];
  /** Причины ухода за кадр по id персонажа. */
  absentReasons?: Record<string, string>;
  /** Идёт генерация — переключатели блокируются. */
  disabled?: boolean;
  onToggle: (character: Character, isPresent: boolean) => void;
}

export function ScenePresenceBar({
  cast,
  present,
  disabled,
  onToggle,
}: Pick<ScenePresenceSheetProps, "cast" | "present" | "disabled" | "onToggle">) {
  const presentIds = new Set(present.map((character) => character.id));
  return (
    <div role="group" aria-label="Присутствие в сцене"
      className="mx-auto flex max-w-5xl gap-1.5 overflow-x-auto px-2 pb-2 sm:px-4">
      {cast.map((character) => {
        const isPresent = presentIds.has(character.id);
        const name = getCharacterDisplayName(character);
        return (
          <button
            key={character.id}
            type="button"
            aria-pressed={isPresent}
            aria-label={`${name} в сцене`}
            disabled={disabled || (isPresent && present.length <= 1)}
            onClick={() => onToggle(character, !isPresent)}
            className={cn(
              "flex min-h-9 max-w-44 shrink-0 items-center gap-1.5 rounded-xl border px-2 text-xs transition-colors disabled:cursor-default",
              isPresent
                ? "border-accent/30 bg-accent-soft/50 hover:bg-accent-soft"
                : "border-white/[0.08] bg-surface-2 hover:bg-surface-3"
            )}
          >
            <Avatar src={character.avatarUrl} name={name} size={20} className={cn("shrink-0", !isPresent && "opacity-55")} />
            <span className="truncate font-medium text-content">{name}</span>
            <span aria-hidden="true" className={cn("shrink-0", isPresent ? "text-delta-up" : "text-content-muted")}>
              {isPresent ? "В сцене" : "Отошёл"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Лист «Кто в сцене»: переключатель на каждого персонажа. Тот, кого нет в
 * комнате, не может отвечать и не попадает в пул говорящих.
 */
export function ScenePresenceSheet({
  open,
  onClose,
  cast,
  present,
  remoteIds = [],
  absentReasons = {},
  disabled,
  onToggle,
}: ScenePresenceSheetProps) {
  const presentIds = new Set(present.map((item) => item.id));
  const remoteIdSet = new Set(remoteIds);

  return (
    <Modal open={open} onClose={onClose} variant="sheet" size="sm" title="Кто в сцене">
      <div className="glass-card overflow-hidden">
        {cast.map((character) => {
          const name = getCharacterDisplayName(character);
          const isPresent = presentIds.has(character.id);
          const hasRemoteContact = remoteIdSet.has(character.id);
          const reason = absentReasons[character.id];
          const status = hasRemoteContact
            ? "За кадром · новое сообщение"
            : isPresent
              ? "В кадре"
              : reason
                ? `За кадром: ${reason}`
                : "За кадром";

          return (
            <div key={character.id} className="glass-row flex items-center gap-3 px-3.5 py-2.5">
              <span className={cn("shrink-0", !isPresent && "opacity-50")}>
                <Avatar src={character.avatarUrl} name={name} size={36} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-content">{name}</p>
                <p
                  className={cn(
                    "truncate text-xs",
                    hasRemoteContact
                      ? "text-sky-200"
                      : isPresent
                        ? "text-delta-up"
                        : "text-content-secondary"
                  )}
                >
                  {status}
                </p>
              </div>
              <Switch
                checked={isPresent}
                onChange={(next) => onToggle(character, next)}
                label={`${name} в кадре`}
                // Последнего в сцене не убрать: сцена не может остаться пустой.
                disabled={disabled || (isPresent && present.length <= 1)}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-content-muted">
        Убирая героя за кадр, можно указать причину: она попадёт в сцену. Порядок
        и жизнь за кадром — в панели режиссёра.
      </p>
    </Modal>
  );
}

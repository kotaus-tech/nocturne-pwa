import { Heart } from "lucide-react";
import type { RelationshipStats } from "../../types";

export function MiniStat({
  value,
  colorVar,
}: {
  value: number;
  colorVar: string;
}) {
  const visualValue = Number.isFinite(value)
    ? Math.min(100, Math.max(0, value))
    : 0;

  return (
    <div
      aria-hidden="true"
      className="h-1 w-6 overflow-hidden rounded-full bg-white/[0.08] sm:w-7"
    >
      <div
        className="h-full rounded-full transition-all duration-300 ease-out"
        style={{
          width: `${visualValue}%`,
          backgroundColor: colorVar,
        }}
      />
    </div>
  );
}

/**
 * Сердечко в шапке чата: сразу открывает аналитику отношений. На телефоне —
 * только иконка, на широком экране рядом ещё и текущий статус связи.
 */
export function StatsBadge({
  stats,
  onClick,
  mysteryHidden = false,
}: {
  stats: RelationshipStats;
  onClick: () => void;
  /** Режим тайны: название статуса не показывается. */
  mysteryHidden?: boolean;
}) {
  const status = mysteryHidden ? "" : stats.statusTitle || "Знакомство";
  const label = mysteryHidden ? "Отношения" : `Отношения: ${status}`;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}. Открыть аналитику`}
      title={label}
      className="group flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-2.5 text-[var(--relationship-affection)] transition-colors hover:bg-[rgba(244,114,182,0.12)]"
    >
      <Heart
        size={21}
        strokeWidth={2}
        className="shrink-0 transition-transform group-hover:scale-110"
        aria-hidden="true"
      />
      {!mysteryHidden && (
        <span className="hidden max-w-[150px] truncate text-xs font-semibold text-content-secondary group-hover:text-content lg:inline">
          {status}
        </span>
      )}
    </button>
  );
}

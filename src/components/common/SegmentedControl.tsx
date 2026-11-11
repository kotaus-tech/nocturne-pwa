import type { ReactNode } from "react";
import { cn } from "../../utils/cn";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  /** Подпись группы для скринридера. */
  label: string;
  /** `tabs` — переключение разделов (role="tablist"), иначе выбор значения. */
  mode?: "choice" | "tabs";
  /** Растянуть сегменты на всю ширину поровну. */
  stretch?: boolean;
  className?: string;
}

/**
 * Сегменты: «Ая / Бран», «Сцена / Группа / Память / Ещё».
 * Выбранный сегмент залит насыщенным акцентом, остальные прозрачные.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  mode = "choice",
  stretch = false,
  className,
}: SegmentedControlProps<T>) {
  const isTabs = mode === "tabs";

  return (
    <div
      role={isTabs ? "tablist" : "group"}
      aria-label={label}
      className={cn(
        "gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]",
        stretch ? "grid" : "inline-flex",
        className
      )}
      style={
        stretch
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role={isTabs ? "tab" : undefined}
            aria-selected={isTabs ? selected : undefined}
            aria-pressed={isTabs ? undefined : selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "min-h-10 rounded-[11px] px-3.5 text-[13px] font-semibold",
              "transition-colors duration-150 motion-reduce:transition-none",
              selected
                ? "bg-accent-solid text-on-accent"
                : "text-content-secondary hover:text-content"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

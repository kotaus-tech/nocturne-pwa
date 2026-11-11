import { cn } from "../../utils/cn";

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Подпись для скринридера, если рядом нет видимой (`labelledBy`). */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  /** `warning` — для режимов с последствиями (саспенс, режим тайны). */
  tone?: "accent" | "warning";
  className?: string;
}

/**
 * Тумблер дизайн-системы: 48×30, область нажатия не меньше 44 px.
 * Один на всё приложение, чтобы переключатели не расходились по виду.
 */
export function Switch({
  checked,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled = false,
  tone = "accent",
  className,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-11 w-12 shrink-0 items-center justify-center",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative block h-[30px] w-12 rounded-full",
          "transition-colors duration-150 motion-reduce:transition-none",
          checked
            ? tone === "warning"
              ? "bg-warning"
              : "bg-accent-solid"
            : "bg-white/[0.16]"
        )}
      >
        <span
          className={cn(
            "absolute top-[3px] left-[3px] h-6 w-6 rounded-full bg-white shadow-sm",
            "transition-transform duration-150 motion-reduce:transition-none",
            checked && "translate-x-[18px]"
          )}
        />
      </span>
    </button>
  );
}

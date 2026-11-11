import { useId, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Switch } from "../common/Switch";
import { cn } from "../../utils/cn";

/** Группа строк настроек: подпись раздела и стеклянная карточка. */
export function SettingsGroup({
  title,
  tone = "default",
  children,
}: {
  title: string;
  tone?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className={cn("section-label ml-1", tone === "danger" && "text-[#fca5a5]")}>{title}</h2>
      <div
        className={cn(
          "overflow-hidden rounded-[var(--radius-card)] border",
          tone === "danger"
            ? "border-danger/30 bg-danger/[0.05]"
            : "border-glass-border bg-white/[0.04]"
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** Строка-ссылка на подэкран: подпись, пояснение, значение справа и стрелка. */
export function SettingsLinkRow({
  label,
  hint,
  value,
  onClick,
  tone = "default",
}: {
  label: string;
  hint?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  tone?: "default" | "danger" | "warning";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[54px] w-full items-center gap-3 border-b border-white/[0.05] py-1.5 pl-3.5 pr-2.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.03]"
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-[15px]",
            tone === "danger" ? "font-semibold text-danger" : "text-content"
          )}
        >
          {label}
        </span>
        {hint && <span className="block text-xs leading-snug text-content-secondary">{hint}</span>}
      </span>
      {value && (
        <span
          className={cn(
            "max-w-[48%] truncate text-sm",
            tone === "warning" ? "text-warning" : "text-content-secondary"
          )}
        >
          {value}
        </span>
      )}
      {tone !== "danger" && (
        <ChevronRight size={18} className="shrink-0 text-content-muted" aria-hidden="true" />
      )}
    </button>
  );
}

/** Строка с переключателем: подпись и пояснение слева, тумблер справа. */
export function SettingsSwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-[58px] items-center gap-3 border-b border-white/[0.05] py-1.5 pl-3.5 pr-1.5 last:border-b-0">
      <span className="min-w-0 flex-1">
        <span id={`${id}-label`} className="block text-[15px] text-content">
          {label}
        </span>
        {hint && (
          <span id={`${id}-hint`} className="block text-xs leading-snug text-content-secondary">
            {hint}
          </span>
        )}
      </span>
      <Switch
        checked={checked}
        onChange={onChange}
        labelledBy={`${id}-label`}
        describedBy={hint ? `${id}-hint` : undefined}
        disabled={disabled}
      />
    </div>
  );
}

/** Шапка подэкрана настроек: «назад», заголовок и необязательное действие справа. */
export function SettingsSubHeader({
  title,
  onBack,
  action,
}: {
  title: string;
  onBack: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-14 items-center gap-1 lg:mb-2">
      <button
        type="button"
        onClick={onBack}
        aria-label="Назад к настройкам"
        className="btn btn--ghost btn--round -ml-2.5"
      >
        <ChevronLeft size={24} aria-hidden="true" />
      </button>
      <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-content">{title}</h1>
      {action}
    </div>
  );
}

/** Ползунок с подписью, значением и краями шкалы. */
export function RangeField({
  label,
  value,
  min,
  max,
  step,
  display,
  minLabel,
  maxLabel,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  minLabel: string;
  maxLabel: string;
  hint?: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const pct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <div className="border-b border-white/[0.05] px-3.5 pb-3 pt-3.5 last:border-b-0">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-[15px] font-semibold text-content">
          {label}
        </label>
        <span className="min-w-11 rounded-[10px] bg-accent/[0.16] px-2.5 py-0.5 text-center text-[13px] font-bold tabular-nums text-accent-soft-text">
          {display}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="range mt-1"
        style={{ "--p": `${pct}%` } as CSSProperties}
      />
      <div className="flex justify-between text-[11px] tabular-nums text-content-muted">
        <span>{minLabel}</span>
        <span>{maxLabel}</span>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs leading-snug text-content-secondary">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Число с запятой: 0,90. */
export function formatDecimal(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

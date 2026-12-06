import { LockKeyhole } from "lucide-react";
import { Switch } from "../common/Switch";

interface Props {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  blindPreview?: boolean;
}

/**
 * Единый выбор режима перед DNA-генерацией/импортом.
 * Сам флаг живёт у конкретного модального генератора, а визуальный контракт
 * и понятное пользователю описание не расходятся между экранами.
 */
export function MysteryModeToggle({ enabled, onChange, blindPreview }: Props) {
  return (
    <div className="rounded-2xl border border-accent/25 bg-accent/5 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <LockKeyhole size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-content">Режим тайны</p>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-content-secondary">
              {enabled && blindPreview
                ? "Включён: в предпросмотре будут только состав, безопасное описание и счётчики."
                : enabled
                ? "Включён: после генерации результат сохранится, и чат откроется сразу без предпросмотра."
                : "Выключен: сначала покажем предпросмотр, а сохранение произойдёт только после подтверждения."}
            </p>
          </div>
        </div>
        <Switch checked={enabled} onChange={onChange} label="Режим тайны" />

      </div>
    </div>
  );
}

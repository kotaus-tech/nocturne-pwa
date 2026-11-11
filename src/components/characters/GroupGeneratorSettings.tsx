import { useId, useState } from "react";
import { ChevronDown, Dices } from "lucide-react";
import {
  GROUP_AGE_BANDS,
  GROUP_CATALOG,
  GROUP_GENDER_OPTIONS,
  GROUP_PRESETS,
  GROUP_RELATION_OPTIONS,
  GROUP_UNIQUENESS_OPTIONS,
} from "../../services/groupGenerator/catalog";
import type { GroupPreferences } from "../../services/groupGenerator/types";
import { cn } from "../../utils/cn";
import { Switch } from "../common/Switch";
import { ErrorBanner } from "./GroupGeneratorFeedback";
import { MysteryModeToggle } from "./MysteryModeToggle";

interface Props {
  prefs: GroupPreferences;
  setPreference: <K extends keyof GroupPreferences>(key: K, value: GroupPreferences[K]) => void;
  onToggleOption: (categoryId: string, optionId: string, max: number) => void;
  onRandomizeCategory: (categoryId: string, options: { id: string }[]) => void;
  onClearCategory: (categoryId: string) => void;
  onApplyPreset: (presetId: string) => void;
  mysteryMode: boolean;
  onMysteryModeChange: (enabled: boolean) => void;
  error: string | null;
}

/**
 * Настройки Group DNA. Кнопки «Сюрприз» и «Собрать ансамбль» живут в липкой
 * панели окна (GroupGeneratorModal), здесь только сами параметры.
 */
export function GroupGeneratorSettings({
  prefs,
  setPreference,
  onToggleOption,
  onRandomizeCategory,
  onClearCategory: clearCategory,
  onApplyPreset,
  mysteryMode,
  onMysteryModeChange,
  error,
}: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const ideaId = useId();
  const adultId = useId();

  const visible = (category: (typeof GROUP_CATALOG)[number]) =>
    category.options.filter((option) => !option.hint.startsWith("legacy:"));

  const renderCategory = (category: (typeof GROUP_CATALOG)[number]) => (
    <CategoryBlock
      key={category.id}
      category={category}
      selected={prefs.selections[category.id] ?? []}
      onToggle={(optionId) => onToggleOption(category.id, optionId, category.max)}
      onDice={() => onRandomizeCategory(category.id, category.adultOnly ? category.options : visible(category))}
      onClear={() => clearCategory(category.id)}
    />
  );

  return (
    <div className="space-y-5">
      <p className="mx-1 text-[13px] leading-relaxed text-content-secondary">
        Ансамбль самостоятельных героев: общее место, позиция игрока, скрытые знания и общий опенинг.
        Герои могут говорить друг с другом, а вы входите в сцену естественно, не становясь её центром.
      </p>

      <fieldset className="min-w-0">
        <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">Сколько героев</legend>
        <div className="flex flex-wrap gap-2">
          {[2, 3, 4].map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={prefs.size === size}
              onClick={() => setPreference("size", size)}
              className="chip chip--lg min-w-14 justify-center"
            >
              {size}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">Состав</legend>
        <div className="flex flex-wrap gap-2">
          {GROUP_GENDER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              title={option.hint}
              aria-pressed={prefs.gender === option.value}
              onClick={() => setPreference("gender", option.value)}
              className="chip min-h-[38px]"
            >
              {option.label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">Возраст</legend>
        <div className="flex flex-wrap gap-2">
          {GROUP_AGE_BANDS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={prefs.ageBandId === option.id}
              onClick={() => setPreference("ageBandId", option.id)}
              className="chip min-h-[38px]"
            >
              {option.name}
            </button>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor={ideaId} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
          Задумка <span className="font-medium text-content-muted">необязательно</span>
        </label>
        <textarea
          id={ideaId}
          value={prefs.customIdea}
          onChange={(event) => setPreference("customIdea", event.target.value)}
          rows={4}
          placeholder="Например: ночная смена в маленьком отеле; один гость хочет уехать, администратор скрывает проблему, курьер случайно знает больше всех…"
          className="input-field resize-y leading-relaxed"
        />
      </div>

      <section className="space-y-2">
        <h3 className="section-label ml-1">Ансамбль</h3>
        <div className="glass-card overflow-hidden">
          {GROUP_CATALOG.filter((category) => !category.advanced && !category.legacy && !category.adultOnly).map(renderCategory)}
        </div>
        <p className="ml-1 text-xs text-content-muted">Пустая категория значит «пусть решит модель».</p>
      </section>

      <div className="glass-card">
        <button
          type="button"
          onClick={() => setShowAdvanced((value) => !value)}
          aria-expanded={showAdvanced}
          className="flex min-h-14 w-full items-center justify-between gap-3 px-3.5 py-2 text-left"
        >
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-content">Тонкая настройка</span>
            <span className="block truncate text-xs text-content-secondary">
              Пресет, сила связей, необычность, ещё категории, 18+
            </span>
          </span>
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={cn("shrink-0 text-content-muted transition-transform", showAdvanced && "rotate-180")}
          />
        </button>

        {showAdvanced && (
          <div className="space-y-4 border-t border-white/[0.07] px-3.5 py-4">
            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold text-zinc-300">Быстрый пресет</legend>
              <div className="flex flex-wrap gap-2">
                {GROUP_PRESETS.filter((preset) => !("legacy" in preset)).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.hint}
                    aria-pressed={prefs.presetId === preset.id}
                    onClick={() => onApplyPreset(preset.id)}
                    className="chip min-h-[38px]"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold text-zinc-300">Сила связей</legend>
              <div className="flex flex-wrap gap-2">
                {GROUP_RELATION_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    title={option.hint}
                    aria-pressed={prefs.relationIntensity === option.value}
                    onClick={() => setPreference("relationIntensity", option.value)}
                    className="chip min-h-[38px]"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold text-zinc-300">Необычность сочетаний</legend>
              <div className="flex flex-wrap gap-2">
                {GROUP_UNIQUENESS_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    title={option.hint}
                    aria-pressed={prefs.uniqueness === option.value}
                    onClick={() => setPreference("uniqueness", option.value)}
                    className="chip min-h-[38px]"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="-mx-3.5 border-y border-white/[0.06]">
              {GROUP_CATALOG.filter((category) => category.advanced && !category.legacy && !category.adultOnly).map(renderCategory)}
            </div>

            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span id={adultId} className="block text-[15px] text-content">
                  Взрослый подтекст 18+
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-content-secondary">
                  Модель учитывает взрослые темы только при естественной взаимности. Сексуальный режим всей сцены не включается.
                </span>
              </span>
              <Switch
                checked={prefs.adultEnabled}
                onChange={(next) => setPreference("adultEnabled", next)}
                labelledBy={adultId}
              />
            </div>

            {prefs.adultEnabled && (
              <div className="-mx-3.5 border-y border-white/[0.06]">
                {GROUP_CATALOG.filter((category) => category.adultOnly).map(renderCategory)}
              </div>
            )}
          </div>
        )}
      </div>

      <MysteryModeToggle enabled={mysteryMode} onChange={onMysteryModeChange} />

      {error && <ErrorBanner message={error} />}
    </div>
  );
}

/** Категория строкой-аккордеоном: что выбрано и «N из max», варианты по нажатию. */
function CategoryBlock({
  category,
  selected,
  onToggle,
  onDice,
  onClear,
}: {
  category: (typeof GROUP_CATALOG)[number];
  selected: string[];
  onToggle: (id: string) => void;
  onDice: () => void;
  onClear: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const options = category.options.filter((option) => !option.hint.startsWith("legacy:"));
  const summary = category.options
    .filter((option) => selected.includes(option.id))
    .map((option) => option.name)
    .join(", ");

  return (
    <section aria-label={category.title} className="border-b border-white/[0.05] last:border-b-0">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex min-h-14 w-full items-center gap-2.5 py-1.5 pl-3.5 pr-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] text-content">{category.title}</span>
          <span className={cn("block truncate text-xs", summary ? "text-accent-soft-text" : "text-content-muted")}>
            {summary || "Решит модель"}
          </span>
        </span>
        <span className="text-xs tabular-nums text-content-muted">
          {selected.length} из {category.max}
        </span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={cn("shrink-0 text-content-muted transition-transform", expanded && "rotate-180")}
        />
      </button>

      {expanded && (
        <div id={panelId} className="space-y-2.5 px-3.5 pb-3.5">
          {category.note && <p className="text-xs leading-relaxed text-content-muted">{category.note}</p>}
          <div className="flex flex-wrap gap-2">
            {options.map((option) => {
              const isSelected = selected.includes(option.id);
              const disabled = !isSelected && selected.length >= category.max;
              return (
                <button
                  key={option.id}
                  type="button"
                  title={option.hint}
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => onToggle(option.id)}
                  className="chip min-h-9 disabled:opacity-40"
                >
                  {option.name}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onDice}
              aria-label={`Случайный выбор: ${category.title}`}
              className="btn btn--secondary btn--sm"
            >
              <Dices size={15} aria-hidden="true" />
              Случайно
            </button>
            {selected.length > 0 && (
              <button type="button" onClick={onClear} title="Любое — пусть решит модель" className="btn btn--ghost btn--sm">
                Очистить
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

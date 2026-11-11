// =============================================================
// CHARACTER DNA — UI ГЕНЕРАТОРА V2
//
// Отдельный экран, не трогающий V1. Принцип «глубина без перегрузки»:
// основной набор настроек виден сразу, расширенные категории спрятаны в
// сворачиваемый блок. Пустой выбор в категории = «любое, решит AI»;
// «Случайно» выбирает случайную опцию.
//
// Шаги: настройки → генерация → результат с частичной перегенерацией.
// =============================================================

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ChevronDown,
  Dices,
  Loader2,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { Modal } from "../../common/Modal";
import { Switch } from "../../common/Switch";
import { getApiConfig } from "../../../db";
import { isLocalEndpoint } from "../../../services/apiClient";
import {
  ADULT_PACE_OPTIONS,
  ADULT_POWER_OPTIONS,
  ADULT_STYLE_OPTIONS,
  AGE_BANDS,
  V2_CATALOG,
  V2_PRESETS,
  type V2Category,
  type V2Option,
} from "../../../services/v2/catalog";
import {
  generateV2Blueprint,
  regenerateV2Sections,
} from "../../../services/v2/generator";
import { SECTION_LABELS } from "../../../services/v2/prompt";
import { blueprintToCharacter } from "../../../services/v2/toCharacter";
import type {
  CharacterBlueprintV2,
  V2Preferences,
  V2Section,
  V2Uniqueness,
} from "../../../services/v2/v2types";
import type { Character } from "../../../types";
import { cn } from "../../../utils/cn";
import { MysteryModeToggle } from "../MysteryModeToggle";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Готовый персонаж (со всеми полями карточки) отдаётся наружу. */
  onApply: (character: Character, mysteryMode?: boolean) => void | Promise<void>;
}

type Step = "settings" | "working" | "result";
type GenderChoice = "female" | "male" | "any";

const UNIQNESS_LABELS: Record<V2Uniqueness, string> = {
  0: "Классический типаж",
  1: "Реалистичный",
  2: "Необычное сочетание",
  3: "Максимально нестандартный",
};

const SECTION_ORDER: V2Section[] = [
  "appearance",
  "occupation",
  "psychology",
  "lifestyle",
  "relationship",
  "speech",
  "scenario",
  "firstMessage",
];

const emptyPrefs = () => ({
  gender: "any" as GenderChoice,
  ageBandId: "",
  selections: {} as Record<string, string[]>,
  customIdea: "",
  uniqueness: 1 as V2Uniqueness,
  adultEnabled: false,
  presetId: "preset_none",
});

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function GeneratorV2Modal({ open, onClose, onApply }: Props) {
  const [step, setStep] = useState<Step>("settings");
  const [workingLabel, setWorkingLabel] = useState("Собираем ДНК персонажа…");

  const [gender, setGender] = useState<GenderChoice>("any");
  const [ageBandId, setAgeBandId] = useState("");
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [customIdea, setCustomIdea] = useState("");
  const [uniqueness, setUniqueness] = useState<V2Uniqueness>(1);
  const [adultEnabled, setAdultEnabled] = useState(false);
  const [presetId, setPresetId] = useState("preset_none");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [blueprint, setBlueprint] = useState<CharacterBlueprintV2 | null>(null);
  const [corrected, setCorrected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mysteryMode, setMysteryMode] = useState(false);
  const generatingRef = useRef(false);

  const ideaId = useId();

  useEffect(() => {
    if (!open) return;
    setStep("settings");
    setBlueprint(null);
    setCorrected(false);
    setError(null);
    setSaving(false);
    setMysteryMode(false);
  }, [open]);

  // ------------------------------------------------------------
  // выбор опций
  // ------------------------------------------------------------

  const toggleOption = (category: V2Category, optionId: string) => {
    setSelections((previous) => {
      const current = previous[category.id] ?? [];
      if (current.includes(optionId)) {
        return { ...previous, [category.id]: current.filter((id) => id !== optionId) };
      }
      if (category.max === 1) return { ...previous, [category.id]: [optionId] };
      if (current.length >= category.max) return previous;
      return { ...previous, [category.id]: [...current, optionId] };
    });
  };

  const clearCategory = (categoryId: string) => {
    setSelections((previous) => ({ ...previous, [categoryId]: [] }));
  };

  const randomizeCategory = (category: V2Category) => {
    const option = pickRandom(category.options);
    setSelections((previous) => ({ ...previous, [category.id]: [option.id] }));
  };

  const toggleAdultOption = (key: string, optionId: string, multi: boolean) => {
    setSelections((previous) => {
      const current = previous[key] ?? [];
      if (current.includes(optionId)) {
        return { ...previous, [key]: current.filter((id) => id !== optionId) };
      }
      if (!multi) return { ...previous, [key]: [optionId] };
      return { ...previous, [key]: [...current, optionId] };
    });
  };

  /** «Сюрприз»: почти всё случайно, но авторская задумка и 18+ — за пользователем. */
  const handleSurprise = () => {
    setGender(pickRandom<GenderChoice>(["female", "male", "female", "male"]));
    setAgeBandId(pickRandom(AGE_BANDS).id);
    setUniqueness(pickRandom<V2Uniqueness>([1, 2, 2]));

    const next: Record<string, string[]> = {};
    for (const category of V2_CATALOG) {
      if (category.id === "dramaLevel" && Math.random() < 0.5) continue;
      next[category.id] = [pickRandom(category.options).id];
    }
    setSelections(next);
  };

  const handleReset = () => {
    const fresh = emptyPrefs();
    setGender(fresh.gender);
    setAgeBandId(fresh.ageBandId);
    setSelections({});
    setCustomIdea("");
    setUniqueness(fresh.uniqueness);
    setAdultEnabled(false);
    setPresetId(fresh.presetId);
    setError(null);
  };

  // ------------------------------------------------------------
  // генерация
  // ------------------------------------------------------------

  const buildPrefs = (): V2Preferences => ({
    gender,
    ageBandId,
    selections,
    customIdea,
    uniqueness,
    adultEnabled,
    presetId,
  });

  const preferenceNames = (): string[] => {
    const names: string[] = [];
    for (const category of V2_CATALOG) {
      const selected = selections[category.id] ?? [];
      for (const option of category.options) {
        if (selected.includes(option.id)) names.push(option.name);
      }
    }
    return names;
  };

  const handleGenerate = async () => {
    if (generatingRef.current) return;
    generatingRef.current = true;
    setError(null);
    setStep("working");
    setWorkingLabel("Собираем ДНК персонажа… Это может занять до минуты.");

    try {
      const apiConfig = await getApiConfig();
      if (!apiConfig || (!apiConfig.apiKey && !isLocalEndpoint(apiConfig.baseUrl))) {
        throw new Error("Не указан API-ключ в Настройках приложения!");
      }

      const result = await generateV2Blueprint(apiConfig, buildPrefs());
      if (mysteryMode) {
        // Не устанавливаем result-step: при включённой тайне генератор сразу
        // передаёт готового персонажа в атомарное создание сессии.
        const character = blueprintToCharacter(result.blueprint, {
          preferenceNames: preferenceNames(),
        });
        await onApply(character, true);
        onClose();
        return;
      }
      setBlueprint(result.blueprint);
      setCorrected(result.corrected);
      setStep("result");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось сгенерировать персонажа."
      );
      setStep("settings");
    } finally {
      generatingRef.current = false;
    }
  };

  const handleRegenerateSection = async (section: V2Section) => {
    if (!blueprint) return;
    setError(null);
    setStep("working");
    setWorkingLabel(`Перегенерируем: ${SECTION_LABELS[section]}…`);

    try {
      const apiConfig = await getApiConfig();
      const result = await regenerateV2Sections(apiConfig, buildPrefs(), blueprint, [section]);
      setBlueprint(result.blueprint);
      setCorrected(result.corrected);
      setStep("result");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось перегенерировать секцию."
      );
      setStep("result");
    }
  };

  const handleSave = async () => {
    if (!blueprint || saving) return;
    setSaving(true);
    setError(null);

    try {
      const character = blueprintToCharacter(blueprint, {
        preferenceNames: preferenceNames(),
      });
      await onApply(character, false);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить персонажа.");
      setStep("result");
    } finally {
      setSaving(false);
    }
  };

  // ------------------------------------------------------------
  // рендер
  // ------------------------------------------------------------

  const simpleCategories = V2_CATALOG.filter((category) => !category.advanced);
  const advancedCategories = V2_CATALOG.filter((category) => category.advanced);
  const selectionCount = Object.values(selections).reduce((sum, ids) => sum + ids.length, 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="fullscreen"
      size="lg"
      title="Character DNA"
      footer={
        step === "settings" ? (
          <div className="flex gap-2.5">
            <button type="button" onClick={handleSurprise} className="btn btn--secondary min-h-12">
              <Dices size={17} aria-hidden="true" />
              Сюрприз
            </button>
            <button type="button" onClick={() => void handleGenerate()} className="btn btn--primary min-h-12 flex-1">
              Сгенерировать
            </button>
          </div>
        ) : step === "result" && blueprint ? (
          <div className="flex gap-2.5">
            <button type="button" onClick={() => void handleGenerate()} className="btn btn--secondary min-h-12">
              Другой
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="btn btn--primary min-h-12 flex-1"
            >
              {saving && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
              Сохранить персонажа
            </button>
          </div>
        ) : undefined
      }
    >
      {step === "working" && (
        <div className="flex flex-col items-center gap-4 py-16 text-center">
          <Loader2 size={34} className="animate-spin text-accent" aria-hidden="true" />
          <p className="text-base font-semibold text-zinc-100">{workingLabel}</p>
          <p className="max-w-md text-sm leading-relaxed text-content-secondary">
            Модель строит психологический профиль: характер, слои личности, быт,
            речь, отношения и сценарий. Обычно это занимает 20–60 секунд.
          </p>
        </div>
      )}

      {step === "settings" && (
        <div className="space-y-5">
          <p className="mx-1 text-[13px] leading-relaxed text-content-secondary">
            Генератор современных взрослых персонажей: модель собирает цельного человека —
            с характером, бытом, речью, границами и собственной жизнью.
          </p>

          {/* Пол */}
          <fieldset className="min-w-0">
            <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">Пол</legend>
            <div className="grid grid-cols-3 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]">
              {(
                [
                  { value: "any", label: "Любой" },
                  { value: "female", label: "Женщина" },
                  { value: "male", label: "Мужчина" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={gender === option.value}
                  onClick={() => setGender(option.value)}
                  className={cn(
                    "min-h-10 rounded-[11px] text-[13px] font-semibold transition-colors",
                    gender === option.value ? "bg-accent-solid text-on-accent" : "text-content-secondary hover:text-content"
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Возраст */}
          <fieldset className="min-w-0">
            <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">
              Возраст <span className="font-medium text-content-muted">только 18+</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              <ChipButton
                selected={ageBandId === ""}
                onClick={() => setAgeBandId("")}
                label="Любой"
              />
              {AGE_BANDS.map((band) => (
                <ChipButton
                  key={band.id}
                  selected={ageBandId === band.id}
                  onClick={() => setAgeBandId(band.id)}
                  label={band.name}
                />
              ))}
            </div>
          </fieldset>

          {/* Авторская задумка */}
          <div>
            <label htmlFor={ideaId} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
              Задумка
              <span className="ml-1 font-medium text-content-muted">необязательно, но в приоритете</span>
            </label>
            <textarea
              id={ideaId}
              rows={3}
              className="input-field resize-y leading-relaxed"
              placeholder="Например: девушка, с которой мы постоянно пересекаемся в одной кофейне…"
              value={customIdea}
              onChange={(event) => setCustomIdea(event.target.value)}
            />
          </div>

          {/* Основные категории */}
          <section aria-label="Основные настройки" className="space-y-2">
            <h3 className="section-label ml-1">Основное</h3>
            <div className="glass-card overflow-hidden">
              {simpleCategories.map((category) => (
                <CategoryBlock
                  key={category.id}
                  category={category}
                  selected={selections[category.id] ?? []}
                  onToggle={(optionId) => toggleOption(category, optionId)}
                  onClear={() => clearCategory(category.id)}
                  onDice={() => randomizeCategory(category)}
                />
              ))}
            </div>
            <p className="ml-1 text-xs text-content-muted">Пустая категория значит «пусть решит модель».</p>
          </section>

          {/* Расширенные настройки */}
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
                  Пресет, необычность, недостатки, быт, романтика, 18+
                </span>
              </span>
              <ChevronDown
                size={17}
                className={cn("text-content-muted transition-transform", showAdvanced && "rotate-180")}
                aria-hidden="true"
              />
            </button>

            {showAdvanced && (
              <div className="space-y-4 border-t border-white/[0.07] px-3.5 py-4">
                {/* Пресет */}
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-zinc-300">
                    Поведенческий пресет
                    <span className="ml-1 font-medium text-content-muted">затравка, не шаблон</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {V2_PRESETS.map((preset) => (
                      <ChipButton
                        key={preset.id}
                        selected={presetId === preset.id}
                        onClick={() => setPresetId(preset.id)}
                        label={preset.name}
                      />
                    ))}
                  </div>
                </div>

                {/* Уровень необычности */}
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-zinc-300">Необычность сочетаний</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {([0, 1, 2, 3] as V2Uniqueness[]).map((level) => (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={uniqueness === level}
                        onClick={() => setUniqueness(level)}
                        className={cn(
                          "min-h-12 rounded-xl border px-2 py-2 text-xs font-semibold leading-snug transition-colors",
                          uniqueness === level
                            ? "border-accent-soft-border bg-accent/[0.18] text-accent-soft-text"
                            : "border-white/[0.14] bg-glass text-content"
                        )}
                      >
                        <span className="block text-sm font-bold">{level}</span>
                        {UNIQNESS_LABELS[level]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="-mx-3.5 border-y border-white/[0.06]">
                  {advancedCategories.map((category) => (
                    <CategoryBlock
                      key={category.id}
                      category={category}
                      selected={selections[category.id] ?? []}
                      onToggle={(optionId) => toggleOption(category, optionId)}
                      onClear={() => clearCategory(category.id)}
                      onDice={() => randomizeCategory(category)}
                    />
                  ))}
                </div>

                {/* Взрослый профиль */}
                <div>
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span id={`${ideaId}-adult`} className="block text-[15px] text-content">
                        Профиль 18+
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-content-secondary">
                        Поведение в близости, если отношения до неё естественно дошли. В обычных
                        диалогах персонаж не переводит всё в сексуальный контекст и всегда однозначно взрослый.
                      </span>
                    </span>
                    <Switch
                      checked={adultEnabled}
                      onChange={setAdultEnabled}
                      labelledBy={`${ideaId}-adult`}
                    />
                  </div>

                  {adultEnabled && (
                    <div className="mt-4 space-y-3">
                      <AdultOptionRow
                        label="Стиль близости"
                        options={ADULT_STYLE_OPTIONS}
                        selected={selections["adultStyle"] ?? []}
                        onToggle={(optionId) =>
                          toggleAdultOption("adultStyle", optionId, true)
                        }
                      />
                      <AdultOptionRow
                        label="Темп"
                        options={ADULT_PACE_OPTIONS}
                        selected={selections["adultPace"] ?? []}
                        onToggle={(optionId) =>
                          toggleAdultOption("adultPace", optionId, false)
                        }
                      />
                      <AdultOptionRow
                        label="Динамика власти"
                        options={ADULT_POWER_OPTIONS}
                        selected={selections["adultPower"] ?? []}
                        onToggle={(optionId) =>
                          toggleAdultOption("adultPower", optionId, false)
                        }
                      />
                      <p className="text-xs text-content-muted">
                        Остальные параметры (либидо, открытость, инициатива…) модель подберёт
                        сама независимыми друг от друга.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <MysteryModeToggle enabled={mysteryMode} onChange={setMysteryMode} />

          {error && <ErrorBanner message={error} />}

          <div className="flex items-center gap-2">
            <span className="flex-1 text-sm tabular-nums text-content-muted">Выбрано: {selectionCount}</span>
            {selectionCount > 0 && (
              <button type="button" onClick={handleReset} className="btn btn--ghost btn--sm">
                <RotateCcw size={15} aria-hidden="true" />
                Сбросить
              </button>
            )}
          </div>
        </div>
      )}

      {step === "result" && blueprint && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-xl font-bold tracking-tight text-content">{blueprint.identity.name}</h3>
              <p className="mt-0.5 text-[13px] text-content-secondary">
                {blueprint.identity.gender === "female" ? "женщина" : "мужчина"} · {blueprint.identity.age} лет
                {blueprint.tagline ? ` · ${blueprint.tagline}` : ""}
              </p>
            </div>

            {corrected && (
              <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-[11px] font-medium text-warning">
                Ответ исправлен после самопроверки
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <ResultCard title="Кем кажется и какой на самом деле">
              <p><b>Для людей:</b> {blueprint.psychology.publicSelf}</p>
              <p className="mt-1.5"><b>Наедине:</b> {blueprint.psychology.privateSelf}</p>
              <p className="mt-1.5"><b>В уязвимости:</b> {blueprint.psychology.vulnerableSelf}</p>
            </ResultCard>

            <ResultCard title="Внешность">
              <p>{blueprint.appearance.summary}</p>
              {blueprint.appearance.distinctiveMarks.length > 0 && (
                <p className="mt-1.5">
                  <b>Приметы:</b> {blueprint.appearance.distinctiveMarks.join("; ")}
                </p>
              )}
              {blueprint.appearance.bodyLanguage.length > 0 && (
                <p className="mt-1.5">
                  <b>Язык тела:</b> {blueprint.appearance.bodyLanguage.join("; ")}
                </p>
              )}
            </ResultCard>

            <ResultCard title="Характер">
              <p><b>Сильные стороны:</b> {blueprint.psychology.strengths.join(", ")}</p>
              <p className="mt-1.5"><b>Недостатки:</b> {blueprint.psychology.flaws.join(", ")}</p>
              {blueprint.psychology.contradictions.length > 0 && (
                <p className="mt-1.5">
                  <b>Противоречия:</b>{" "}
                  {blueprint.psychology.contradictions
                    .map((contradiction) => `${contradiction.a} — но ${contradiction.b}`)
                    .join("; ")}
                </p>
              )}
            </ResultCard>

            <ResultCard title="Жизнь">
              <p>
                <b>{blueprint.identity.occupationTitle || blueprint.life.occupationField}.</b>{" "}
                {blueprint.life.occupationImpact}
              </p>
              {blueprint.life.lifestyleDetails.length > 0 && (
                <p className="mt-1.5">
                  {blueprint.life.lifestyleDetails.slice(0, 4).join(". ")}.
                </p>
              )}
              {blueprint.psychology.wants.length > 0 && (
                <p className="mt-1.5"><b>Свои цели:</b> {blueprint.psychology.wants.join("; ")}</p>
              )}
            </ResultCard>

            <ResultCard title="Отношения с вами">
              <p><b>Связь:</b> {blueprint.relationship.dynamic}</p>
              <p className="mt-1.5"><b>Отношение на старте:</b> {blueprint.relationship.attitude}</p>
              <p className="mt-1.5">
                <b>Темп:</b> {blueprint.relationship.pacing} · <b>Стадия:</b>{" "}
                {blueprint.relationship.stage}
              </p>
            </ResultCard>

            <ResultCard title="Голос">
              <p>
                {[
                  blueprint.speech.verbosity,
                  blueprint.speech.formality,
                  blueprint.speech.humor,
                  blueprint.speech.profanity,
                ].join(" · ")}
              </p>
              {blueprint.speech.examples.slice(0, 2).map((example) => (
                <p key={example.line} className="mt-1.5 italic">
                  [{example.mood}] «{example.line}»
                </p>
              ))}
            </ResultCard>

            <ResultCard title="Сценарий">
              <p>{blueprint.scenario.text}</p>
            </ResultCard>
          </div>

          <div className="rounded-[var(--radius-card)] border border-accent/35 bg-[#151225] p-3.5">
            <p className="section-label mb-1.5 text-accent-soft-text">Первое сообщение</p>
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-200">{blueprint.firstMessage}</p>
          </div>

          {error && <ErrorBanner message={error} />}

          {/* Частичная перегенерация */}
          <section className="space-y-2">
            <h4 className="section-label ml-1">Перегенерировать часть</h4>
            <div className="flex flex-wrap gap-2">
              {SECTION_ORDER.map((section) => (
                <button
                  key={section}
                  type="button"
                  onClick={() => void handleRegenerateSection(section)}
                  className="chip min-h-[38px]"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  {SECTION_LABELS[section]}
                </button>
              ))}
            </div>
            <p className="ml-1 text-xs text-content-muted">Остальное сохранится как есть.</p>
          </section>

          <button type="button" onClick={() => setStep("settings")} className="btn btn--ghost w-full">
            <RotateCcw size={16} aria-hidden="true" />
            К настройкам
          </button>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------
// Вспомогательные блоки
// ------------------------------------------------------------------

function ChipButton({
  selected,
  onClick,
  label,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} className="chip min-h-[38px]">
      {label}
    </button>
  );
}

/**
 * Категория — строка-аккордеон: название, что выбрано, «N из max». Варианты
 * раскрываются по нажатию, иначе экран генератора не помещается в телефон.
 */
function CategoryBlock({
  category,
  selected,
  onToggle,
  onClear,
  onDice,
}: {
  category: V2Category;
  selected: string[];
  onToggle: (optionId: string) => void;
  onClear: () => void;
  onDice: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  // В каталоге стоит макрос {{user}} — он для промпта, в интерфейсе это «вы».
  const displayTitle = category.title.replace("{{user}}", "вами");
  const summary = category.options
    .filter((option) => selected.includes(option.id))
    .map((option) => option.name)
    .join(", ");

  return (
    <section aria-label={displayTitle} className="border-b border-white/[0.05] last:border-b-0">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex min-h-14 w-full items-center gap-2.5 py-1.5 pl-3.5 pr-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] text-content">{displayTitle}</span>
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
            {category.options.map((option) => {
              const isSelected = selected.includes(option.id);
              const disabled = !isSelected && category.max > 1 && selected.length >= category.max;

              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => onToggle(option.id)}
                  title={option.hint}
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
              aria-label={`Случайный выбор: ${displayTitle}`}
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

function AdultOptionRow({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: V2Option[];
  selected: string[];
  onToggle: (optionId: string) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-semibold text-zinc-300">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const isSelected = selected.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onToggle(option.id)}
              title={option.hint}
              className="chip min-h-9"
            >
              {option.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ResultCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="glass-card p-3.5">
      <p className="mb-1.5 text-[15px] font-bold text-content">{title}</p>
      <div className="text-sm leading-relaxed text-zinc-300 [overflow-wrap:anywhere] [&_b]:font-medium [&_b]:text-content-secondary">
        {children}
      </div>
    </div>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4"
    >
      <AlertCircle size={19} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
      <p className="min-w-0 text-sm leading-relaxed text-danger [overflow-wrap:anywhere]">
        {message}
      </p>
    </div>
  );
}

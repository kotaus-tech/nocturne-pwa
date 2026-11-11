import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  ChevronRight,
  Dna,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { getPersonaState } from "../../db";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { Switch } from "../common/Switch";
import { ImageCropperModal } from "../common/ImageCropperModal";
import { CharacterGeneratorModal } from "./CharacterGeneratorModal";
import { GeneratorV2Modal } from "./v2/GeneratorV2Modal";
import { TAG_CATEGORIES } from "../../services/characterGenerator";
import { WALLPAPER_PRESETS } from "../../utils/wallpaperPresets";
import { prepareImageFile, WALLPAPER_OPTIONS, MAX_SOURCE_MB } from "../../utils/image";
import type {
  Character,
  LorebookEntry,
  RelationshipStats,
} from "../../types";
import { DEFAULT_STATS } from "../../types";
import { newId } from "../../utils/id";
import { cn } from "../../utils/cn";

interface Props {
  open: boolean;
  onClose: () => void;
  onSave: (character: Character) => void | Promise<void>;
  initial?: Character | null;
  /** Вкладка при открытии: из «Миров и знаний» сразу открываем «Базу». */
  initialTab?: EditorTab;
}

export type EditorTab = "main" | "prompts" | "stats" | "lore";

const PRESET_RELATIONS: {
  label: string;
  stats: RelationshipStats;
}[] = [
  {
    label: "Незнакомцы",
    stats: {
      trust: 10,
      affection: 5,
      closeness: 0,
      tension: 30,
      conflict: 0,
      statusTitle: "Незнакомцы",
    },
  },
  {
    label: "Знакомство",
    stats: {
      trust: 40,
      affection: 25,
      closeness: 15,
      tension: 15,
      conflict: 0,
      statusTitle: "Знакомство",
    },
  },
  {
    label: "Влюблённость",
    stats: {
      trust: 80,
      affection: 85,
      closeness: 70,
      tension: 25,
      conflict: 0,
      statusTitle: "Растущая близость",
    },
  },
  {
    label: "Нерушимая связь",
    stats: {
      trust: 100,
      affection: 100,
      closeness: 100,
      tension: 35,
      conflict: 0,
      statusTitle: "Нерушимая связь",
    },
  },
];

const emptyCharacter = (): Character => ({
  id: newId(),
  name: "",
  avatarUrl: "",
  wallpaperUrl: "",
  tagline: "",
  genre: "",
  tags: [],
  description: "",
  personality: "",
  scenario: "",
  systemPrompt: "",
  firstMessage: "",
  initialStats: { ...DEFAULT_STATS },
  lorebook: [],
  createdAt: Date.now(),
});

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

type TabType = EditorTab;

const TABS: {
  key: TabType;
  label: string;
}[] = [
  { key: "main", label: "Инфо" },
  { key: "prompts", label: "Лор" },
  { key: "stats", label: "Статы" },
  { key: "lore", label: "База" },
];

type StatKey =
  | "trust"
  | "affection"
  | "closeness"
  | "tension"
  | "conflict";

const STAT_FIELDS: {
  key: StatKey;
  label: string;
  color: string;
}[] = [
  {
    key: "trust",
    label: "Доверие",
    color: "var(--relationship-trust)",
  },
  {
    key: "affection",
    label: "Привязанность",
    color: "var(--relationship-affection)",
  },
  {
    key: "closeness",
    label: "Близость",
    color: "var(--relationship-closeness)",
  },
  {
    key: "tension",
    label: "Напряжение",
    color: "var(--relationship-tension)",
  },
  {
    key: "conflict",
    label: "Конфликт",
    color: "var(--relationship-conflict)",
  },
];

interface EditorFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  required?: boolean;
  hint?: string;
}

function EditorField({
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
  rows = 4,
  required = false,
  hint,
}: EditorFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
        {label}
        {required && <span className="ml-1 text-[#fca5a5]">*</span>}
      </label>

      {multiline ? (
        <textarea
          id={id}
          rows={rows}
          value={value}
          required={required}
          aria-describedby={hint ? hintId : undefined}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="input-field resize-y leading-relaxed"
        />
      ) : (
        <input
          id={id}
          value={value}
          required={required}
          aria-describedby={hint ? hintId : undefined}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="input-field"
        />
      )}

      {hint && (
        <p id={hintId} className="ml-1 mt-1 text-xs text-content-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

interface LoreEntryEditorProps {
  entry: LorebookEntry;
  index: number;
  onUpdate: (patch: Partial<LorebookEntry>) => void;
  onRemove: () => void;
}

function LoreEntryEditor({
  entry,
  index,
  onUpdate,
  onRemove,
}: LoreEntryEditorProps) {
  const entryTitle = `Запись ${index + 1}`;
  const keysId = useId();
  const contentId = useId();

  return (
    <section aria-label={entryTitle} className="glass-card space-y-2.5 py-3 pl-3.5 pr-2">
      <div className="flex items-center gap-2">
        <h4 className="flex-1 text-[13px] font-semibold text-content-secondary">{entryTitle}</h4>
        <Switch
          checked={entry.isActive}
          onChange={(isActive) => onUpdate({ isActive })}
          label={entry.isActive ? "Запись включена" : "Запись выключена"}
        />
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Удалить: ${entryTitle}`}
          className="btn btn--ghost btn--round h-10 min-h-10 w-10 text-content-muted hover:text-danger"
        >
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2 pr-1.5">
        <label htmlFor={keysId} className="sr-only">
          Ключи через запятую
        </label>
        <input
          id={keysId}
          value={entry.keys.join(", ")}
          onChange={(e) => onUpdate({ keys: e.target.value.split(",").map((k) => k.trim()) })}
          placeholder="Ключи через запятую: кафе, свидание, артефакт"
          className="input-field"
        />
        <label htmlFor={contentId} className="sr-only">
          Содержание записи
        </label>
        <textarea
          id={contentId}
          rows={3}
          value={entry.content}
          onChange={(e) => onUpdate({ content: e.target.value })}
          placeholder="Описание факта или воспоминания..."
          className="input-field resize-y leading-relaxed"
        />
      </div>
    </section>
  );
}

export function CharacterEditor({
  open,
  onClose,
  onSave,
  initial,
  initialTab = "main",
}: Props) {
  const [draft, setDraft] = useState<Character>(
    () => initial ?? emptyCharacter()
  );
  const [activeTab, setActiveTab] = useState<TabType>("main");
  const [cropImage, setCropImage] = useState<string | null>(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [generatorV2Open, setGeneratorV2Open] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedWallpaper, setFailedWallpaper] = useState<string | null>(null);

  // Список персон для выбора «от чьего лица» идёт диалог с этим персонажем.
  const personaState = useLiveQuery(() => getPersonaState(), []);
  const personas = personaState?.personas ?? [];

  const [showPresetsPicker, setShowPresetsPicker] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const editorId = useId();

  useEffect(() => {
    if (open) {
      setDraft(
        initial ? { ...emptyCharacter(), ...initial } : emptyCharacter()
      );
      setActiveTab(initialTab);
      setError(null);
      setShowPresetsPicker(false);
    }
  }, [open, initial, initialTab]);

  const update = <K extends keyof Character>(key: K, value: Character[K]) => {
    setDraft((curr) => ({ ...curr, [key]: value }));
  };

  const updateStats = (patch: Partial<RelationshipStats>) => {
    setDraft((curr) => ({
      ...curr,
      initialStats: { ...curr.initialStats, ...patch },
    }));
  };

  const updateLore = (id: string, patch: Partial<LorebookEntry>) => {
    setDraft((curr) => ({
      ...curr,
      lorebook: curr.lorebook.map((e) =>
        e.id === id ? { ...e, ...patch } : e
      ),
    }));
  };

  const addLore = () => {
    setDraft((curr) => ({
      ...curr,
      lorebook: [
        ...curr.lorebook,
        { id: newId(), keys: [], content: "", isActive: true },
      ],
    }));
  };

  const removeLore = (id: string) => {
    setDraft((curr) => ({
      ...curr,
      lorebook: curr.lorebook.filter((e) => e.id !== id),
    }));
  };

  const handleApplyGenerated = (generated: Partial<Character>) => {
    setDraft((prev) => ({
      ...prev,
      ...generated,
      avatarUrl: prev.avatarUrl || generated.avatarUrl || "",
      wallpaperUrl: prev.wallpaperUrl || generated.wallpaperUrl || "",
      tags: generated.tags && generated.tags.length > 0 ? generated.tags : prev.tags,
      genre: generated.genre || prev.genre || "",
    }));
    setActiveTab("main");
  };

  /**
   * Character DNA (V2): черновик получает готовую карточку с blueprint,
   * но id/createdAt и уже загруженные пользователем картинки сохраняются.
   */
  const handleApplyGeneratedV2 = (generated: Character) => {
    setDraft((prev) => ({
      ...prev,
      ...generated,
      id: prev.id,
      createdAt: prev.createdAt,
      avatarUrl: prev.avatarUrl || generated.avatarUrl || "",
      wallpaperUrl: prev.wallpaperUrl || generated.wallpaperUrl || "",
    }));
    setActiveTab("main");
  };

  const handleAvatarFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;

    try {
      if (file.size > MAX_SOURCE_MB * 1024 * 1024) {
        throw new Error(
          `Файл слишком большой (${Math.round(file.size / 1024 / 1024)} МБ). Максимум — ${MAX_SOURCE_MB} МБ.`
        );
      }

      const raw = await fileToDataUrl(file);
      setCropImage(raw);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось прочитать изображение аватара."
      );
    } finally {
      e.currentTarget.value = "";
    }
  };

  const handleWallpaperFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;

    try {
      // Обои персонажа тоже ужимаем: они хранятся в базе и копируются в бэкап.
      const raw = await prepareImageFile(file, WALLPAPER_OPTIONS);
      update("wallpaperUrl", raw);
      setShowPresetsPicker(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось прочитать фоновое изображение."
      );
    } finally {
      e.currentTarget.value = "";
    }
  };

  const canSave = Boolean(draft.name.trim() && draft.firstMessage.trim());
  const saveHint = draft.name.trim()
    ? draft.firstMessage.trim()
      ? ""
      : "Для сохранения нужно первое сообщение — оно на вкладке «Инфо»."
    : "Для сохранения нужно имя персонажа.";

  const handleSave = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);

    try {
      await onSave(draft);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось сохранить персонажа."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % TABS.length;
        break;
      case "ArrowLeft":
        nextIndex = (index - 1 + TABS.length) % TABS.length;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActiveTab(TABS[nextIndex].key);
  };

  const showWallpaper =
    Boolean(draft.wallpaperUrl) && failedWallpaper !== draft.wallpaperUrl;

  const settingCategory = TAG_CATEGORIES.find((c) => c.id === "setting");
  const baseGenres = settingCategory ? settingCategory.tags.map((t) => t.name) : [];

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={initial ? draft.name.trim() || "Персонаж" : "Новый персонаж"}
        ariaLabel={initial ? "Редактировать персонажа" : "Создать персонажа"}
        variant="fullscreen"
        size="lg"
        headerAction={
          <button
            type="button"
            disabled={!canSave || saving}
            onClick={() => void handleSave()}
            title={saveHint || undefined}
            className="btn btn--primary btn--sm min-h-10 px-4"
          >
            {saving && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
            Сохранить
          </button>
        }
        footer={
          error || saveHint ? (
            <div role={error ? "alert" : "status"} className="space-y-1.5 text-[13px] leading-snug">
              {error && (
                <p className="flex items-start gap-2 text-danger">
                  <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}
              {saveHint && <p className="text-warning">{saveHint}</p>}
            </div>
          ) : undefined
        }
      >
        <div className="space-y-5">
          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Разделы карточки"
            className="grid grid-cols-4 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]"
          >
            {TABS.map(({ key, label }, index) => {
              const selected = activeTab === key;

              return (
                <button
                  key={key}
                  id={`${editorId}-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(key)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={cn(
                    "min-h-10 rounded-[11px] px-1 text-[13px] font-semibold whitespace-nowrap transition-colors",
                    selected ? "bg-accent-solid text-on-accent" : "text-content-secondary hover:text-content"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="min-w-0">
            {activeTab === "main" && (
              <div className="space-y-[18px]">
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    aria-label="Сменить аватар"
                    className="relative shrink-0 rounded-full"
                  >
                    <Avatar src={draft.avatarUrl} name={draft.name || "?"} size={84} />
                    <span className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-sheet bg-accent-solid text-white">
                      <ImagePlus size={14} aria-hidden="true" />
                    </span>
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleAvatarFile}
                  />

                  {/* Генераторы: заполнить карточку моделью */}
                  <div className="min-w-0 flex-1 space-y-2 rounded-2xl border border-accent/40 bg-accent/10 p-2.5">
                    <span className="flex items-center gap-2 px-0.5 text-sm font-semibold text-content">
                      <Sparkles size={16} className="shrink-0 text-accent-soft-text" aria-hidden="true" />
                      Заполнить моделью
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setGeneratorOpen(true)}
                        title="Сгенерировать образ и предысторию по задумке"
                        className="btn btn--accent btn--sm min-h-9 px-2"
                      >
                        По задумке
                      </button>
                      <button
                        type="button"
                        onClick={() => setGeneratorV2Open(true)}
                        title="Глубокий генератор современных взрослых персонажей"
                        className="btn btn--accent btn--sm min-h-9 px-2"
                      >
                        <Dna size={14} aria-hidden="true" />
                        DNA
                      </button>
                    </div>
                  </div>
                </div>

                <EditorField
                  label="Имя"
                  required
                  value={draft.name}
                  onChange={(value) => update("name", value)}
                  placeholder="Имя персонажа"
                />

                <EditorField
                  label="Кто это в двух словах"
                  value={draft.tagline}
                  onChange={(value) => update("tagline", value)}
                  placeholder="Например: Соседка по общежитию"
                />

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <label htmlFor={`${editorId}-genre`} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
                      Сеттинг
                    </label>
                    <input
                      id={`${editorId}-genre`}
                      list={`${editorId}-genres-list`}
                      className="input-field"
                      value={draft.genre || ""}
                      onChange={(e) => update("genre", e.target.value)}
                      placeholder="Выберите или введите"
                    />
                    <datalist id={`${editorId}-genres-list`}>
                      {baseGenres.map((g) => (
                        <option key={g} value={g} />
                      ))}
                    </datalist>
                  </div>

                  <EditorField
                    label="Теги"
                    value={(draft.tags || []).join(", ")}
                    onChange={(val) =>
                      update(
                        "tags",
                        val.split(",").map((t) => t.trim()).filter(Boolean)
                      )
                    }
                    placeholder="Через запятую"
                  />
                </div>

                <EditorField
                  label="Первое сообщение"
                  required
                  value={draft.firstMessage}
                  onChange={(val) => update("firstMessage", val)}
                  placeholder="*Входит в комнату и неловко улыбается...* — Привет, не помешаю?"
                  multiline
                  rows={5}
                />

                <div className="glass-card overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowPresetsPicker(true)}
                    className="glass-row flex min-h-14 w-full items-center gap-2.5 py-1.5 pl-3.5 pr-2.5 text-left"
                  >
                    <span className="flex-1 text-[15px] text-content">Фон чата</span>
                    {showWallpaper ? (
                      <img
                        src={draft.wallpaperUrl}
                        alt=""
                        onError={() => setFailedWallpaper(draft.wallpaperUrl ?? null)}
                        className="h-8 w-12 rounded-md object-cover"
                      />
                    ) : (
                      <span className="text-sm text-content-secondary">Не выбран</span>
                    )}
                    <ChevronRight size={18} className="shrink-0 text-content-muted" aria-hidden="true" />
                  </button>
                  <div className="glass-row px-3.5 py-3">
                    <label htmlFor={`${editorId}-persona`} className="mb-1.5 block text-[15px] text-content">
                      Персона игрока
                    </label>
                    <select
                      id={`${editorId}-persona`}
                      value={draft.defaultPersonaId ?? ""}
                      onChange={(event) =>
                        update("defaultPersonaId", event.target.value || undefined)
                      }
                      className="input-field"
                    >
                      <option value="">Активная персона</option>
                      {personas.map((persona) => (
                        <option key={persona.id} value={persona.id}>
                          {persona.name}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-xs leading-snug text-content-muted">
                      Истории с этим персонажем пойдут от выбранной личности, даже если активная другая.
                      Отдельную ветку можно переопределить в панели режиссёра.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "prompts" && (
              <div className="space-y-[18px]">
                <EditorField
                  label="Характер и повадки"
                  value={draft.personality || ""}
                  onChange={(val) => update("personality", val)}
                  placeholder="Застенчивая, искренняя, говорит мягко..."
                  hint="Как говорит, что любит, чего боится"
                  multiline
                  rows={4}
                />

                <EditorField
                  label="Сценарий и завязка"
                  value={draft.scenario || ""}
                  onChange={(val) => update("scenario", val)}
                  placeholder="Вы живёте на одном этаже общежития..."
                  hint="Где и как начинается история"
                  multiline
                  rows={3}
                />

                <EditorField
                  label="Внешность"
                  value={draft.description || ""}
                  onChange={(val) => update("description", val)}
                  placeholder="Рост 165 см, тёмно-русые волосы..."
                  hint="Как выглядит персонаж"
                  multiline
                  rows={3}
                />

                <EditorField
                  label="Правила для модели"
                  value={draft.systemPrompt}
                  onChange={(val) => update("systemPrompt", val)}
                  placeholder="Пиши живо, используй естественные паузы..."
                  hint="Стиль ответов только этого персонажа"
                  multiline
                  rows={3}
                />
              </div>
            )}

            {activeTab === "stats" && (
              <div className="space-y-[18px]">
                <div className="space-y-2">
                  <p className="ml-1 text-[13px] font-semibold text-zinc-300">Статус отношений на старте</p>
                  <div className="flex flex-wrap gap-2">
                    {PRESET_RELATIONS.map((preset) => (
                      <button
                        type="button"
                        key={preset.label}
                        aria-pressed={draft.initialStats.statusTitle === preset.stats.statusTitle}
                        onClick={() => updateStats(preset.stats)}
                        className="chip min-h-[38px]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <EditorField
                  label="Свой статус"
                  value={draft.initialStats.statusTitle}
                  onChange={(val) => updateStats({ statusTitle: val })}
                  placeholder="Например: Знакомство"
                />

                <div className="glass-card px-3.5 py-1.5">
                  {STAT_FIELDS.map(({ key, label, color }) => {
                    const value = draft.initialStats[key];
                    return (
                      <div key={key} className="border-b border-white/[0.05] py-2.5 last:border-b-0">
                        <div className="flex items-baseline justify-between">
                          <label htmlFor={`${editorId}-stat-${key}`} className="text-[15px] text-content">
                            {label}
                          </label>
                          <span className="text-[15px] font-bold tabular-nums" style={{ color }}>
                            {value}
                          </span>
                        </div>
                        <input
                          id={`${editorId}-stat-${key}`}
                          type="range"
                          min={0}
                          max={100}
                          value={value}
                          onChange={(e) => updateStats({ [key]: Number(e.target.value) })}
                          className="range range--tint"
                          style={{ "--p": `${value}%`, "--range-color": color } as CSSProperties}
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="ml-1 text-xs leading-snug text-content-muted">
                  Стартовые значения нового чата. Дальше они меняются по ходу истории.
                </p>
              </div>
            )}

            {activeTab === "lore" && (
              <div className="space-y-3">
                <p className="mx-1 text-[13px] leading-relaxed text-content-secondary">
                  Факты о мире героя. Запись подключается, когда в разговоре звучит её ключ. Все записи видны в разделе «Миры и знания».
                </p>

                {draft.lorebook.map((entry, index) => (
                  <LoreEntryEditor
                    key={entry.id}
                    entry={entry}
                    index={index}
                    onUpdate={(p) => updateLore(entry.id, p)}
                    onRemove={() => removeLore(entry.id)}
                  />
                ))}

                <button
                  type="button"
                  onClick={addLore}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-white/20 text-sm font-semibold text-accent-soft-text transition-colors hover:bg-white/[0.04]"
                >
                  <Plus size={18} aria-hidden="true" />
                  Добавить запись
                </button>
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={showPresetsPicker}
        onClose={() => setShowPresetsPicker(false)}
        variant="sheet"
        size="md"
        title="Фон чата"
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => wallpaperInputRef.current?.click()}
            className="btn btn--secondary w-full"
          >
            <ImagePlus size={16} aria-hidden="true" />
            {draft.wallpaperUrl ? "Свой файл" : "Выбрать файл"}
          </button>
          <input
            ref={wallpaperInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleWallpaperFile}
          />
          <p className="section-label ml-1 pt-1">Заготовки</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {WALLPAPER_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={draft.wallpaperUrl === p.url}
                onClick={() => {
                  update("wallpaperUrl", p.url);
                  setShowPresetsPicker(false);
                }}
                className={cn(
                  "flex flex-col overflow-hidden rounded-xl border text-left transition-colors",
                  draft.wallpaperUrl === p.url
                    ? "border-accent ring-1 ring-accent"
                    : "border-white/[0.08] hover:border-white/[0.18]"
                )}
              >
                <span className="block aspect-[16/9] w-full bg-black">
                  <img src={p.url} alt="" className="h-full w-full object-cover" />
                </span>
                <span className="truncate bg-surface-3 px-2 py-1.5 text-xs font-medium text-zinc-300">{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>

      <ImageCropperModal
        open={!!cropImage}
        imageSrc={cropImage}
        onClose={() => setCropImage(null)}
        onCropComplete={(cropped) => {
          setCropImage(null);
          update("avatarUrl", cropped);
        }}
      />

      <CharacterGeneratorModal
        open={generatorOpen}
        onClose={() => setGeneratorOpen(false)}
        onApply={handleApplyGenerated}
      />

      <GeneratorV2Modal
        open={generatorV2Open}
        onClose={() => setGeneratorV2Open(false)}
        onApply={handleApplyGeneratedV2}
      />
    </>
  );
}

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Check,
  ChevronLeft,
  Copy,
  Eraser,
  Loader2,
  MessageSquareQuote,
  Sparkles,
  AlertCircle,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  Square,
  Search,
  X,
} from "lucide-react";
import { db, getApiConfig } from "../../db";
import { requestImagePrompt } from "../../services/apiClient";
import {
  ASPECTS,
  CAMERAS,
  DEFAULT_STUDIO_SETTINGS,
  DETAILS,
  EXTRAS,
  FRAMES,
  LIGHTINGS,
  MOODS,
  STYLES,
  buildRefineRequest,
  cleanPromptText,
  composeImagePrompt,
  composeShortPrompt,
  type ComposeInput,
  type PromptStudioSettings,
} from "../../services/promptStudio";
import { Avatar } from "../common/Avatar";
import { Modal } from "../common/Modal";
import { SettingsLinkRow, SettingsSwitchRow } from "../settings/SettingsParts";
import { cn } from "../../utils/cn";
import { copyTextToClipboard } from "../../utils/clipboard";
import type { Character, ChatSession, Message } from "../../types";

const STORAGE_KEY = "nocturne_prompt_studio_v1";

const ASPECT_ICONS: Record<string, typeof Square> = {
  "1:1": Square,
  "3:4": RectangleVertical,
  "2:3": RectangleVertical,
  "16:9": RectangleHorizontal,
  "9:16": RectangleVertical,
};

type ContextMode = "last" | "custom" | "none";

interface StoredState {
  settings: PromptStudioSettings;
  contextMode: ContextMode;
  notes: string;
}

function loadStored(): Partial<StoredState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<StoredState>) : {};
  } catch {
    return {};
  }
}

type FineSheet = "camera" | "aspect" | "detail" | "extras";

export function PromptStudioPage({ onBack }: { onBack?: () => void }) {
  const stored = useMemo(loadStored, []);
  const id = useId();

  const [characterId, setCharacterId] = useState<string | null>(null);
  const [characterQuery, setCharacterQuery] = useState("");
  const [characterSearchOpen, setCharacterSearchOpen] = useState(false);
  const [fineSheet, setFineSheet] = useState<FineSheet | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [contextMode, setContextMode] = useState<ContextMode>(
    stored.contextMode ?? "last"
  );
  const [sceneText, setSceneText] = useState("");
  const [notes, setNotes] = useState(stored.notes ?? "");
  const [settings, setSettings] = useState<PromptStudioSettings>({
    ...DEFAULT_STUDIO_SETTINGS,
    ...(stored.settings ?? {}),
  });

  const [prompt, setPrompt] = useState("");
  const [copied, setCopied] = useState<"prompt" | "short" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refining, setRefining] = useState(false);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const characters = useLiveQuery<Character[]>(
    () => db.characters.orderBy("createdAt").toArray(),
    []
  );

  const sessions = useLiveQuery<ChatSession[]>(
    () =>
      characterId
        ? db.sessions
            .where("characterId")
            .equals(characterId)
            .sortBy("updatedAt")
            .then((items) => items.reverse())
        : Promise.resolve([]),
    [characterId]
  );

  const lastMessages = useLiveQuery<Message[]>(
    () =>
      sessionId
        ? db.messages.where("sessionId").equals(sessionId).toArray()
        : Promise.resolve([]),
    [sessionId]
  );

  const character: Character | undefined = useMemo(
    () => characters?.find((item) => item.id === characterId),
    [characters, characterId]
  );

  // Персонажей может быть много — ищем по имени, жанру и тегам.
  const visibleCharacters = useMemo(() => {
    if (!characters) return [];
    const query = characterQuery.trim().toLowerCase();

    if (!query) return characters;

    return characters.filter((item) =>
      [item.name, item.tagline, item.genre, ...(item.tags ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [characters, characterQuery]);

  const lastMessageText = useMemo(() => {
    if (!lastMessages?.length) return "";
    const sorted = [...lastMessages].sort((a, b) => a.timestamp - b.timestamp);
    const last = sorted[sorted.length - 1];
    return cleanPromptText(last.swipes[last.currentSwipeIndex] ?? last.swipes[0] ?? "");
  }, [lastMessages]);

  // Первый персонаж подставляется автоматически, чтобы студия была не пустой.
  useEffect(() => {
    if (!characterId && characters && characters.length > 0) {
      setCharacterId(characters[0].id);
    }
  }, [characters, characterId]);

  useEffect(() => {
    if (!sessions) return;
    setSessionId((current) =>
      current && sessions.some((session) => session.id === current)
        ? current
        : (sessions[0]?.id ?? null)
    );
  }, [sessions]);

  useEffect(() => {
    if (contextMode === "last" && lastMessageText) {
      setSceneText(lastMessageText);
    }
  }, [contextMode, lastMessageText]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const payload: StoredState = { settings, contextMode, notes };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // приватный режим браузера — просто не сохраняем черновик
    }
  }, [settings, contextMode, notes]);

  const composeInput: ComposeInput = useMemo(() => {
    const appearance = character
      ? [character.description, character.personality].filter(Boolean).join(". ")
      : "";

    return {
      characterName: character?.name ?? "",
      appearance,
      scene: contextMode === "none" ? "" : sceneText,
      notes,
      settings,
    };
  }, [character, contextMode, sceneText, notes, settings]);

  const preview = useMemo(() => composeImagePrompt(composeInput), [composeInput]);
  const shortPreview = useMemo(() => composeShortPrompt(composeInput), [composeInput]);

  const handleCompose = () => {
    setError(null);
    setPrompt(preview);
  };

  const handleRefine = async () => {
    if (!character) {
      setError("Сначала выберите персонажа.");
      return;
    }

    setRefining(true);
    setError(null);

    try {
      const apiConfig = await getApiConfig();
      const refined = await requestImagePrompt(
        apiConfig,
        character,
        buildRefineRequest(composeInput),
        settings.frame === "scene" ? "wallpaper" : "avatar"
      );
      if (mountedRef.current) setPrompt(refined.trim());
    } catch (cause) {
      if (mountedRef.current) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Не удалось обратиться к модели. Промпт можно собрать и без неё."
        );
      }
    } finally {
      if (mountedRef.current) setRefining(false);
    }
  };

  const handleCopy = async (text: string, which: "prompt" | "short") => {
    if (!text.trim()) return;
    try {
      await copyTextToClipboard(text);
      if (!mountedRef.current) return;
      setCopied(which);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(null);
      }, 2000);
    } catch {
      if (mountedRef.current) {
        setError("Не удалось скопировать — выделите текст и скопируйте вручную.");
      }
    }
  };

  const toggleExtra = (extraId: string) => {
    setSettings((current) => ({
      ...current,
      extras: current.extras.includes(extraId)
        ? current.extras.filter((item) => item !== extraId)
        : [...current.extras, extraId],
    }));
  };

  const resetSettings = () => {
    setSettings({ ...DEFAULT_STUDIO_SETTINGS });
    setNotes("");
  };

  const labelOf = <T extends string>(options: { id: T; label: string }[], value: T) =>
    options.find((option) => option.id === value)?.label ?? "";

  const extrasLabel =
    settings.extras.length === 0
      ? "Нет"
      : settings.extras.map((extraId) => labelOf(EXTRAS, extraId)).filter(Boolean).join(", ");

  const summary = [
    labelOf(FRAMES, settings.frame),
    labelOf(STYLES, settings.style),
    labelOf(LIGHTINGS, settings.lighting),
  ].join(" · ");

  const chipGroups = [
    { legend: "Тип кадра", options: FRAMES, value: settings.frame, set: (frame: typeof settings.frame) => setSettings((c) => ({ ...c, frame })) },
    { legend: "Стиль", options: STYLES, value: settings.style, set: (style: typeof settings.style) => setSettings((c) => ({ ...c, style })) },
    { legend: "Свет", options: LIGHTINGS, value: settings.lighting, set: (lighting: typeof settings.lighting) => setSettings((c) => ({ ...c, lighting })) },
    { legend: "Настроение", options: MOODS, value: settings.mood, set: (mood: typeof settings.mood) => setSettings((c) => ({ ...c, mood })) },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 lg:pt-7">
      <header className="flex min-h-14 items-center gap-1 pt-[env(safe-area-inset-top)] lg:gap-3">
        {onBack && (
          <span className="-ml-2.5 lg:hidden">
            <button type="button" onClick={onBack} aria-label="Назад" className="btn btn--ghost btn--round">
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
          </span>
        )}
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight text-content lg:text-[26px]">
          Промпт-студия
        </h1>
        <button type="button" onClick={resetSettings} aria-label="Сбросить настройки" className="btn btn--ghost btn--round">
          <RotateCcw size={19} aria-hidden="true" />
        </button>
      </header>
      <p className="mb-5 ml-1 text-sm leading-relaxed text-content-secondary">
        Английская подсказка для генерации изображений: внешность героя, сцена и настройки кадра.
        Собирается мгновенно, модель нужна только для «Улучшить».
      </p>

      <div className="space-y-6 pb-4">
        <section className="space-y-2.5">
          <div className="flex items-center gap-2">
            <h2 className="section-label ml-1 flex-1">Кто в кадре</h2>
            {characters && characters.length > 6 && (
              <button
                type="button"
                onClick={() => setCharacterSearchOpen((open) => !open)}
                aria-expanded={characterSearchOpen}
                className="btn btn--ghost btn--sm -mr-2 text-accent-soft-text"
              >
                <Search size={15} aria-hidden="true" />
                Найти
              </button>
            )}
          </div>

          {characters === undefined ? (
            <p className="text-sm text-content-muted">Загрузка…</p>
          ) : characters.length === 0 ? (
            <p className="text-sm leading-relaxed text-content-secondary">
              Пока нет персонажей. Создайте первого в разделе «Персонажи» — студия подхватит его автоматически.
            </p>
          ) : (
            <>
              {(characterSearchOpen || characterQuery) && (
                <div className="relative">
                  <Search
                    size={16}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-content-muted"
                  />
                  <input
                    type="search"
                    value={characterQuery}
                    onChange={(event) => setCharacterQuery(event.target.value)}
                    placeholder="Найти персонажа…"
                    aria-label="Поиск персонажа"
                    className="input-field input-field--icon-left input-field--icon-right"
                  />
                  {characterQuery && (
                    <button
                      type="button"
                      onClick={() => setCharacterQuery("")}
                      aria-label="Очистить поиск"
                      className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}

              {visibleCharacters.length === 0 ? (
                <p className="text-sm leading-relaxed text-content-secondary">
                  По запросу «{characterQuery.trim()}» никого не нашлось.
                </p>
              ) : (
                <div role="group" aria-label="Список персонажей" className="no-scrollbar -mx-4 flex gap-3.5 overflow-x-auto px-4 pb-1">
                  {visibleCharacters.map((item) => {
                    const active = item.id === characterId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCharacterId(item.id)}
                        className={cn(
                          "flex w-[68px] shrink-0 flex-col items-center gap-1.5 text-xs font-semibold",
                          active ? "text-accent-soft-text" : "text-zinc-300"
                        )}
                      >
                        <span
                          className={cn(
                            "rounded-full border-[3px] p-0.5",
                            active ? "border-accent" : "border-transparent"
                          )}
                        >
                          <Avatar src={item.avatarUrl} name={item.name} size={52} />
                        </span>
                        <span className="w-full truncate text-center">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        <section className="space-y-2.5">
          <h2 className="section-label ml-1">Сцена</h2>
          <div
            role="group"
            aria-label="Контекст сцены"
            className="grid grid-cols-3 gap-0.5 rounded-[14px] border border-white/[0.07] bg-white/[0.05] p-[3px]"
          >
            {(
              [
                { id: "last", label: "Из чата" },
                { id: "custom", label: "Своё" },
                { id: "none", label: "Без сцены" },
              ] as { id: ContextMode; label: string }[]
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={contextMode === option.id}
                onClick={() => setContextMode(option.id)}
                className={cn(
                  "min-h-10 rounded-[11px] text-[13px] font-semibold transition-colors",
                  contextMode === option.id ? "bg-accent-solid text-white" : "text-content-secondary hover:text-content"
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          {contextMode === "last" &&
            (sessions && sessions.length > 0 ? (
              <label className="block">
                <span className="sr-only">Ветка диалога</span>
                <select
                  value={sessionId ?? ""}
                  onChange={(event) => setSessionId(event.target.value || null)}
                  className="input-field"
                >
                  {sessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {session.title || "Без названия"}
                      {session.summary ? " · есть синопсис" : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="ml-1 text-sm text-content-secondary">
                У этого персонажа ещё нет веток диалога — напишите первую сцену или переключитесь на «Своё».
              </p>
            ))}

          {contextMode !== "none" && (
            <>
              <label htmlFor={`${id}-scene`} className="sr-only">
                Описание сцены
              </label>
              <textarea
                id={`${id}-scene`}
                rows={4}
                value={sceneText}
                onChange={(event) => setSceneText(event.target.value)}
                placeholder="Что происходит в кадре: место, действие, детали обстановки."
                className="input-field resize-y"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!lastMessageText}
                  onClick={() => setSceneText(lastMessageText)}
                  className="btn btn--ghost btn--sm -ml-2 text-content-secondary"
                >
                  <MessageSquareQuote size={15} aria-hidden="true" />
                  Подставить последнее сообщение
                </button>
                <span className="text-xs tabular-nums text-content-muted">
                  {sceneText.length.toLocaleString("ru-RU")} симв.
                </span>
              </div>
            </>
          )}
        </section>

        <section className="space-y-4">
          <h2 className="section-label ml-1">Кадр и стиль</h2>
          {chipGroups.map((group) => (
            <div key={group.legend} role="group" aria-label={group.legend} className="space-y-2">
              <p className="ml-1 text-[13px] font-semibold text-zinc-300">{group.legend}</p>
              <div className="flex flex-wrap gap-2">
                {group.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={option.id === group.value}
                    onClick={() => (group.set as (value: string) => void)(option.id)}
                    className="chip min-h-[38px]"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <h2 className="section-label ml-1">Тонкая настройка</h2>
          <div className="glass-card overflow-hidden">
            <SettingsLinkRow label="Оптика и ракурс" value={labelOf(CAMERAS, settings.camera)} onClick={() => setFineSheet("camera")} />
            <SettingsLinkRow label="Формат" value={labelOf(ASPECTS, settings.aspect)} onClick={() => setFineSheet("aspect")} />
            <SettingsLinkRow label="Детализация" value={labelOf(DETAILS, settings.detail)} onClick={() => setFineSheet("detail")} />
            <SettingsLinkRow label="Атмосфера" value={extrasLabel} onClick={() => setFineSheet("extras")} />
            <SettingsSwitchRow
              label="Строка NEGATIVE"
              hint="Добавлять типичные артефакты, которых модели стоит избегать"
              checked={settings.includeNegative}
              onChange={(includeNegative) => setSettings((c) => ({ ...c, includeNegative }))}
            />
          </div>
          <label className="block space-y-1.5 pt-2">
            <span className="ml-1 block text-[13px] font-semibold text-zinc-300">Свои детали</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Например: старый шрам на брови, зелёное пальто, чашка остывшего кофе"
              className="input-field resize-y"
            />
          </label>
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <h2 className="section-label ml-1 flex-1">Готовый промпт</h2>
            {prompt && (
              <span className="text-xs tabular-nums text-content-muted">{prompt.length.toLocaleString("ru-RU")} симв.</span>
            )}
          </div>
          <div className="space-y-3 rounded-[var(--radius-card)] border border-accent/35 bg-[#151225] p-3.5">
            <textarea
              rows={7}
              lang="en"
              spellCheck={false}
              readOnly
              value={prompt}
              aria-label="Готовый промпт"
              placeholder="Нажмите «Собрать промпт» — он появится здесь."
              className="w-full resize-y bg-transparent font-mono text-[13px] leading-relaxed text-zinc-200 placeholder:text-content-muted focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleRefine()}
                disabled={refining || !character}
                className="btn btn--accent"
              >
                {refining ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
                {refining ? "Улучшаем…" : "Улучшить моделью"}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(prompt, "prompt")}
                disabled={!prompt}
                className="btn btn--secondary"
              >
                {copied === "prompt" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied === "prompt" ? "Скопировано" : "Копировать"}
              </button>
            </div>
            {prompt && (
              <button
                type="button"
                onClick={() => {
                  setPrompt("");
                  setError(null);
                }}
                className="btn btn--ghost btn--sm w-full"
              >
                <Eraser size={15} aria-hidden="true" />
                Очистить
              </button>
            )}
          </div>
          <p className="ml-1 text-xs leading-relaxed text-content-muted">
            Ручная сборка оставляет описания на русском — это быстрый черновик. «Улучшить моделью» переведёт всё в чистый английский.
          </p>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-danger/25 bg-danger/5 px-3 py-2.5 text-sm leading-relaxed text-danger"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          <details className="glass-card px-3.5">
            <summary className="flex min-h-12 cursor-pointer items-center text-[15px] font-semibold text-content">
              Короткая версия
            </summary>
            <div className="space-y-2 pb-3.5">
              <p className="text-xs text-content-muted">Для моделей с лимитом символов и быстрых черновиков.</p>
              <p className="rounded-xl bg-white/[0.04] p-3 font-mono text-xs leading-relaxed text-content-secondary [overflow-wrap:anywhere]">
                {shortPreview || "—"}
              </p>
              <button type="button" onClick={() => void handleCopy(shortPreview, "short")} className="btn btn--secondary btn--sm">
                {copied === "short" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied === "short" ? "Скопировано" : "Копировать"}
              </button>
            </div>
          </details>
        </section>
      </div>

      {/* Липкая панель: главное действие всегда под пальцем. -bottom-8 гасит pb-8 у main:
          sticky отсчитывается от края прокрутки за вычетом её отступа. */}
      <div className="sticky -bottom-8 z-10 -mx-4 flex items-center gap-3 border-t border-white/[0.06] bg-[rgba(11,14,21,0.96)] px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl lg:-mx-0 lg:rounded-t-2xl lg:border-x">
        <span className="min-w-0 flex-1 truncate text-[13px] text-content-secondary">{summary}</span>
        <button type="button" onClick={handleCompose} className="btn btn--primary">
          Собрать промпт
        </button>
      </div>

      <Modal
        open={fineSheet !== null}
        onClose={() => setFineSheet(null)}
        variant="sheet"
        size="sm"
        title={
          fineSheet === "camera"
            ? "Оптика и ракурс"
            : fineSheet === "aspect"
              ? "Формат"
              : fineSheet === "detail"
                ? "Детализация"
                : "Атмосфера"
        }
      >
        <div className="flex flex-wrap gap-2">
          {fineSheet === "camera" &&
            CAMERAS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={settings.camera === option.id}
                onClick={() => {
                  setSettings((c) => ({ ...c, camera: option.id }));
                  setFineSheet(null);
                }}
                className="chip chip--lg"
              >
                {option.label}
              </button>
            ))}
          {fineSheet === "aspect" &&
            ASPECTS.map((option) => {
              const Icon = ASPECT_ICONS[option.id] ?? Square;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={settings.aspect === option.id}
                  onClick={() => {
                    setSettings((c) => ({ ...c, aspect: option.id }));
                    setFineSheet(null);
                  }}
                  className="chip chip--lg"
                >
                  <Icon size={15} aria-hidden="true" />
                  {option.label}
                </button>
              );
            })}
          {fineSheet === "detail" &&
            DETAILS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={settings.detail === option.id}
                onClick={() => {
                  setSettings((c) => ({ ...c, detail: option.id }));
                  setFineSheet(null);
                }}
                className="chip chip--lg"
              >
                {option.label}
              </button>
            ))}
          {fineSheet === "extras" &&
            EXTRAS.map((extra) => (
              <button
                key={extra.id}
                type="button"
                aria-pressed={settings.extras.includes(extra.id)}
                onClick={() => toggleExtra(extra.id)}
                className="chip chip--lg"
              >
                {settings.extras.includes(extra.id) && <Check size={14} aria-hidden="true" />}
                {extra.label}
              </button>
            ))}
        </div>
        {fineSheet === "extras" && (
          <p className="mt-3 text-xs text-content-muted">Можно выбрать несколько.</p>
        )}
      </Modal>

      <span className="sr-only" aria-live="polite">
        {copied ? "Промпт скопирован" : ""}
      </span>
    </div>
  );
}

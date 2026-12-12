import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  RotateCcw,
  Upload,
  Users,
} from "lucide-react";
import { Modal } from "../common/Modal";
import { Switch } from "../common/Switch";
import { getApiConfig } from "../../db";
import { isLocalEndpoint } from "../../services/apiClient";
import { buildBlindScenarioPreview, importStoryV2, type StoryImportProgress } from "../../services/storyImportV2";
import {
  createTextDnaTask,
  extractTextDna,
  isTextDnaTaskCompatible,
  type TextDnaMode,
  type TextDnaPreparedGroup,
  type TextDnaPreparedSingle,
  type TextDnaResult,
  type TextDnaTask,
} from "../../services/textDna";
import { cn } from "../../utils/cn";
import { normalizeCharacterDisplayName } from "../../utils/characterName";
import { AVATAR_OPTIONS, prepareImageFile } from "../../utils/image";
import { saveAndStartScenario } from "../../utils/scenarioActions";
import { ScenarioCast, ScenarioCoverage } from "../scenarios/ScenarioCardModal";
import {
  isTextDnaTextFile,
  readTextDnaFile,
  toggleTextDnaSourceVisibility,
} from "../../utils/textDnaFile";
import { MysteryModeToggle } from "./MysteryModeToggle";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Результат уже извлечён и готов к атомарному сохранению в родительском потоке. */
  onApply?: (result: TextDnaResult, mysteryMode: boolean) => void | Promise<void>;
  onOpenSession: (id: string) => void;
}

type Step = "input" | "working" | "preview";

function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-2xl border border-danger/30 bg-danger/5 p-3.5 text-sm text-danger"
    >
      <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
        {message}
      </p>
    </div>
  );
}

function TextBlock({ title, value }: { title: string; value?: string }) {
  if (!value?.trim()) return null;
  return (
    <section className="glass-card p-3.5">
      <h4 className="mb-1.5 text-[15px] font-bold text-content">{title}</h4>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300 [overflow-wrap:anywhere]">
        {value}
      </p>
    </section>
  );
}

function StatsLine({ stats }: { stats: TextDnaPreparedSingle["character"]["initialStats"] }) {
  return (
    <div className="flex flex-wrap gap-1.5 text-xs">
      <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Доверие {stats.trust}</span>
      <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Привязанность {stats.affection}</span>
      <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Близость {stats.closeness}</span>
      <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Напряжение {stats.tension}</span>
      <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Конфликт {stats.conflict}</span>
      {stats.attraction !== undefined && (
        <span className="inline-flex min-h-[26px] items-center rounded-full bg-white/[0.07] px-2.5 font-semibold text-zinc-200">Влечение {stats.attraction}</span>
      )}
      {stats.statusTitle && (
        <span className="inline-flex min-h-[26px] items-center rounded-full bg-accent/[0.14] px-2.5 font-semibold text-accent-soft-text">
          {stats.statusTitle}
        </span>
      )}
    </div>
  );
}

function CharacterPreview({
  character,
  index,
}: {
  character: TextDnaPreparedSingle["character"];
  index?: number;
}) {
  const labels = [character.age, character.genre].filter(Boolean).join(" · ");
  return (
    <article className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent/[0.16] text-accent-soft-text">
          <span className="text-xl font-bold">{index !== undefined ? index + 1 : character.name.slice(0, 1)}</span>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-xl font-bold text-content [overflow-wrap:anywhere]">
            {character.name}
          </h3>
          {labels && <p className="mt-1 text-xs text-content-secondary">{labels}</p>}
          {character.tagline && <p className="mt-1 text-sm text-content-secondary">{character.tagline}</p>}
        </div>
      </div>

      {(character.tags ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {(character.tags ?? []).map((tag) => (
            <span key={tag} className="rounded-full border border-white/[0.08] bg-surface-2 px-2.5 py-1 text-[11px] text-content-secondary">
              {tag}
            </span>
          ))}
        </div>
      )}

      <StatsLine stats={character.initialStats} />

      <div className="grid gap-2.5 sm:grid-cols-2">
        <TextBlock title="Первое впечатление" value={character.firstImpression} />
        <TextBlock title="Стартовая точка" value={character.startingPoint} />
        <TextBlock title="Цитата персонажа" value={character.summaryQuote} />
        <TextBlock title="Внешность и описание" value={character.description} />
        <TextBlock title="Личность и поведение" value={character.personality} />
        <TextBlock title="Предыстория и сценарий" value={character.scenario} />
        <TextBlock title="Системные инструкции" value={character.systemPrompt} />
      </div>

      <TextBlock title="Первое сообщение" value={character.firstMessage} />

      {character.alternateGreetings && character.alternateGreetings.length > 0 && (
        <section className="rounded-2xl border border-accent/20 bg-accent/5 p-3.5">
          <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-accent">
            Альтернативные приветствия · свайпы
          </h4>
          <div className="space-y-2">
            {character.alternateGreetings.map((greeting, greetingIndex) => (
              <p key={`${greetingIndex}-${greeting.slice(0, 20)}`} className="whitespace-pre-wrap text-sm leading-relaxed text-content [overflow-wrap:anywhere]">
                {greeting}
              </p>
            ))}
          </div>
        </section>
      )}

      {character.lorebook.length > 0 && (
        <section className="rounded-2xl border border-white/[0.07] bg-surface-2/35 p-3.5">
          <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-accent">
            Лорбук · {character.lorebook.length}
          </h4>
          <div className="space-y-3">
            {character.lorebook.map((entry, entryIndex) => (
              <div key={`${entryIndex}-${entry.content.slice(0, 20)}`}>
                {entry.keys.length > 0 && (
                  <div className="mb-1 flex flex-wrap gap-1">
                    {entry.keys.map((key) => (
                      <span key={key} className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[10px] text-content-muted">
                        {key}
                      </span>
                    ))}
                  </div>
                )}
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-content-secondary [overflow-wrap:anywhere]">
                  {entry.content}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}

function SinglePreview({ prepared }: { prepared: TextDnaPreparedSingle }) {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-accent/25 bg-accent/5 p-3.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Готово к созданию одиночной сцены</p>
        <p className="mt-1 text-sm leading-relaxed text-content-secondary">
          Ниже показаны именно поля карточки и сессии, которые будут сохранены. Ничего не записано до подтверждения.
        </p>
      </div>
      <CharacterPreview character={prepared.character} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextBlock title="Название новой сессии" value={prepared.title} />
        <TextBlock title="Синопсис сессии" value={prepared.summary} />
        <div className="sm:col-span-2">
          <TextBlock title="Правила и дополнительные сведения сессии" value={prepared.directorNotes} />
        </div>
      </div>
    </div>
  );
}

function GroupPreview({ prepared }: { prepared: TextDnaPreparedGroup }) {
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-accent/25 bg-accent/5 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Общая сцена</p>
        <h3 className="mt-1 text-xl font-bold text-zinc-100 [overflow-wrap:anywhere]">
          {prepared.title || "Импортированная сцена"}
        </h3>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-content-secondary [overflow-wrap:anywhere]">
          {prepared.summary || "Общие обстоятельства не были выделены отдельно."}
        </p>
      </section>

      <section className="rounded-2xl border border-accent/25 bg-accent/5 p-4">
        <div className="mb-2 flex items-center gap-2">
          <MessageCircle size={15} className="text-accent" />
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-accent">Общий опенинг</h4>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-content [overflow-wrap:anywhere]">
          {prepared.opening || "В исходнике общий опенинг не найден."}
        </p>
      </section>

      <div>
        <div className="mb-3 flex items-center gap-2">
          <Users size={16} className="text-accent" />
          <h4 className="text-sm font-semibold text-content">Основные участники · {prepared.characters.length}</h4>
        </div>
        <div className="space-y-3">
          {prepared.characters.map((character, index) => (
            <CharacterPreview key={character.id} character={character} index={index} />
          ))}
        </div>
      </div>

      {prepared.relations.length > 0 && (
        <section className="rounded-2xl border border-white/[0.08] bg-surface-2/35 p-4">
          <h4 className="mb-3 text-sm font-semibold text-content">Отношения участников</h4>
          <div className="space-y-2">
            {prepared.relations.map((relation) => (
              <div key={relation.id} className="rounded-xl border border-white/[0.07] bg-[#0f131d]/70 p-3">
                <p className="text-xs font-semibold text-accent">
                  {prepared.characters.find((item) => item.id === relation.from)?.name ?? "Участник"}
                  <span className="px-1 text-content-muted">→</span>
                  {prepared.characters.find((item) => item.id === relation.to)?.name ?? "Участник"}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-content-secondary [overflow-wrap:anywhere]">
                  {relation.text}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <TextBlock title="Общие правила и дополнительные сведения сцены" value={prepared.directorNotes} />
    </div>
  );
}

function ModeCard({
  selected,
  title,
  description,
  onClick,
}: {
  selected: boolean;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        "flex min-h-24 min-w-0 flex-col items-start gap-1.5 rounded-[var(--radius-card)] border p-3 text-left transition-colors",
        selected ? "border-accent/60 bg-accent/[0.14]" : "border-white/[0.1] bg-white/[0.04] hover:border-accent/35"
      )}
    >
      <span className="text-[15px] font-bold text-content">{title}</span>
      <span className="text-xs leading-snug text-content-secondary">{description}</span>
    </button>
  );
}

export function TextDnaModal({ open, onClose, onApply, onOpenSession }: Props) {
  const deepOnly = !onApply;
  const [step, setStep] = useState<Step>("input");
  const [mode, setMode] = useState<TextDnaMode>("single");
  const [deep, setDeep] = useState(deepOnly);
  const [source, setSource] = useState("");
  const [sourceVisible, setSourceVisible] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [quickMystery, setQuickMystery] = useState(false);
  const [deepMystery, setDeepMystery] = useState(true);
  const [showInChatList, setShowInChatList] = useState(true);
  const mysteryMode = deep ? deepMystery : quickMystery;
  const [result, setResult] = useState<TextDnaResult | null>(null);
  const [scenarioResult, setScenarioResult] = useState<Awaited<ReturnType<typeof importStoryV2>> | null>(null);
  const [progress, setProgress] = useState<StoryImportProgress | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workingLabel, setWorkingLabel] = useState("Отправляем полный исходник одним запросом…");
  const [applying, setApplying] = useState(false);
  const operationRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef(0);
  const fileReadTokenRef = useRef(0);
  const wasOpenRef = useRef(false);
  const taskRef = useRef<TextDnaTask | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceId = useId();
  const chatListLabel = useId();
  const chatListDescription = useId();
  const scenarioPreview = useMemo(
    () => scenarioResult ? buildBlindScenarioPreview(scenarioResult.scenario) : null,
    [scenarioResult]
  );

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setStep("input");
      setMode("single");
      setDeep(deepOnly);
      setSource("");
      setSourceVisible(!deepOnly);
      setIsDragging(false);
      setFileName(null);
      setFileNotice(null);
      setQuickMystery(false);
      setDeepMystery(true);
      setShowInChatList(true);
      setResult(null);
      setScenarioResult(null);
      setProgress(null);
      setAvatarBusy(false);
      setError(null);
      setApplying(false);
      taskRef.current = null;
      fileReadTokenRef.current += 1;
      operationRef.current = false;
    }
    wasOpenRef.current = open;
  }, [open, deepOnly]);

  useEffect(() => {
    if (!open) return;
    return () => {
      abortRef.current?.abort();
      tokenRef.current += 1;
      fileReadTokenRef.current += 1;
    };
  }, [open]);

  const cancelExtraction = () => {
    tokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    operationRef.current = false;
    setStep("input");
  };

  const handleClose = () => {
    if (applying) return;
    cancelExtraction();
    fileReadTokenRef.current += 1;
    operationRef.current = false;
    taskRef.current = null;
    setIsDragging(false);
    setApplying(false);
    onClose();
  };

  const resetTask = () => {
    taskRef.current = null;
    setResult(null);
    setScenarioResult(null);
    setError(null);
  };

  const handleSourceChange = (nextSource: string) => {
    setSource(nextSource);
    setFileName(null);
    setFileNotice(null);
    resetTask();
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!isTextDnaTextFile(file)) {
      setError("Выберите файл с расширением .txt или .md.");
      setFileNotice(null);
      return;
    }

    const readToken = ++fileReadTokenRef.current;
    setError(null);
    setFileNotice(null);
    try {
      const text = await readTextDnaFile(file);
      if (readToken !== fileReadTokenRef.current) return;
      if (!text.trim()) {
        setError("Файл пуст. Текущий исходный текст не изменён.");
        return;
      }
      const replacesExisting = source.trim().length > 0;
      setSource(text);
      setFileName(file.name);
      setFileNotice(
        replacesExisting
          ? `Текущий текст заменён содержимым «${file.name}».`
          : `Загружен файл «${file.name}».`
      );
      resetTask();
    } catch (cause) {
      if (readToken !== fileReadTokenRef.current) return;
      setError(cause instanceof Error ? cause.message : "Не удалось прочитать текстовый файл.");
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const files = event.dataTransfer.files;
    if (files.length !== 1) {
      setError("Перетащите один файл .txt или .md за раз. Текущий текст не изменён.");
      return;
    }
    void handleFile(files[0]);
  };

  const handleGenerate = async () => {
    if (operationRef.current || !source.trim()) return;
    operationRef.current = true;
    const token = ++tokenRef.current;
    fileReadTokenRef.current += 1;
    const controller = new AbortController();
    abortRef.current = controller;
    const task = deep ? undefined : isTextDnaTaskCompatible(taskRef.current, source, mode)
      ? taskRef.current : createTextDnaTask(source, mode);
    taskRef.current = task ?? null;
    setError(null);
    setProgress(null);
    setStep("working");
    setWorkingLabel(
      task?.payload
        ? "Показываем уже проверенный результат…"
        : "Отправляем полный исходник одним запросом…"
    );

    try {
      const apiConfig = await getApiConfig();
      controller.signal.throwIfAborted();
      if (!apiConfig || (!apiConfig.apiKey && !isLocalEndpoint(apiConfig.baseUrl))) {
        throw new Error("Не указан API-ключ в Настройках приложения.");
      }

      if (deep) {
        const extracted = await importStoryV2(apiConfig, source, {
          filename: fileName ?? undefined,
          signal: controller.signal,
          onProgress: (next) => {
            if (token === tokenRef.current) setProgress(next);
          },
        });
        if (token !== tokenRef.current) return;
        setScenarioResult(extracted);
        setStep("preview");
        return;
      }

      const extracted = await extractTextDna(apiConfig, source, mode, { task, signal: controller.signal });
      if (token !== tokenRef.current) return;

      if (mysteryMode && onApply) {
        setApplying(true);
        await onApply(extracted, true);
        if (token === tokenRef.current) onClose();
      } else {
        setResult(extracted);
        setStep("preview");
      }
    } catch (cause) {
      if (token !== tokenRef.current) return;
      setError(cause instanceof Error ? cause.message : "Не удалось обработать исходный текст.");
      setStep("input");
      setResult(null);
    } finally {
      if (token === tokenRef.current) {
        abortRef.current = null;
        operationRef.current = false;
        setApplying(false);
      }
    }
  };

  const handleApplyPreview = async () => {
    if ((!scenarioResult && (!result || !onApply)) || operationRef.current || avatarBusy) return;
    operationRef.current = true;
    setApplying(true);
    setError(null);
    try {
      if (scenarioResult) {
        const session = await saveAndStartScenario(scenarioResult.scenario, mysteryMode, { showInChatList });
        onOpenSession(session.id);
      } else if (result && onApply) {
        await onApply(result, false);
      }
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить импортированный результат.");
    } finally {
      operationRef.current = false;
      setApplying(false);
    }
  };

  const handleScenarioAvatar = async (index: number, file: File) => {
    if (!scenarioResult || operationRef.current) return;
    operationRef.current = true;
    setAvatarBusy(true);
    setError(null);
    const token = tokenRef.current;
    const key = scenarioResult.scenario.cast[index].key;
    try {
      const avatarUrl = await prepareImageFile(file, AVATAR_OPTIONS);
      if (token !== tokenRef.current) return;
      setScenarioResult((previous) => previous && ({
        ...previous,
        scenario: {
          ...previous.scenario,
          cast: previous.scenario.cast.map((member) => member.key === key
            ? { ...member, character: { ...member.character, avatarUrl } } : member),
        },
      }));
    } catch (cause) {
      if (token === tokenRef.current) setError(cause instanceof Error ? cause.message : "Не удалось загрузить аватар.");
    } finally {
      if (token === tokenRef.current) {
        operationRef.current = false;
        setAvatarBusy(false);
      }
    }
  };

  const handleScenarioDisplayName = (index: number, value: string) => {
    const displayName = normalizeCharacterDisplayName(value);
    setScenarioResult((previous) => previous && ({
      ...previous,
      scenario: {
        ...previous.scenario,
        cast: previous.scenario.cast.map((member, memberIndex) => memberIndex === index
          ? { ...member, character: { ...member.character, displayName } } : member),
      },
    }));
  };

  const goToInput = () => {
    if (operationRef.current) return;
    setResult(null);
    setScenarioResult(null);
    setError(null);
    setStep("input");
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      variant="fullscreen"
      size="lg"
      title={step === "preview"
        ? deep && mysteryMode ? "Слепое превью" : "Проверка перед созданием"
        : deep ? "Глубокий импорт сценария" : "Создать из текста"}
      footer={
        step === "input" ? (
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={!source.trim() || operationRef.current}
            className="btn btn--primary min-h-12 w-full"
          >
            Извлечь и подготовить
          </button>
        ) : step === "working" ? (
          <button type="button" className="btn btn--secondary min-h-11 w-full" disabled={applying} onClick={cancelExtraction}>
            Отменить обработку
          </button>
        ) : step === "preview" && (result || scenarioResult) ? (
          <div className="flex gap-2.5">
            <button type="button" onClick={goToInput} disabled={applying || avatarBusy} className="btn btn--secondary min-h-12">
              <ArrowLeft size={16} aria-hidden="true" />
              К тексту
            </button>
            <button
              type="button"
              onClick={() => void handleApplyPreview()}
              disabled={applying || avatarBusy}
              className="btn btn--primary min-h-12 flex-1"
            >
              {applying && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
              {applying ? "Создаём…" : deep
                ? mysteryMode ? "Сохранить и начать вслепую" : "Сохранить и начать"
                : "Создать и открыть чат"}
            </button>
          </div>
        ) : undefined
      }
    >
      {step === "input" && (
        <div className="space-y-5">
          {!deepOnly && (
            <div role="radiogroup" aria-label="Режим импорта" className="grid grid-cols-2 gap-2.5">
              <ModeCard selected={!deep} title="Быстрый импорт" description="Карточка и готовая ветка"
                onClick={() => {
                  if (deep) resetTask();
                  setDeep(false);
                }} />
              <ModeCard selected={deep} title="Глубокий сценарий" description="Мир, персонажи, секреты и новые прохождения"
                onClick={() => {
                  if (!deep) {
                    resetTask();
                    if (deepMystery) setSourceVisible(false);
                  }
                  setDeep(true);
                }} />
            </div>
          )}
          {!deep && <div role="radiogroup" aria-label="Что создаём" className="grid grid-cols-2 gap-2.5">
            <ModeCard
              selected={mode === "single"}
              title="Один персонаж"
              description="Полная карточка и новая личная сцена"
              onClick={() => {
                if (mode !== "single") resetTask();
                setMode("single");
              }}
            />
            <ModeCard
              selected={mode === "group"}
              title="Групповая сцена"
              description="2–4 участника, общая сцена и отношения"
              onClick={() => {
                if (mode !== "group") resetTask();
                setMode("group");
              }}
            />
          </div>}

          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={cn("space-y-2 rounded-2xl transition-colors", isDragging && "bg-accent/10 ring-2 ring-accent")}
          >
            <div className="flex items-center gap-2 px-1">
              <label htmlFor={sourceId} className="flex-1 text-[13px] font-semibold text-zinc-300">
                Исходный текст
              </label>
              <span className="text-xs tabular-nums text-content-muted">
                {source.length.toLocaleString("ru-RU")} символов
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = toggleTextDnaSourceVisibility({ source, visible: sourceVisible });
                  setSource(next.source);
                  setSourceVisible(next.visible);
                  setError(null);
                }}
                aria-pressed={!sourceVisible}
                aria-label={sourceVisible ? "Скрыть текст" : "Показать текст"}
                title={sourceVisible ? "Скрыть текст" : "Показать текст"}
                className="btn btn--ghost btn--round h-9 min-h-9 w-9 -mr-1.5"
              >
                {sourceVisible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>

            <div className="relative">
              <textarea
                id={sourceId}
                value={source}
                onChange={(event) => handleSourceChange(event.target.value)}
                placeholder="Вставьте сюда полный текст внешней LLM…"
                spellCheck={false}
                aria-label={sourceVisible ? "Исходный материал" : "Скрытый исходный материал"}
                className={cn(
                  "input-field min-h-[40vh] resize-y text-sm leading-relaxed [overflow-wrap:anywhere]",
                  !sourceVisible &&
                    "text-transparent caret-accent selection:bg-accent/30 selection:text-transparent placeholder:text-transparent"
                )}
              />
              {!sourceVisible && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
                  <p className="max-w-md text-sm leading-relaxed text-content-muted">
                    Исходник скрыт визуально, но сохранён без изменений: {source.length.toLocaleString("ru-RU")} символов.
                    Вставка, правка, загрузка файла и запуск работают и так.
                  </p>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                void handleFile(file);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-white/20 text-sm font-semibold text-zinc-300 transition-colors hover:bg-white/[0.04]"
            >
              <Upload size={17} aria-hidden="true" />
              Загрузить .txt или .md
            </button>
            <p className="px-1 text-xs text-content-muted">
              Текст и переносы строк сохраняются. Можно перетащить один файл .txt или .md.
              {fileName ? ` · ${fileName}` : ""}
            </p>
            {fileNotice && <p className="px-1 text-xs text-success">{fileNotice}</p>}
          </div>

          <MysteryModeToggle enabled={mysteryMode} blindPreview={deep} onChange={(enabled) => {
            if (deep) setDeepMystery(enabled);
            else setQuickMystery(enabled);
            if (deep && enabled) setSourceVisible(false);
          }} />

          {error && <ErrorBanner message={error} />}
        </div>
      )}

      {step === "working" && (
        <div className="flex min-h-[46vh] flex-col items-center justify-center gap-4 py-12 text-center">
          <Loader2 size={35} className="animate-spin text-accent" aria-hidden="true" />
          <p role="status" className="text-base font-semibold text-zinc-100">{deep ? progress?.label ?? "Подготовка исходника" : workingLabel}</p>
          {progress && <progress className="w-full max-w-xs accent-accent" aria-label="Этап импорта"
            max={progress.totalSteps} value={progress.step + 1} />}
          <p className="text-xs text-content-muted">{source.length.toLocaleString("ru-RU")} символов</p>
        </div>
      )}

      {step === "preview" && scenarioResult && scenarioPreview && (
        <div className="space-y-5">
          {!mysteryMode && <h2 className="text-lg font-semibold text-content">{scenarioPreview.title}</h2>}
          {scenarioPreview.safeSummary && (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-content-secondary">{scenarioPreview.safeSummary}</p>
          )}
          <ScenarioCoverage counts={scenarioPreview.counts} />
          <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-surface-2/50 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p id={chatListLabel} className="text-sm font-medium text-content">Добавить во вкладку «Чаты»</p>
              <p id={chatListDescription} className="text-xs text-content-muted">Прохождение всегда можно открыть из карточки сценария.</p>
            </div>
            <Switch
              checked={showInChatList}
              onChange={setShowInChatList}
              disabled={applying}
              labelledBy={chatListLabel}
              describedBy={chatListDescription}
            />
          </div>
          <ScenarioCast cast={scenarioPreview.cast} disabled={applying || avatarBusy}
            onDisplayNameChange={handleScenarioDisplayName}
            onAvatarFile={(index, file) => void handleScenarioAvatar(index, file)} />
          {!mysteryMode && scenarioResult.coverage.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-warning">
              {scenarioResult.coverage.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          {error && <ErrorBanner message={error} />}
        </div>
      )}

      {step === "preview" && result && (
        <div className="space-y-5">
          <div role="status" className="flex items-start gap-2 rounded-xl bg-success/[0.08] px-3 py-2.5 text-[13px] leading-snug text-[#a7f3d0]">
            <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Данные извлечены, но ещё не сохранены. Проверьте их перед созданием.
              <span className="block text-xs text-content-muted">
                {result.sourceLength.toLocaleString("ru-RU")} символов · полный источник
                {result.corrected ? " · ответ модели исправлен техническим повтором" : ""}
              </span>
            </span>
          </div>

          {result.prepared.mode === "single" ? (
            <SinglePreview prepared={result.prepared} />
          ) : (
            <GroupPreview prepared={result.prepared} />
          )}

          {error && <ErrorBanner message={error} />}

          <button type="button" onClick={goToInput} disabled={applying} className="btn btn--ghost w-full">
            <RotateCcw size={16} aria-hidden="true" />
            Обработать снова
          </button>
        </div>
      )}
    </Modal>
  );
}

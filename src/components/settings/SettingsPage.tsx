import {
  AlertCircle,
  Bookmark,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  DownloadCloud,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  sanitizeBaseUrl,
  testConnection,
  type ConnectionTestResult,
} from "../../services/apiClient";
import {
  getApiConfig,
  setApiConfig,
  getApiPresets,
  saveApiPreset,
  deleteApiPreset,
  exportBackup,
  importBackup,
  wipeAllData,
  type BackupBundle,
} from "../../db";
import type {
  ApiConfig,
  ApiPreset,
  ThinkingMode,
} from "../../types";
import { fetchAvailableModels, isLocalEndpoint, isOllamaEndpoint } from "../../services/apiClient";
import {
  formatBytes,
  getStorageStatus,
  requestPersistentStorage,
  type StorageStatus,
} from "../../services/storage";
import { APP_CODENAME, APP_VERSION } from "../../appInfo";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { SegmentedControl } from "../common/SegmentedControl";
import {
  RangeField,
  SettingsGroup,
  SettingsLinkRow,
  SettingsSubHeader,
  SettingsSwitchRow,
  formatDecimal,
} from "./SettingsParts";
import { PromptDialog } from "../common/PromptDialog";
import {
  decryptSecrets,
  isEncryptedSecrets,
  type BackupSecrets,
} from "../../utils/backupCrypto";
import { cn } from "../../utils/cn";
import { copyTextToClipboard } from "../../utils/clipboard";

/**
 * Команда запуска Ollama с разрешением CORS для командной строки Windows.
 * Показывается в настройках локального подключения и копируется в один клик.
 */
const OLLAMA_CORS_COMMAND = "set OLLAMA_ORIGINS=*\n\nollama serve";

interface SettingsPageProps {
  initialTab?: "api" | "backup";
}

const TEMPLATE_PRESETS: {
  label: string;
  baseUrl: string;
  mode: ApiConfig["mode"];
}[] = [
  {
    label: "Ollama (локально)",
    baseUrl: "http://localhost:11434",
    mode: "openai",
  },
  {
    label: "LM Studio (локально)",
    baseUrl: "http://localhost:1234/v1",
    mode: "openai",
  },
  {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    mode: "openai",
  },
  {
    // Работает из России без VPN; при CORS запрос идёт через прокси
    // /api/llm-proxy (edge-функция Netlify или dev-мидлвара).
    label: "RU OpenRouter",
    baseUrl: "https://api.ru-openrouter.ru/v1",
    mode: "openai",
  },
  {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    mode: "openai",
  },
  {
    label: "Google Gemini",
    baseUrl: "",
    mode: "gemini",
  },
];

const THINKING_OPTIONS: {
  value: ThinkingMode;
  label: string;
  desc: string;
}[] = [
  {
    value: "OFF",
    label: "Мгновенный — без размышлений",
    desc: "Запрашивает отключение размышлений.",
  },
  {
    value: "LOW",
    label: "Быстрый (LOW)",
    desc: "Минимальный анализ ситуации и быстрый ответ.",
  },
  {
    value: "MEDIUM",
    label: "Баланс (MEDIUM)",
    desc: "Взвешенный сюжет и эмоции.",
  },
  {
    value: "HIGH",
    label: "Глубокий (HIGH)",
    desc: "Высокий уровень размышлений для анализа контекста.",
  },
  {
    value: "AUTO",
    label: "Авто — по умолчанию",
    desc: "Стандартное поведение провайдера без переопределения.",
  },
];

const CTX_OPTIONS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];

function SearchableModelSelect({
  models,
  value,
  onChange,
  placeholder = "Выберите модель...",
}: {
  models: string[];
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent | TouchEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("touchstart", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isOpen]);

  const allModels = useMemo(() => {
    if (value && !models.includes(value)) {
      return [value, ...models];
    }
    return models;
  }, [models, value]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter((m) => m.toLowerCase().includes(q));
  }, [allModels, search]);

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="input-field flex w-full items-center justify-between gap-2 text-left text-sm font-mono transition-colors hover:border-accent/40"
      >
        <span className="truncate text-zinc-100">
          {value || placeholder}
        </span>
        <ChevronDown
          size={16}
          className={cn(
            "shrink-0 text-content-muted transition-transform duration-200",
            isOpen && "rotate-180 text-accent"
          )}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 flex max-h-80 flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#141824] shadow-2xl backdrop-blur-2xl">
          <div className="relative border-b border-white/[0.08] p-2.5">
            <Search
              size={15}
              className="absolute left-5 top-1/2 -translate-y-1/2 text-content-muted"
            />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск модели (например, claude, flash, qwen)..."
              className="w-full rounded-xl border border-white/[0.08] bg-black/50 py-2 pl-9 pr-8 text-xs text-zinc-100 placeholder:text-content-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-content-muted hover:text-zinc-200"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between border-b border-white/[0.04] bg-white/[0.02] px-3.5 py-1.5 text-[10px] text-content-muted">
            <span>
              Найдено: {filtered.length} из {allModels.length}
            </span>
            {value && (
              <span className="truncate max-w-[180px]">
                Текущая: {value}
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 overscroll-contain">
            {filtered.length > 0 ? (
              filtered.map((m) => {
                const isSelected = m === value;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      onChange(m);
                      setIsOpen(false);
                      setSearch("");
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-mono transition-all",
                      isSelected
                        ? "bg-accent/20 text-accent font-semibold"
                        : "text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100"
                    )}
                  >
                    <span className="truncate">{m}</span>
                    {isSelected && <Check size={14} className="shrink-0 text-accent" />}
                  </button>
                );
              })
            ) : (
              <div className="py-6 text-center text-xs text-content-muted">
                Ничего не найдено по запросу «{search}»
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type SettingsScreen = "list" | "connection" | "presets" | "context" | "sampling" | "backup";

/** Хост адреса для коротких подписей: «openrouter.ai». */
function hostOf(url: string): string {
  try {
    return new URL(sanitizeBaseUrl(url)).host || url;
  } catch {
    return url;
  }
}

export function SettingsPage({ initialTab = "api" }: SettingsPageProps) {
  const [screen, setScreen] = useState<SettingsScreen>(
    initialTab === "backup" ? "backup" : "list"
  );
  /** Есть правки подключения, ещё не записанные кнопкой «Сохранить». */
  const [dirty, setDirty] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);

  const [api, setApi] = useState<ApiConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [presets, setPresets] = useState<ApiPreset[]>([]);
  const [presetInputOpen, setPresetInputOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [presetToast, setPresetToast] = useState<string | null>(null);
  const [ollamaCopied, setOllamaCopied] = useState(false);

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [connectionTest, setConnectionTest] = useState<ConnectionTestResult | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const connectionTestAbortRef = useRef<AbortController | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState<"export" | "import" | "wipe" | null>(null);
  const [backupStatus, setBackupStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [pendingPreset, setPendingPreset] = useState<ApiPreset | null>(null);
  const [pendingImport, setPendingImport] = useState<BackupBundle | null>(null);
  // Расшифрованные ключи из файла: применяются вместе с подтверждённым импортом.
  const [pendingSecrets, setPendingSecrets] = useState<BackupSecrets | null>(null);
  const [exportPasswordOpen, setExportPasswordOpen] = useState(false);
  // Файл с зашифрованными ключами ждёт пароль.
  const [passwordBundle, setPasswordBundle] = useState<BackupBundle | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);

  const id = useId();
  const mountedRef = useRef(false);
  const apiRevisionRef = useRef(0);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ollamaCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;

    Promise.all([getApiConfig(), getApiPresets()])
      .then(([loadedApi, loadedPresets]) => {
        if (!active) return;

        // Раньше адрес мог сохраниться с markdown-обёрткой: чиним на месте,
        // чтобы в поле настроек не висел мусорный адрес.
        const cleanBaseUrl = sanitizeBaseUrl(loadedApi.baseUrl);
        const normalized =
          cleanBaseUrl === loadedApi.baseUrl
            ? loadedApi
            : { ...loadedApi, baseUrl: cleanBaseUrl };

        setApi(normalized);
        if (normalized !== loadedApi) void setApiConfig(normalized).catch(() => {});
        setPresets(loadedPresets);
      })
      .catch((cause) => {
        if (!active) return;
        setLoadError(
          cause instanceof Error ? cause.message : "Не удалось прочитать настройки."
        );
      });

    return () => {
      active = false;
      mountedRef.current = false;
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (ollamaCopyTimerRef.current) clearTimeout(ollamaCopyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (screen !== "backup") return;

    let active = true;

    getStorageStatus()
      .then((status) => {
        if (active) setStorage(status);
      })
      .catch(() => {
        if (active) setStorage(null);
      });

    return () => {
      active = false;
    };
  }, [screen, backupBusy]);

  const handleProtectStorage = async () => {
    if (storageBusy) return;
    setStorageBusy(true);

    try {
      await requestPersistentStorage();
      const status = await getStorageStatus();
      if (mountedRef.current) setStorage(status);
    } finally {
      if (mountedRef.current) setStorageBusy(false);
    }
  };

  const triggerPresetToast = (msg: string) => {
    setPresetToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setPresetToast(null);
    }, 2500);
  };

  /** Копирует команду запуска Ollama с CORS одним нажатием. */
  const handleCopyOllamaCommand = async () => {
    try {
      await copyTextToClipboard(OLLAMA_CORS_COMMAND);
      if (!mountedRef.current) return;

      setOllamaCopied(true);
      if (ollamaCopyTimerRef.current) clearTimeout(ollamaCopyTimerRef.current);
      ollamaCopyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setOllamaCopied(false);
      }, 2000);
    } catch {
      // Копирование не критично: команду видно на экране и можно выделить вручную.
    }
  };

  const updateApi = (patch: Partial<ApiConfig>, resetModelList = false) => {
    apiRevisionRef.current += 1;
    setSaved(false);
    setSaveError(null);
    setDirty(true);
    setApi((curr) => (curr ? { ...curr, ...patch } : curr));

    if (resetModelList) {
      setAvailableModels([]);
      setModelError(null);
    }
  };

  const resetSamplingDefaults = () => {
    updateApi({
      temperature: 0.9,
      maxTokens: 4096,
      topP: 0.9,
      topK: 40,
      presencePenalty: 0.0,
      frequencyPenalty: 0.0,
    });
    triggerPresetToast("Параметры сброшены на рекомендованные!");
  };

  const isLocal = isLocalEndpoint(api?.baseUrl);

  const handleCreatePreset = async () => {
    if (!api || !newPresetName.trim()) return;
    try {
      const created = await saveApiPreset(newPresetName.trim(), api);
      setPresets((prev) => [created, ...prev]);
      setNewPresetName("");
      setPresetInputOpen(false);
      triggerPresetToast(`Пресет «${created.name}» сохранён!`);
    } catch {
      triggerPresetToast("Ошибка сохранения пресета.");
    }
  };

  const handleLoadPreset = (preset: ApiPreset) => {
    updateApi({ ...preset.config }, true);
    triggerPresetToast(`Загружен пресет: «${preset.name}»`);
  };

  const handleDeletePreset = async (presetId: string) => {
    try {
      await deleteApiPreset(presetId);
      setPresets((prev) => prev.filter((p) => p.id !== presetId));
      triggerPresetToast("Пресет удалён.");
    } catch {
      triggerPresetToast("Ошибка при удалении.");
    }
  };

  const handleFetchModels = async () => {
    if (!api || loadingModels) return;
    const requestApi = api;
    const rev = apiRevisionRef.current;

    setLoadingModels(true);
    setModelError(null);

    try {
      const list = await fetchAvailableModels(requestApi);
      if (!mountedRef.current || rev !== apiRevisionRef.current) return;

      if (list.length === 0) {
        setModelError("Список моделей пуст. Убедитесь в корректности URL и ключа.");
      } else {
        setAvailableModels(list);
        if (!requestApi.model && list[0]) {
          updateApi({ model: list[0] });
        }
      }
    } catch (cause) {
      if (mountedRef.current && rev === apiRevisionRef.current) {
        setModelError(
          cause instanceof Error ? cause.message : "Не удалось загрузить список моделей."
        );
      }
    } finally {
      if (mountedRef.current) setLoadingModels(false);
    }
  };

  /**
   * Проверка соединения: короткий запрос к модели. Пока запрос идёт, кнопка
   * превращается в «Отменить» — на медленных провайдерах это важнее, чем
   * таймаут, который мог бы обрывать долгие размышления.
   */
  const handleTestConnection = async () => {
    if (!api) return;

    if (testingConnection) {
      connectionTestAbortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    connectionTestAbortRef.current = controller;
    setTestingConnection(true);
    setConnectionTest(null);

    const result = await testConnection(api, controller.signal);

    if (!mountedRef.current) return;

    connectionTestAbortRef.current = null;
    setTestingConnection(false);
    setConnectionTest(result);
  };

  const saveApi = async () => {
    if (!api || saving) return;
    // Правки, сделанные во время записи, остаются несохранёнными.
    const revision = apiRevisionRef.current;
    setSaving(true);
    setSaved(false);
    setSaveError(null);

    try {
      await setApiConfig(api);
      if (mountedRef.current) {
        if (revision === apiRevisionRef.current) setDirty(false);
        setSaved(true);
        savedTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setSaved(false);
        }, 2000);
      }
    } catch (cause) {
      if (mountedRef.current) {
        setSaveError(
          cause instanceof Error ? cause.message : "Не удалось сохранить настройки API."
        );
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleExport = async (passphrase: string) => {
    if (backupBusy) return;
    setBackupBusy("export");
    setBackupStatus(null);
    let objectUrl: string | null = null;

    try {
      const bundle = await exportBackup({ passphrase });
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: "application/json",
      });
      objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `nocturne-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();

      setBackupStatus({
        type: "success",
        text: passphrase
          ? "Копия загружена. API-ключи зашифрованы вашим паролем — без него их не восстановить."
          : "Копия загружена. API-ключи в неё не попали: после восстановления введите их заново.",
      });
    } catch (cause) {
      setBackupStatus({
        type: "error",
        text: cause instanceof Error ? cause.message : "Ошибка при экспорте бэкапа.",
      });
    } finally {
      // Браузеру нужно время начать скачивание: мгновенный revoke обрывает его
      // на больших файлах (Safari).
      if (objectUrl) {
        const urlToRevoke = objectUrl;
        window.setTimeout(() => URL.revokeObjectURL(urlToRevoke), 60_000);
      }
      setBackupBusy(null);
    }
  };

  /** Читает файл бэкапа и передаёт его в диалог подтверждения. */
  const handleImport = async (file: File) => {
    if (backupBusy) return;
    setBackupBusy("import");
    setBackupStatus(null);

    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as BackupBundle;

      if (!bundle || typeof bundle !== "object") {
        throw new Error("Файл не является корректным JSON-документом.");
      }

      setPendingSecrets(null);
      if (isEncryptedSecrets(bundle.secrets)) {
        // Сначала пароль: ключи расшифровываются до подтверждения импорта.
        setPasswordBundle(bundle);
      } else {
        setPendingImport(bundle);
      }
    } catch (cause) {
      setBackupStatus({
        type: "error",
        text: cause instanceof Error ? cause.message : "Не удалось прочитать файл бэкапа.",
      });
    } finally {
      setBackupBusy(null);
    }
  };

  /** Применяет подтверждённый импорт: база перезаписывается целиком. */
  const applyImport = async (bundle: BackupBundle, secrets?: BackupSecrets | null) => {
    setBackupBusy("import");
    setBackupStatus(null);

    try {
      await importBackup(bundle, { secrets: secrets ?? undefined });
      setBackupStatus({
        type: "success",
        text: "Данные успешно восстановлены. Перезагрузка приложения…",
      });

      // Даём статусу отрисоваться и перезапускаем приложение.
      window.setTimeout(() => {
        window.location.reload();
      }, 1000);
    } catch (cause) {
      setBackupStatus({
        type: "error",
        text: cause instanceof Error ? cause.message : "Не удалось восстановить базу.",
      });
      setBackupBusy(null);
    }
  };

  const handleWipe = async () => {
    if (backupBusy) return;

    setBackupBusy("wipe");
    try {
      await wipeAllData();
      window.location.reload();
    } catch (cause) {
      setBackupStatus({
        type: "error",
        text: cause instanceof Error ? cause.message : "Не удалось удалить данные.",
      });
      setBackupBusy(null);
    }
  };

  const openScreen = (next: SettingsScreen) => {
    setScreen(next);
    // Подэкран открывается с начала, а не с позиции прокрутки списка.
    document.querySelector("main")?.scrollTo({ top: 0 });
  };
  const backToList = () => openScreen("list");

  const providerLabel = !api
    ? ""
    : api.mode === "gemini"
      ? "Google Gemini"
      : TEMPLATE_PRESETS.find(
          (preset) =>
            preset.mode === "openai" &&
            preset.baseUrl &&
            sanitizeBaseUrl(api.baseUrl).replace(/\/+$/, "") === preset.baseUrl
        )?.label.replace(/ \(локально\)$/, "") ?? hostOf(api.baseUrl);

  const keyStatus = isLocal ? "Не нужен" : api?.apiKey.trim() ? "Сохранён" : "Не указан";

  const testButton = (
    <button
      type="button"
      onClick={() => void handleTestConnection()}
      className={cn("btn btn--sm shrink-0", testingConnection ? "btn--danger" : "btn--secondary")}
    >
      {testingConnection ? (
        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
      ) : (
        <PlugZap size={14} aria-hidden="true" />
      )}
      <span>{testingConnection ? "Отменить" : "Проверить"}</span>
    </button>
  );

  const connectionResult = connectionTest && (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] leading-relaxed",
        connectionTest.ok
          ? "bg-success/[0.08] text-[#a7f3d0]"
          : connectionTest.cancelled
            ? "bg-white/[0.04] text-content-muted"
            : "bg-danger/[0.08] text-danger"
      )}
    >
      {connectionTest.ok ? (
        <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {connectionTest.ok
          ? `Связь есть: «${connectionTest.model}» ответила за ${(connectionTest.ms / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} с.`
          : connectionTest.cancelled
            ? connectionTest.message
            : `Не удалось получить ответ от «${connectionTest.model}».`}
        {!connectionTest.cancelled && (
          <span className="mt-0.5 block font-medium">{connectionTest.message}</span>
        )}
      </span>
    </div>
  );

  // Несохранённые правки подключения: кнопка прилипает над нижним меню.
  const saveBar = api && (dirty || saved || saveError) && screen !== "backup" && (
    <div className="sticky bottom-[calc(88px+env(safe-area-inset-bottom))] z-10 mt-6 lg:bottom-4">
      {saveError && (
        <div role="alert" className="mb-2 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
          <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
          <span>{saveError}</span>
        </div>
      )}
      <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-panel/95 px-4 py-3 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.7)] backdrop-blur-xl">
        <span className="min-w-0 flex-1 text-[13px] text-content-secondary">
          {saved && !dirty ? "Настройки сохранены" : "Есть несохранённые изменения"}
        </span>
        <button
          type="button"
          onClick={() => void saveApi()}
          disabled={saving || (!dirty && saved)}
          className="btn btn--primary"
        >
          {saving ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : saved && !dirty ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <Save size={16} aria-hidden="true" />
          )}
          <span>Сохранить</span>
        </button>
      </div>
    </div>
  );

  const loading = !api && !loadError;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-6 pt-[env(safe-area-inset-top)] lg:pt-7">
      {loadError && (
        <div
          role="alert"
          className="my-4 flex items-start gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger"
        >
          <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {loading && (
        <div role="status" className="flex items-center gap-2 py-10 text-sm text-content-secondary">
          <Loader2 size={18} className="animate-spin text-accent" aria-hidden="true" />
          <span>Загрузка настроек…</span>
        </div>
      )}

      {/* ===================== ГЛАВНЫЙ СПИСОК ===================== */}
      {api && screen === "list" && (
        <div className="space-y-6">
          <div className="flex h-14 items-center">
            <h1 className="text-[26px] font-bold tracking-tight text-content">Настройки</h1>
          </div>

          <div
            className={cn(
              "-mt-2 space-y-2.5 rounded-[18px] border p-3.5",
              connectionTest && !connectionTest.ok && !connectionTest.cancelled
                ? "border-danger/30 bg-danger/[0.05]"
                : "border-success/25 bg-success/[0.06]"
            )}
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={cn(
                  "h-2.5 w-2.5 shrink-0 rounded-full",
                  connectionTest && !connectionTest.ok && !connectionTest.cancelled
                    ? "bg-danger"
                    : "bg-delta-up shadow-[0_0_10px_rgba(110,231,183,0.7)]"
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-content">
                  {providerLabel || "Подключение"} · {api.model || "модель не выбрана"}
                </p>
                <p className="text-xs text-content-secondary">
                  Проверка — короткий запрос тем же путём, что и чат
                </p>
              </div>
              {testButton}
            </div>
            {connectionResult}
          </div>

          <SettingsGroup title="Подключение к модели">
            <SettingsLinkRow label="Провайдер" value={providerLabel} onClick={() => openScreen("connection")} />
            {api.mode === "openai" && (
              <SettingsLinkRow label="Адрес API" value={hostOf(api.baseUrl)} onClick={() => openScreen("connection")} />
            )}
            <SettingsLinkRow
              label="API-ключ"
              value={keyStatus}
              tone={keyStatus === "Не указан" ? "warning" : "default"}
              onClick={() => openScreen("connection")}
            />
            <SettingsLinkRow
              label="Модель"
              value={api.model || "Не выбрана"}
              onClick={() => openScreen("connection")}
            />
            <SettingsLinkRow
              label="Пресеты подключений"
              value={presets.length > 0 ? `${presets.length} сохранено` : "Нет"}
              onClick={() => openScreen("presets")}
            />
          </SettingsGroup>

          <SettingsGroup title="Генерация">
            <SettingsSwitchRow
              label="Печатать ответ сразу"
              hint="Текст появляется по мере генерации"
              checked={api.streamEnabled !== false}
              onChange={(next) => updateApi({ streamEnabled: next, localStreamEnabled: next })}
            />
            <SettingsSwitchRow
              label="Экономия токенов"
              hint="Ступенчатое окно сохраняет начало истории для кэша провайдера"
              checked={api.steppedContextEnabled !== false}
              onChange={(next) => updateApi({ steppedContextEnabled: next })}
            />
            {api.mode === "openai" && !isOllamaEndpoint(api.baseUrl) && (
              <SettingsSwitchRow
                label="Явные точки кэширования (OpenRouter / polza.ai для Gemini)"
                hint="Добавляет точки в system и историю. При отклонении параметров запрос автоматически повторится в обычном формате."
                checked={api.explicitCacheControl === true}
                onChange={(next) => updateApi({ explicitCacheControl: next })}
              />
            )}
            <SettingsLinkRow
              label="Контекст и размышления"
              hint="Сколько истории уходит в запрос, режим размышлений"
              value={`${api.contextWindow} сообщ.`}
              onClick={() => openScreen("context")}
            />
            <SettingsLinkRow
              label="Сэмплинг"
              hint="Температура, длина ответа, штрафы"
              value={`${formatDecimal(api.temperature)} · ${(api.maxTokens ?? 4096).toLocaleString("ru-RU")} ток.`}
              onClick={() => openScreen("sampling")}
            />
          </SettingsGroup>

          <SettingsGroup title="Данные">
            <SettingsLinkRow
              label="Резервная копия"
              hint="Скачать или восстановить, ключи шифруются паролем"
              onClick={() => openScreen("backup")}
            />
            <SettingsLinkRow
              label="Хранилище"
              hint="Сколько занято, защита от очистки"
              onClick={() => openScreen("backup")}
            />
            <SettingsLinkRow label="Стереть все данные" tone="danger" onClick={() => openScreen("backup")} />
          </SettingsGroup>

          <p className="text-center text-xs text-content-muted">
            NOCTURNE {APP_VERSION} · {APP_CODENAME} · всё хранится только на этом устройстве
          </p>
        </div>
      )}

      {/* ===================== ПОДКЛЮЧЕНИЕ ===================== */}
      {api && screen === "connection" && (
        <div className="space-y-6">
          <SettingsSubHeader title="Подключение к модели" onBack={backToList} />

          <section className="space-y-2">
            <h2 className="section-label ml-1">Провайдер</h2>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Шаблон провайдера">
              {TEMPLATE_PRESETS.map((preset) => {
                const selected =
                  preset.mode === "gemini"
                    ? api.mode === "gemini"
                    : api.mode === "openai" &&
                      sanitizeBaseUrl(api.baseUrl).replace(/\/+$/, "") === preset.baseUrl;
                return (
                  <button
                    type="button"
                    key={preset.label}
                    aria-pressed={selected}
                    onClick={() => {
                      const isPresetLocal = isLocalEndpoint(preset.baseUrl);
                      updateApi(
                        {
                          mode: preset.mode,
                          baseUrl: preset.baseUrl,
                          apiKey: isPresetLocal ? "" : api.apiKey,
                        },
                        true
                      );
                    }}
                    className="chip chip--lg"
                  >
                    {preset.label.replace(/ \(локально\)$/, "")}
                  </button>
                );
              })}
            </div>
            <p className="ml-1 text-xs leading-snug text-content-muted">
              Шаблон заполняет адрес и формат. Ключ и модель остаются вашими.
            </p>
          </section>

          {isLocal && (
            <section className="space-y-2 rounded-2xl border border-glass-border bg-white/[0.04] p-3.5 text-[13px] leading-relaxed text-zinc-300">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold text-accent-soft-text">
                  <Server size={15} aria-hidden="true" />
                  <span>Локальная модель: ключ не нужен</span>
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyOllamaCommand()}
                  className="btn btn--secondary btn--sm"
                >
                  {ollamaCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  <span>{ollamaCopied ? "Скопировано" : "Копировать"}</span>
                </button>
              </div>
              <p>
                Если список моделей не загружается из-за ошибки сети, запустите Ollama с разрешением CORS:
              </p>
              <pre className="overflow-x-auto rounded-xl bg-black/50 p-2.5 font-mono text-xs text-zinc-200">
                {OLLAMA_CORS_COMMAND}
              </pre>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="section-label ml-1">Формат запроса</h2>
            <SegmentedControl
              label="Формат запроса"
              stretch
              value={api.mode}
              onChange={(mode) => updateApi({ mode }, true)}
              options={[
                { value: "openai", label: "OpenAI-совместимый" },
                { value: "gemini", label: "Google Gemini" },
              ]}
            />
          </section>

          <section className="space-y-3">
            <h2 className="section-label ml-1">Доступ</h2>
            {api.mode === "openai" && (
              <div>
                <label htmlFor={`${id}-base-url`} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
                  Адрес API
                </label>
                <input
                  id={`${id}-base-url`}
                  className="input-field font-mono text-sm"
                  value={api.baseUrl}
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => updateApi({ baseUrl: e.target.value }, true)}
                  placeholder="http://localhost:11434"
                />
              </div>
            )}

            <div>
              <label htmlFor={`${id}-api-key`} className="mb-1.5 ml-1 block text-[13px] font-semibold text-zinc-300">
                {isLocal ? "API-ключ (для локальной модели не нужен)" : "API-ключ"}
              </label>
              <div className="relative">
                <input
                  id={`${id}-api-key`}
                  type={keyVisible ? "text" : "password"}
                  className={cn("input-field input-field--icon-right font-mono text-sm", isLocal && "opacity-60 focus:opacity-100")}
                  value={api.apiKey}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => updateApi({ apiKey: e.target.value }, true)}
                  placeholder={isLocal ? "Не требуется" : "sk-..."}
                />
                <button
                  type="button"
                  onClick={() => setKeyVisible((prev) => !prev)}
                  aria-label={keyVisible ? "Скрыть ключ" : "Показать ключ"}
                  aria-pressed={keyVisible}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
                >
                  {keyVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              <p className="ml-1 mt-1 text-xs text-content-muted">Хранится только на этом устройстве</p>
            </div>

            <div>
              <div className="mb-1.5 ml-1 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-zinc-300">Модель</span>
                <button
                  type="button"
                  onClick={() => void handleFetchModels()}
                  disabled={loadingModels}
                  className="btn btn--ghost btn--sm min-h-9 text-[#c4b5fd]"
                >
                  {loadingModels ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={14} aria-hidden="true" />
                  )}
                  <span>Загрузить список</span>
                </button>
              </div>

              {availableModels.length > 0 ? (
                <SearchableModelSelect
                  models={availableModels}
                  value={api.model}
                  onChange={(model) => updateApi({ model })}
                  placeholder="Нажмите для поиска и выбора модели..."
                />
              ) : (
                <input
                  id={`${id}-model`}
                  aria-label="Модель"
                  className="input-field font-mono text-sm"
                  value={api.model}
                  spellCheck={false}
                  onChange={(e) => updateApi({ model: e.target.value })}
                  placeholder={
                    isLocal ? "llama3:latest" : api.mode === "gemini" ? "gemini-2.0-flash" : "openai/gpt-4o-mini"
                  }
                />
              )}

              {modelError && (
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-danger">{modelError}</p>
              )}
            </div>
          </section>

          <section className="space-y-2.5 rounded-2xl border border-glass-border bg-white/[0.04] p-3.5">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-content">Проверка соединения</p>
                <p className="text-xs leading-snug text-content-secondary">
                  Проверяются текущие значения полей, сохранять не обязательно
                </p>
              </div>
              {testButton}
            </div>
            {connectionResult}
          </section>

          {saveBar}
        </div>
      )}

      {/* ===================== ПРЕСЕТЫ ===================== */}
      {api && screen === "presets" && (
        <div className="space-y-5">
          <SettingsSubHeader title="Пресеты подключений" onBack={backToList} />
          <p className="-mt-3 text-[13px] leading-relaxed text-content-secondary">
            Сохранённые связки «провайдер, ключ, модель, параметры». Применённый пресет
            заполняет поля, затем нажмите «Сохранить».
          </p>

          {!presetInputOpen ? (
            <button
              type="button"
              onClick={() => setPresetInputOpen(true)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-accent/55 bg-accent/[0.08] text-[15px] font-semibold text-accent-soft-text transition-colors hover:bg-accent/[0.12]"
            >
              <BookmarkPlus size={18} aria-hidden="true" />
              <span>Сохранить текущее подключение</span>
            </button>
          ) : (
            <div className="space-y-2 rounded-2xl border border-accent/30 bg-accent/[0.05] p-3">
              <label htmlFor={`${id}-preset-name`} className="ml-1 block text-[13px] font-semibold text-zinc-300">
                Название пресета
              </label>
              <input
                id={`${id}-preset-name`}
                type="text"
                className="input-field text-sm"
                value={newPresetName}
                autoFocus
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="Например: OpenRouter Claude"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreatePreset();
                }}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPresetInputOpen(false)} className="btn btn--ghost btn--sm">
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreatePreset()}
                  disabled={!newPresetName.trim()}
                  className="btn btn--primary btn--sm"
                >
                  <Check size={14} aria-hidden="true" />
                  <span>Сохранить пресет</span>
                </button>
              </div>
            </div>
          )}

          {presets.length > 0 ? (
            <ul className="space-y-2.5">
              {presets.map((preset) => {
                const isPresetLocal = isLocalEndpoint(preset.config.baseUrl);
                const isActive =
                  preset.config.mode === api.mode &&
                  preset.config.baseUrl === api.baseUrl &&
                  preset.config.model === api.model;
                return (
                  <li
                    key={preset.id}
                    className={cn(
                      "flex items-center gap-3 rounded-2xl border py-3 pl-3.5 pr-2",
                      isActive ? "border-accent/45 bg-accent/10" : "border-glass-border bg-white/[0.04]"
                    )}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-[#c4b5fd]">
                      <Bookmark size={18} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[15px] font-semibold text-content">{preset.name}</span>
                        {isActive && (
                          <span className="shrink-0 rounded-lg bg-success/15 px-2 py-0.5 text-[11px] font-bold text-delta-up">
                            Активен
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-content-secondary">
                        {preset.config.mode === "gemini"
                          ? "Gemini"
                          : isPresetLocal
                            ? "Локально"
                            : hostOf(preset.config.baseUrl)}{" "}
                        · {preset.config.model || "модель не выбрана"} · {formatDecimal(preset.config.temperature)}
                      </span>
                    </span>
                    {!isActive && (
                      <button type="button" onClick={() => handleLoadPreset(preset)} className="btn btn--secondary btn--sm">
                        Применить
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPendingPreset(preset)}
                      aria-label={`Удалить пресет ${preset.name}`}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-content-muted transition-colors hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 size={17} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-white/[0.1] p-5 text-center text-sm text-content-secondary">
              Пресетов пока нет. Настройте подключение и сохраните его здесь одним нажатием.
            </p>
          )}

          {presetToast && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent-soft-text">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>{presetToast}</span>
            </div>
          )}

          {saveBar}
        </div>
      )}

      {/* ===================== КОНТЕКСТ И РАЗМЫШЛЕНИЯ ===================== */}
      {api && screen === "context" && (
        <div className="space-y-6">
          <SettingsSubHeader title="Контекст и размышления" onBack={backToList} />

          <SettingsGroup title="История в запросе">
            <RangeField
              label="Сообщений истории"
              value={api.contextWindow}
              min={6}
              max={80}
              step={2}
              display={String(api.contextWindow)}
              minLabel="6"
              maxLabel="80"
              hint="Больше — лучше помнит недавнее, но каждый ход дороже."
              onChange={(value) => updateApi({ contextWindow: value })}
            />
          </SettingsGroup>

          {(api.mode === "gemini" || isLocal) && (
            <section className="space-y-2">
              <h2 className="section-label ml-1">Размышления модели</h2>
              <div role="radiogroup" aria-label="Режим размышлений" className="overflow-hidden rounded-[var(--radius-card)] border border-glass-border bg-white/[0.04]">
                {THINKING_OPTIONS.map((option) => {
                  const checked = (api.thinkingMode || "AUTO") === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      onClick={() => updateApi({ thinkingMode: option.value })}
                      className="flex min-h-[54px] w-full items-center gap-3 border-b border-white/[0.05] px-3.5 py-2 text-left last:border-b-0 hover:bg-white/[0.03]"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                          checked ? "border-accent" : "border-white/30"
                        )}
                      >
                        {checked && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] text-content">{option.label}</span>
                        <span className="block text-xs text-content-secondary">{option.desc}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {isLocal && (
            <section className="space-y-2">
              <h2 className="section-label ml-1">Окно контекста локальной модели</h2>
              <div className="flex flex-wrap gap-2" role="group" aria-label="num_ctx">
                {CTX_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={(api.localNumCtx ?? 16384) === value}
                    onClick={() => updateApi({ localNumCtx: value })}
                    className="chip chip--lg"
                  >
                    {value >= 1024 ? `${value / 1024}k` : value}
                  </button>
                ))}
              </div>
              <p className="ml-1 text-xs text-content-muted">
                num_ctx для Ollama: сколько токенов модель держит в видеопамяти.
              </p>
            </section>
          )}

          {saveBar}
        </div>
      )}

      {/* ===================== СЭМПЛИНГ ===================== */}
      {api && screen === "sampling" && (
        <div className="space-y-4">
          <SettingsSubHeader
            title="Сэмплинг"
            onBack={backToList}
            action={
              <button type="button" onClick={resetSamplingDefaults} className="btn btn--ghost btn--sm text-[#c4b5fd]">
                <RotateCcw size={14} aria-hidden="true" />
                <span>Сбросить</span>
              </button>
            }
          />
          <p className="-mt-2 text-[13px] leading-relaxed text-content-secondary">
            Как модель выбирает слова. Если не уверены, оставьте рекомендуемые значения.
          </p>

          <div className="overflow-hidden rounded-[var(--radius-card)] border border-glass-border bg-white/[0.04]">
            <RangeField
              label="Температура"
              value={api.temperature}
              min={0.1}
              max={1.5}
              step={0.05}
              display={formatDecimal(api.temperature)}
              minLabel="строго"
              maxLabel="свободно"
              hint="Низкая — предсказуемый текст, высокая — смелее и образнее."
              onChange={(value) => updateApi({ temperature: value })}
            />
            <RangeField
              label="Длина ответа"
              value={api.maxTokens ?? 4096}
              min={256}
              max={8192}
              step={128}
              display={(api.maxTokens ?? 4096).toLocaleString("ru-RU")}
              minLabel="256"
              maxLabel="8 192 ток."
              hint="Сколько токенов максимум в одной реплике персонажа."
              onChange={(value) => updateApi({ maxTokens: value })}
            />
            <RangeField
              label="Top-P"
              value={api.topP ?? 0.9}
              min={0.1}
              max={1}
              step={0.05}
              display={formatDecimal(api.topP ?? 0.9)}
              minLabel="0,1"
              maxLabel="1"
              hint="Отсекает маловероятные слова. Обычно 0,9."
              onChange={(value) => updateApi({ topP: value })}
            />
            <RangeField
              label="Top-K"
              value={api.topK ?? 40}
              min={1}
              max={100}
              step={1}
              display={String(api.topK ?? 40)}
              minLabel="1"
              maxLabel="100"
              hint="Из скольких лучших вариантов выбирать следующее слово."
              onChange={(value) => updateApi({ topK: value })}
            />
            <RangeField
              label="Штраф за повторы"
              value={api.frequencyPenalty ?? 0}
              min={0}
              max={1.5}
              step={0.05}
              display={formatDecimal(api.frequencyPenalty ?? 0)}
              minLabel="0"
              maxLabel="1,5"
              hint="Меньше одних и тех же слов и фраз."
              onChange={(value) => updateApi({ frequencyPenalty: value })}
            />
            <RangeField
              label="Штраф за застревание"
              value={api.presencePenalty ?? 0}
              min={0}
              max={1.5}
              step={0.05}
              display={formatDecimal(api.presencePenalty ?? 0)}
              minLabel="0"
              maxLabel="1,5"
              hint="Подталкивает к новым темам и сюжетным поворотам."
              onChange={(value) => updateApi({ presencePenalty: value })}
            />
          </div>

          {presetToast && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-semibold text-accent-soft-text">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>{presetToast}</span>
            </div>
          )}

          {saveBar}
        </div>
      )}

      {/* ===================== ДАННЫЕ И БЭКАП ===================== */}
      {screen === "backup" && (
        <div className="space-y-6">
          <SettingsSubHeader title="Данные и бэкап" onBack={backToList} />

          <section className="space-y-2">
            <h2 className="section-label ml-1">Резервная копия</h2>
            <div className="space-y-3 rounded-[var(--radius-card)] border border-glass-border bg-white/[0.04] p-3.5">
              <p className="text-[13px] leading-relaxed text-content-secondary">
                Один файл со всеми персонажами, чатами и памятью. API-ключи шифруются паролем,
                без пароля в файл не попадают.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={() => setExportPasswordOpen(true)}
                  className="btn btn--primary w-full"
                >
                  {backupBusy === "export" ? (
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <DownloadCloud size={18} aria-hidden="true" />
                  )}
                  <span>Скачать</span>
                </button>
                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={() => fileRef.current?.click()}
                  className="btn btn--secondary w-full"
                >
                  {backupBusy === "import" ? (
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <UploadCloud size={18} aria-hidden="true" />
                  )}
                  <span>Восстановить</span>
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  if (f) void handleImport(f);
                  e.currentTarget.value = "";
                }}
              />
              {backupStatus && (
                <div
                  role="status"
                  className={cn(
                    "flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px]",
                    backupStatus.type === "success" ? "bg-success/[0.08] text-[#a7f3d0]" : "bg-danger/[0.08] text-danger"
                  )}
                >
                  {backupStatus.type === "success" ? (
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{backupStatus.text}</span>
                </div>
              )}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="section-label ml-1">Хранилище браузера</h2>
            <div className="overflow-hidden rounded-[var(--radius-card)] border border-glass-border bg-white/[0.04]">
              {storage?.supported ? (
                <>
                  <div className="space-y-2 border-b border-white/[0.05] p-3.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-content">Занято</span>
                      <span className="tabular-nums text-content-secondary">
                        {formatBytes(storage.usage)}
                        {storage.quota > 0 ? ` из ${formatBytes(storage.quota)}` : ""}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(storage.usageRatio * 100)}
                      aria-label="Использование локального хранилища"
                      className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]"
                    >
                      <div
                        className={cn(
                          "h-full rounded-full",
                          storage.usageRatio > 0.9 ? "bg-danger" : storage.usageRatio > 0.7 ? "bg-warning" : "bg-accent"
                        )}
                        style={{ width: `${Math.max(2, storage.usageRatio * 100)}%` }}
                      />
                    </div>
                    {storage.usageRatio > 0.85 && (
                      <p className="text-xs leading-relaxed text-warning">
                        Хранилище почти заполнено. Удалите старые ветки или уменьшите размер обоев.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 p-3.5">
                    <ShieldCheck
                      size={20}
                      className={cn("shrink-0", storage.persisted ? "text-delta-up" : "text-warning")}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] text-content">
                        {storage.persisted ? "Данные защищены" : "Данные могут быть очищены"}
                      </p>
                      <p className="text-xs leading-snug text-content-secondary">
                        {storage.persisted
                          ? "Браузер не удалит истории даже при долгом простое"
                          : "Особенно в Safari на iOS: без защиты данные могут пропасть после недели без визитов"}
                      </p>
                    </div>
                    {!storage.persisted && (
                      <button
                        type="button"
                        onClick={() => void handleProtectStorage()}
                        disabled={storageBusy}
                        className="btn btn--accent btn--sm"
                      >
                        {storageBusy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                        <span>Защитить</span>
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="p-3.5 text-[13px] leading-relaxed text-warning">
                  {storage
                    ? "Браузер не отдаёт сведения о хранилище. Регулярно скачивайте бэкап."
                    : "Проверяем хранилище…"}
                </p>
              )}
            </div>
          </section>

          <SettingsGroup title="Опасная зона" tone="danger">
            <div className="space-y-3 p-3.5">
              <p className="text-[13px] leading-relaxed text-content-secondary">
                Удалит всех персонажей, чаты, память и настройки на этом устройстве. Вернуть можно
                только из бэкапа.
              </p>
              <button
                type="button"
                disabled={backupBusy !== null}
                onClick={() => setWipeOpen(true)}
                className="btn btn--danger w-full"
              >
                <Trash2 size={16} aria-hidden="true" />
                <span>Стереть все данные</span>
              </button>
            </div>
          </SettingsGroup>

          <p className="text-center text-xs text-content-muted">
            NOCTURNE {APP_VERSION} · {APP_CODENAME}
          </p>
        </div>
      )}

      {api && screen === "list" && saveBar}

      <ConfirmDialog
        open={pendingPreset !== null}
        tone="danger"
        title="Удалить пресет подключения?"
        description={
          pendingPreset
            ? `Пресет «${pendingPreset.name}» будет удалён. Текущие настройки подключения не изменятся.`
            : undefined
        }
        confirmLabel="Удалить пресет"
        onClose={() => setPendingPreset(null)}
        onConfirm={async () => {
          if (!pendingPreset) return;
          await handleDeletePreset(pendingPreset.id);
          setPendingPreset(null);
        }}
      />

      <ConfirmDialog
        open={pendingImport !== null}
        title="Заменить текущие данные?"
        description="Импорт полностью перезапишет персонажей, ветки диалогов, память и настройки. Текущая библиотека будет потеряна — при необходимости сначала сделайте экспорт."
        confirmLabel="Импортировать"
        onClose={() => {
          setPendingImport(null);
          setPendingSecrets(null);
        }}
        onConfirm={async () => {
          if (!pendingImport) return;
          const bundle = pendingImport;
          const secrets = pendingSecrets;
          setPendingImport(null);
          setPendingSecrets(null);
          await applyImport(bundle, secrets);
        }}
      />

      <PromptDialog
        open={exportPasswordOpen}
        inputType="password"
        title="Пароль для API-ключей"
        description="Ключи в файле будут зашифрованы этим паролем и переедут вместе с копией. Пароль нигде не хранится — забудете его, и ключи придётся ввести заново. Оставьте поле пустым, чтобы ключи в файл не попали."
        label="Пароль"
        placeholder="Необязательно"
        confirmLabel="Скачать"
        onClose={() => setExportPasswordOpen(false)}
        onConfirm={async (value) => {
          setExportPasswordOpen(false);
          await handleExport(value);
        }}
      />

      <PromptDialog
        open={passwordBundle !== null}
        inputType="password"
        title="Файл содержит зашифрованные ключи"
        description="Введите пароль, заданный при экспорте. Оставьте пустым, чтобы восстановить данные без ключей: текущие ключи на этом устройстве сохранятся."
        label="Пароль"
        placeholder="Пароль от копии"
        confirmLabel="Продолжить"
        onClose={() => setPasswordBundle(null)}
        onConfirm={async (value) => {
          const bundle = passwordBundle;
          setPasswordBundle(null);
          if (!bundle || !isEncryptedSecrets(bundle.secrets)) return;

          if (value) {
            try {
              setPendingSecrets(await decryptSecrets(bundle.secrets, value));
            } catch (cause) {
              setBackupStatus({
                type: "error",
                text:
                  cause instanceof Error
                    ? `${cause.message} Выберите файл и попробуйте ещё раз.`
                    : "Не удалось расшифровать ключи.",
              });
              return;
            }
          }

          setPendingImport(bundle);
        }}
      />

      <ConfirmDialog
        open={wipeOpen}
        tone="danger"
        title="Стереть все локальные данные?"
        description="Будут удалены все персонажи, истории, дневники, память и настройки. Восстановить их можно только из заранее сохранённого бэкапа."
        confirmLabel="Стереть навсегда"
        onClose={() => setWipeOpen(false)}
        onConfirm={async () => {
          setWipeOpen(false);
          await handleWipe();
        }}
      />
    </div>
  );
}

import { useCallback, useEffect, useState, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  AlertTriangle,
  Loader2,
  RotateCcw,
  House,
  Users,
  MessagesSquare,
  Heart,
  BookOpen,
  BrainCircuit,
  NotebookPen,
  UserCircle2,
  Plus,
  Search,
  Moon,
  Settings,
  Wand2,
} from "lucide-react";
import { BottomNav, type TabKey } from "./components/layout/BottomNav";
import { ResizableColumn } from "./components/layout/ResizableColumn";
import { HomePage } from "./components/home/HomePage";
import { ChatsPage } from "./components/chats/ChatsPage";
import { CharactersPage } from "./components/characters/CharactersPage";
import { ScenariosPage } from "./components/scenarios/ScenariosPage";
import { SettingsPage } from "./components/settings/SettingsPage";
import { PersonaPage } from "./components/profile/PersonaPage";
import { MemoryPage } from "./components/knowledge/MemoryPage";
import { DiaryPage } from "./components/knowledge/DiaryPage";
import { LorePage } from "./components/knowledge/LorePage";
import { PromptStudioPage } from "./components/prompt/PromptStudioPage";
import { ChatView } from "./components/chat/ChatView";
import { PwaBanners } from "./components/common/PwaBanners";
import { PersonaSwitcher } from "./components/common/PersonaSwitcher";
import { GlobalSearchModal } from "./components/common/GlobalSearchModal";
import { db, ensurePersonas, isSessionInChatList } from "./db";
import { ensureSeedData } from "./seed";
import { initPwa } from "./services/pwa";
import { requestPersistentStorage } from "./services/storage";
import { cn } from "./utils/cn";
import type { CreateIntent, CreateKind } from "./components/characters/createIntent";
import { DESKTOP_QUERY, useMediaQuery } from "./utils/useMediaQuery";
import { isCatalogCharacter } from "./utils/scenarioActions";

const SUB_SCREENS: TabKey[] = ["memory", "diary", "lore", "studio"];

export default function App() {
  const [tab, setTab] = useState<TabKey>("home");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [createIntent, setCreateIntent] = useState<CreateIntent | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [initError, setInitError] = useState<string | null>(null);
  // Статистика базы для бейджей сайдбара
  const charactersCount = useLiveQuery(() => db.characters.filter(isCatalogCharacter).count(), []);
  const favoritesCount = useLiveQuery(
    () => db.characters.filter((c) => isCatalogCharacter(c) && !!c.isFavorite).count(),
    []
  );

  const sessions = useLiveQuery(() => db.sessions.toArray(), []);
  const scenarioIds = useLiveQuery(() => db.scenarios.toCollection().primaryKeys(), []);
  const sessionsCount = useMemo(() => {
    if (!sessions || !scenarioIds) return undefined;
    const scenarioIdSet = new Set(scenarioIds);
    return sessions.filter((session) => isSessionInChatList(session, scenarioIdSet)).length;
  }, [sessions, scenarioIds]);
  const characters = useLiveQuery(() => db.characters.toArray(), []);

  const totalFactsCount = useMemo(() => {
    return (sessions ?? []).reduce(
      (acc, s) => acc + (s.extractedFacts?.length ?? 0),
      0
    );
  }, [sessions]);

  const totalDiaryCount = useMemo(() => {
    return (sessions ?? []).reduce(
      (acc, s) => acc + (s.diary?.length ?? 0),
      0
    );
  }, [sessions]);

  const totalLoreCount = useMemo(() => {
    return (characters ?? []).reduce(
      (acc, c) => acc + (c.lorebook?.length ?? 0),
      0
    );
  }, [characters]);

  useEffect(() => {
    ensureSeedData()
      // Одиночный профиль прошлых версий превращается в первую персону.
      .then(() => ensurePersonas())
      .then(() => {
        setReady(true);
      })
      .catch((err) => {
        console.error("Seed init error:", err);
        setInitError(err instanceof Error ? err.message : "Ошибка базы данных");
        setReady(true);
      });

    // Просим браузер пометить хранилище постоянным: иначе Safari на iOS
    // может вычистить библиотеку историй после долгого простоя.
    void requestPersistentStorage().catch(() => {});

    const disposePwa = initPwa();
    return disposePwa;
  }, []);

  // ⌘K / Ctrl+K открывает поиск по всему миру из любого раздела.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleNavigate = (newTab: TabKey) => {
    if (newTab === "characters") {
      setFavoritesOnly(false);
    }
    setTab(newTab);
  };

  const handleNavigateFavorites = () => {
    setFavoritesOnly(true);
    setTab("characters");
  };

  /**
   * Открыть ветку. На десктопе чат живёт в разделе «Чаты» третьей колонкой,
   * поэтому туда и переходим; на телефоне он открывается поверх всего.
   */
  const openSession = (sessionId: string) => {
    setActiveSessionId(sessionId);
    if (isDesktop) setTab("chats");
  };

  const handleTriggerCreate = (kind: CreateKind = "menu") => {
    setFavoritesOnly(false);
    setTab("characters");
    setCreateIntent({ kind });
  };

  const consumeCreateIntent = useCallback((intent: CreateIntent) => {
    setCreateIntent((pending) => (pending === intent ? null : pending));
  }, []);

  if (!ready) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-bg px-6 text-content supports-[height:100dvh]:h-dvh">
        <div
          role="status"
          aria-live="polite"
          className="flex max-w-sm flex-col items-center text-center"
        >
          <div className="relative mb-6 flex h-14 w-14 items-center justify-center rounded-3xl border border-white/[0.08] bg-surface shadow-[0_0_30px_rgba(139,92,246,0.2)]">
            <Moon size={28} strokeWidth={1.5} className="text-accent" />
          </div>
          <p className="novel-font text-2xl font-semibold tracking-[0.08em] text-zinc-100">
            NOCTURNE
          </p>
          <div className="mt-5 flex items-center gap-2.5 text-xs text-content-secondary">
            <Loader2
              size={18}
              strokeWidth={1.8}
              aria-hidden="true"
              className="shrink-0 animate-spin text-accent"
            />
            <span>Открываем ваше пространство…</span>
          </div>
        </div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="flex h-screen w-full items-center justify-center overflow-y-auto bg-bg p-6 text-content supports-[height:100dvh]:h-dvh">
        <div className="my-auto w-full max-w-md rounded-3xl border border-danger/25 bg-surface p-8 shadow-2xl">
          <div
            aria-hidden="true"
            className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10 text-danger"
          >
            <AlertTriangle size={24} strokeWidth={1.7} />
          </div>
          <h1 className="text-xl font-semibold text-content">Сбой инициализации</h1>
          <p className="mt-2 text-sm text-content-secondary">
            Не удалось открыть приложение. Проверьте хранилище браузера.
          </p>
          <p className="mt-4 whitespace-pre-wrap rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs leading-relaxed text-danger">
            {initError}
          </p>
          <button
            type="button"
            onClick={() => location.reload()}
            className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover"
          >
            <RotateCcw size={16} />
            Перезагрузить
          </button>
        </div>
      </div>
    );
  }

  const sidebarItem = (
    key: TabKey,
    label: string,
    Icon: typeof House,
    options: { count?: number; active?: boolean; onClick?: () => void } = {}
  ) => {
    const isActive = options.active ?? tab === key;
    return (
      <button
        key={label}
        type="button"
        onClick={options.onClick ?? (() => handleNavigate(key))}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex h-10 w-full items-center gap-3 rounded-xl px-3 text-sm transition-colors",
          isActive
            ? "bg-accent/[0.16] font-semibold text-accent-soft-text"
            : "font-medium text-zinc-300 hover:bg-white/[0.04] hover:text-content"
        )}
      >
        <Icon size={19} strokeWidth={isActive ? 2.1 : 1.8} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        {options.count !== undefined && options.count > 0 && (
          <span className="text-xs tabular-nums text-content-muted">{options.count}</span>
        )}
      </button>
    );
  };

  // Десктоп, раздел «Чаты»: три колонки — меню, список, открытый чат.
  const desktopChats = isDesktop && tab === "chats";
  // На телефоне эти разделы — подэкраны главной: стрелка «назад», без нижнего меню.
  const isSubScreen = SUB_SCREENS.includes(tab);
  const backToHome = () => handleNavigate("home");

  return (
    <div className="flex h-screen w-full min-w-0 overflow-hidden bg-bg text-content supports-[height:100dvh]:h-dvh">
      {/* Левое меню (десктоп ≥ 1024px) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/[0.06] bg-[#06080c] px-2.5 py-3.5 lg:flex">
        <div className="flex items-center gap-2.5 px-2.5 pb-4 pt-1">
          <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] bg-accent-solid">
            <Moon size={18} strokeWidth={2.2} className="text-white" aria-hidden="true" />
          </div>
          <span className="text-sm font-extrabold tracking-[0.08em] text-content">NOCTURNE</span>
        </div>

        <nav aria-label="Разделы" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="space-y-0.5">
            {sidebarItem("home", "Главная", House)}
            {sidebarItem("chats", "Чаты", MessagesSquare, { count: sessionsCount })}
            {sidebarItem("characters", "Персонажи", Users, {
              count: charactersCount,
              active: tab === "characters" && !favoritesOnly,
            })}
            {sidebarItem("scenarios", "Сценарии", BookOpen)}
            {sidebarItem("characters", "Избранное", Heart, {
              count: favoritesCount,
              active: tab === "characters" && favoritesOnly,
              onClick: handleNavigateFavorites,
            })}
            {sidebarItem("studio", "Промпт-студия", Wand2)}
          </div>

          <p className="px-3 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-content-muted">
            Мир и память
          </p>
          <div className="space-y-0.5">
            {sidebarItem("lore", "Миры и знания", BookOpen, { count: totalLoreCount })}
            {sidebarItem("memory", "Память", BrainCircuit, { count: totalFactsCount })}
            {sidebarItem("diary", "Дневники", NotebookPen, { count: totalDiaryCount })}
            {sidebarItem("persona", "Персоны", UserCircle2)}
          </div>
        </nav>

        <div className="space-y-1.5 pt-2">
          {sidebarItem("settings", "Настройки", Settings, {
            active: tab === "settings" || tab === "backup",
          })}
          {/* Плашка персоны: и переключатель, и вход в управление */}
          <PersonaSwitcher
            align="top"
            className="w-full"
            onOpenManager={() => handleNavigate("persona")}
          />
        </div>
      </aside>

      {/* Основная рабочая область */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Верхняя панель: только десктоп и не в «Чатах» (там своя шапка у колонок) */}
        {!desktopChats && (
          <header className="hidden h-[60px] shrink-0 items-center gap-3 border-b border-white/[0.06] px-8 lg:flex">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex h-10 w-full max-w-[460px] items-center gap-2 rounded-full bg-white/[0.06] px-3.5 text-sm text-content-muted transition-colors hover:bg-white/[0.09] hover:text-content"
            >
              <Search size={17} aria-hidden="true" />
              <span className="flex-1 text-left">Найти в моём мире: персонажи, реплики, лорбук</span>
              <kbd className="rounded-md border border-white/[0.12] px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
            </button>
            <div className="flex-1" />
            <button type="button" onClick={() => handleTriggerCreate()} className="btn btn--primary rounded-full">
              <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
              <span>Создать персонажа</span>
            </button>
          </header>
        )}

        {desktopChats ? (
          <div className="flex min-h-0 flex-1">
            <ResizableColumn
              storageKey="nocturne_chats_column_width"
              defaultWidth={360}
              minWidth={300}
              maxWidth={560}
              label="Ширина списка чатов"
              className="border-r border-white/[0.06] bg-panel"
            >
              <ChatsPage
                variant="column"
                activeSessionId={activeSessionId}
                onOpenSession={openSession}
              />
            </ResizableColumn>
            <div className="flex min-w-0 flex-1">
              {activeSessionId ? (
                <ChatView
                  key={activeSessionId}
                  embedded
                  sessionId={activeSessionId}
                  onBack={() => setActiveSessionId(null)}
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
                  <MessagesSquare size={36} strokeWidth={1.5} className="text-accent" aria-hidden="true" />
                  <p className="text-base font-semibold text-content">Выберите чат слева</p>
                  <p className="max-w-sm text-sm text-content-secondary">
                    Или начните новую историю из библиотеки персонажей.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <main
            className={cn(
              "relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain lg:pb-8",
              isSubScreen ? "pb-8" : "pb-24"
            )}
          >
            {tab === "home" && (
              <HomePage
                onNavigate={handleNavigate}
                onOpenSession={openSession}
                onCreate={handleTriggerCreate}
                onOpenSearch={() => setSearchOpen(true)}
              />
            )}

            {tab === "chats" && <ChatsPage onOpenSession={openSession} />}
            {tab === "scenarios" && <ScenariosPage onOpenSession={openSession} />}

            {tab === "characters" && (
              <CharactersPage
                onRevealCreated={() => setFavoritesOnly(false)}
                onOpenSession={openSession}
                favoritesOnly={favoritesOnly}
                createIntent={createIntent}
                onConsumeCreateIntent={consumeCreateIntent}
              />
            )}

            {tab === "settings" && <SettingsPage initialTab="api" />}
            {tab === "backup" && <SettingsPage initialTab="backup" />}
            {tab === "persona" && <PersonaPage />}
            {tab === "memory" && <MemoryPage onBack={backToHome} />}
            {tab === "diary" && <DiaryPage onBack={backToHome} />}
            {tab === "lore" && <LorePage onBack={backToHome} />}
            {tab === "studio" && <PromptStudioPage onBack={backToHome} />}
          </main>
        )}
      </div>

      {!(activeSessionId && !isDesktop) && !isSubScreen && (
        <BottomNav active={tab} onChange={handleNavigate} />
      )}

      {/* Телефон: чат открывается поверх всего приложения */}
      {activeSessionId && !isDesktop && (
        <ChatView
          sessionId={activeSessionId}
          onBack={() => setActiveSessionId(null)}
        />
      )}

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenSession={(sessionId) => {
          setSearchOpen(false);
          openSession(sessionId);
        }}
        onNavigate={(nextTab) => {
          setSearchOpen(false);
          handleNavigate(nextTab);
        }}
      />

      <PwaBanners />
    </div>
  );
}

import { useState, useMemo, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  AlertCircle,
  BookOpen,
  BrainCircuit,
  ChevronRight,
  Loader2,
  Moon,
  NotebookPen,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  Users,
  Wand2,
} from "lucide-react";
import { db, getUserProfile, toggleCharacterFavorite } from "../../db";
import type { Character, ChatSession, DiaryEntry, ExtractedFact, Message } from "../../types";
import type { TabKey } from "../layout/BottomNav";
import type { CreateKind } from "../characters/createIntent";
import { Avatar } from "../common/Avatar";
import { MysteryPlaceholder } from "../common/MysteryPlaceholder";
import { CharacterSheet } from "../characters/CharacterSheet";
import { CharacterEditor } from "../characters/CharacterEditor";
import { PortraitCard } from "../characters/PortraitCard";
import { isCatalogCharacter } from "../../utils/scenarioActions";
import { cn } from "../../utils/cn";
import { formatChatListTime } from "../../utils/date";

interface HomePageProps {
  onNavigate: (tab: TabKey) => void;
  onOpenSession: (sessionId: string) => void;
  /** Создать персонажа: лист способов, групповая сцена или импорт карточки. */
  onCreate: (kind: CreateKind) => void;
  onOpenSearch: () => void;
}

const CREATE_ACTIONS = [
  { kind: "menu", label: "Новый персонаж", Icon: Plus },
  { kind: "group", label: "Групповая сцена", Icon: Users },
  { kind: "import", label: "Импорт карточки", Icon: Upload },
] as const;

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  if (hour >= 18 && hour < 23) return "Добрый вечер";
  return "Доброй ночи";
}

interface LatestFactInfo {
  characterName: string;
  fact: ExtractedFact;
  /** Сессия в режиме тайны: текст факта не показывается. */
  mysteryHidden: boolean;
}

function findLatestFact(
  sessions: ChatSession[],
  characterMap: Map<string, Character>
): LatestFactInfo | null {
  let latest: LatestFactInfo | null = null;

  for (const session of sessions) {
    const character = characterMap.get(session.characterId);
    if (!character) continue;

    for (const fact of session.extractedFacts ?? []) {
      if (!latest || fact.createdAt > latest.fact.createdAt) {
        latest = { characterName: character.name, fact, mysteryHidden: !!session.mysteryMode };
      }
    }
  }

  return latest;
}

interface LatestDiaryInfo {
  characterName: string;
  entry: DiaryEntry;
  /** Сессия в режиме тайны: текст записи не показывается. */
  mysteryHidden: boolean;
}

function findLatestDiaryEntry(
  sessions: ChatSession[],
  characterMap: Map<string, Character>
): LatestDiaryInfo | null {
  let latest: LatestDiaryInfo | null = null;

  for (const session of sessions) {
    const character = characterMap.get(session.characterId);
    if (!character) continue;

    for (const entry of session.diary ?? []) {
      if (!latest || entry.timestamp > latest.entry.timestamp) {
        latest = { characterName: character.name, entry, mysteryHidden: !!session.mysteryMode };
      }
    }
  }

  return latest;
}

function stripMeta(text: string): string {
  return text
    .replace(/```meta[\s\S]*?```/i, "")
    .replace(/\*/g, "")
    .trim();
}

/** «2 истории ждут продолжения» — с правильным склонением. */
function pendingStoriesLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "история ждёт"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "истории ждут"
        : "историй ждут";
  return `${count} ${word} продолжения`;
}

/**
 * Карточка «Продолжить»: портрет собеседника на всю карточку и последняя
 * реплика. Первой всегда идёт ветка с самой свежей перепиской.
 */
function ContinueCard({
  session,
  character,
  onOpen,
}: {
  session: ChatSession;
  character?: Character;
  onOpen: () => void;
}) {
  const lastMessage = useLiveQuery<Message | undefined>(async () => {
    const list = await db.messages.where("sessionId").equals(session.id).sortBy("timestamp");
    return list[list.length - 1];
  }, [session.id]);

  const isGroup = (session.characterIds?.length ?? 0) > 0;
  const name = character?.name || "Неизвестный персонаж";
  const title = isGroup ? session.title || name : name;
  const text = lastMessage ? stripMeta(lastMessage.swipes[lastMessage.currentSwipeIndex] ?? "") : "";
  const author = !lastMessage
    ? ""
    : lastMessage.sender === "user"
      ? "Вы: "
      : isGroup
        ? `${lastMessage.characterName || name}: `
        : "";

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative isolate block h-44 w-[300px] shrink-0 snap-start overflow-hidden rounded-[20px] border border-white/[0.08] bg-surface-2 text-left lg:h-[190px] lg:w-auto"
    >
      {character?.avatarUrl ? (
        <img
          src={character.avatarUrl}
          alt=""
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[center_25%] transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none"
        />
      ) : (
        <span className="absolute inset-0 -z-20 flex items-start justify-center pt-6">
          <Avatar name={name} size={64} />
        </span>
      )}
      <span
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgba(9,11,16,0.1)_0%,rgba(9,11,16,0.7)_45%,rgba(9,11,16,0.96)_100%)]"
      />
      <span className="absolute inset-x-3.5 bottom-3 flex flex-col gap-1">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-accent-soft-text">
          {isGroup && <Users size={13} aria-hidden="true" />}
          <span>
            {isGroup ? "Групповая сцена · " : ""}
            {formatChatListTime(session.updatedAt)}
          </span>
        </span>
        <span className="truncate text-[17px] font-bold text-content">{title}</span>
        <span className="line-clamp-2 text-[13px] leading-snug text-zinc-300">
          {text ? (
            <>
              {author}
              {text}
            </>
          ) : (
            "История только начинается"
          )}
        </span>
      </span>
    </button>
  );
}

function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 lg:px-0">
      <h2 className="section-label">{title}</h2>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="min-h-9 text-[13px] font-semibold text-[#c4b5fd] hover:text-accent-soft-text"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/** Строка нижнего списка: значок, заголовок, подсказка, стрелка. */
function LinkRow({
  icon,
  title,
  hint,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  hint: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="glass-row relative flex min-h-[70px] w-full min-w-0 items-center gap-3 px-3.5 py-2 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-white/[0.03] focus-visible:z-10 sm:px-4"
    >
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] bg-accent/[0.14] text-[#c4b5fd]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-content">{title}</span>
        <span className="block truncate text-xs text-content-secondary">{hint}</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-content-muted" aria-hidden="true" />
    </button>
  );
}

export function HomePage({ onNavigate, onOpenSession, onCreate, onOpenSearch }: HomePageProps) {
  const [greeting] = useState(getGreeting);
  const [viewing, setViewing] = useState<Character | null>(null);
  const [editing, setEditing] = useState<Character | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const result = useLiveQuery(async () => {
    try {
      const [characters, sessions, profile] = await Promise.all([
        db.characters.orderBy("createdAt").reverse().toArray(),
        db.sessions.orderBy("updatedAt").reverse().toArray(),
        getUserProfile(),
      ]);
      return { data: { characters, sessions, profile }, error: null };
    } catch (cause) {
      return {
        data: null,
        error:
          cause instanceof Error ? cause.message : "Не удалось прочитать данные главной страницы.",
      };
    }
  }, []);

  const data = result?.data;
  const characterMap = useMemo(
    () => new Map((data?.characters ?? []).map((c) => [c.id, c])),
    [data?.characters]
  );

  // Сессии уже отсортированы по последнему изменению: первой идёт ветка
  // с самой свежей перепиской.
  const recentSessions = useMemo(
    () =>
      (data?.sessions ?? [])
        .filter((session) => characterMap.has(session.characterId))
        .slice(0, 6),
    [data?.sessions, characterMap]
  );

  const allCharacters = useMemo(() => (data?.characters ?? []).filter(isCatalogCharacter), [data?.characters]);

  const filteredCharacters = useMemo(() => {
    if (categoryFilter === "favorites") return allCharacters.filter((c) => !!c.isFavorite);
    if (categoryFilter !== "all") {
      return allCharacters.filter(
        (c) => c.genre?.toLowerCase() === categoryFilter.toLowerCase()
      );
    }
    return allCharacters.slice(0, 10);
  }, [allCharacters, categoryFilter]);

  const genres = useMemo(() => {
    const set = new Set<string>();
    allCharacters.forEach((c) => {
      if (c.genre?.trim()) set.add(c.genre.trim());
    });
    return Array.from(set);
  }, [allCharacters]);

  const profileName = data?.profile.name.trim() || "Странник";
  const latestFact = data ? findLatestFact(data.sessions, characterMap) : null;
  const latestDiaryEntry = data ? findLatestDiaryEntry(data.sessions, characterMap) : null;

  const saveCharacter = async (character: Character) => {
    await db.characters.put(character);
    setEditorOpen(false);
    setEditing(null);
  };

  const filters = [
    { value: "all", label: "Все" },
    { value: "favorites", label: "Избранное" },
    ...genres.map((genre) => ({ value: genre, label: genre })),
  ];

  return (
    <div className="mx-auto w-full max-w-[1100px] pb-6 lg:px-8 lg:pt-7">
      {/* Шапка телефона: на десктопе её роль играет верхняя панель приложения */}
      <div className="flex h-14 items-center gap-2 pl-4 pr-2 pt-[env(safe-area-inset-top)] lg:hidden">
        <Moon size={21} strokeWidth={2} className="text-[#a78bfa]" aria-hidden="true" />
        <span className="flex-1 text-[15px] font-extrabold tracking-[0.08em] text-content">
          NOCTURNE
        </span>
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Найти в моём мире"
          className="btn btn--ghost btn--round"
        >
          <Search size={21} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onNavigate("persona")}
          aria-label="Моя персона"
          className="flex h-11 w-11 items-center justify-center rounded-full"
        >
          <Avatar src={data?.profile.avatarUrl} name={profileName} size={36} />
        </button>
      </div>

      <header className="px-4 pt-1 lg:px-0 lg:pt-0">
        <h1 className="text-2xl font-bold tracking-tight text-content lg:text-[28px]">
          {greeting}, {profileName}
        </h1>
        <p className="mt-1 text-sm text-content-secondary lg:text-[15px]">
          {recentSessions.length > 0
            ? pendingStoriesLabel(recentSessions.length)
            : "Выберите персонажа, и начнётся первая история"}
        </p>
      </header>

      {result?.error && (
        <div
          role="alert"
          className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger lg:mx-0"
        >
          <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
          <span>{result.error}</span>
        </div>
      )}

      {!result ? (
        <div role="status" className="flex items-center gap-3 px-4 py-10 text-sm text-content-secondary">
          <Loader2 size={18} className="animate-spin text-accent" aria-hidden="true" />
          <span>Собираем ваше пространство…</span>
        </div>
      ) : (
        <div className="mt-5 space-y-7 lg:mt-7">
          {recentSessions.length > 0 && (
            <section aria-label="Продолжить" className="space-y-2.5">
              <SectionHeader
                title="Продолжить"
                actionLabel="Все чаты"
                onAction={() => onNavigate("chats")}
              />
              <div className="flex snap-x gap-2.5 overflow-x-auto px-4 pb-1 no-scrollbar lg:grid lg:grid-cols-3 lg:gap-3.5 lg:overflow-visible lg:px-0">
                {recentSessions.slice(0, 3).map((session) => (
                  <ContinueCard
                    key={session.id}
                    session={session}
                    character={characterMap.get(session.characterId)}
                    onOpen={() => onOpenSession(session.id)}
                  />
                ))}
              </div>
            </section>
          )}

          <section aria-label="Быстрые действия" className="grid grid-cols-3 gap-2 px-4 sm:gap-3.5 lg:px-0">
            {CREATE_ACTIONS.map(({ kind, label, Icon }) => (
              <button
                key={kind}
                type="button"
                onClick={() => onCreate(kind)}
                className={cn(
                  "flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 py-2.5 text-center text-xs font-semibold leading-tight transition-colors sm:min-h-[70px] sm:flex-row sm:gap-3 sm:px-3 sm:text-sm",
                  kind === "menu"
                    ? "border-accent/35 bg-accent/10 text-accent-soft-text hover:bg-accent/15"
                    : "border-glass-border bg-glass text-content hover:bg-glass-strong"
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-current/5 sm:size-9">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <span className="grid min-h-[2.5em] min-w-0 place-items-center text-balance sm:min-h-0">
                  {label}
                </span>
              </button>
            ))}
          </section>

          <section aria-label="Персонажи" className="space-y-2.5">
            <SectionHeader
              title="Кого встретите сегодня"
              actionLabel={`Все · ${allCharacters.length}`}
              onAction={() => onNavigate("characters")}
            />

            <div
              role="group"
              aria-label="Фильтр персонажей"
              className="flex gap-1.5 overflow-x-auto px-4 pb-1 no-scrollbar lg:px-0"
            >
              {filters.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={categoryFilter === item.value}
                  onClick={() => setCategoryFilter(item.value)}
                  className="chip shrink-0"
                >
                  {item.label}
                </button>
              ))}
            </div>

            {filteredCharacters.length > 0 ? (
              <div className="flex snap-x gap-2.5 overflow-x-auto px-4 pb-1 no-scrollbar lg:grid lg:grid-cols-5 lg:gap-3.5 lg:overflow-visible lg:px-0">
                {filteredCharacters.map((character) => (
                  <PortraitCard
                    key={character.id}
                    character={character}
                    onOpen={() => setViewing(character)}
                    onToggleFavorite={() => void toggleCharacterFavorite(character.id)}
                    className="h-[212px] w-[150px] shrink-0 snap-start lg:h-[260px] lg:w-auto"
                  />
                ))}
              </div>
            ) : (
              <div className="mx-4 rounded-2xl border border-dashed border-white/[0.1] p-6 text-center lg:mx-0">
                <p className="text-sm text-content-secondary">Здесь пока никого нет</p>
                <button
                  type="button"
                  onClick={() => onCreate("menu")}
                  className="btn btn--primary btn--sm mt-3"
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Создать персонажа</span>
                </button>
              </div>
            )}
          </section>

          <section aria-label="Ещё" className="grid gap-3.5 px-4 md:grid-cols-2 lg:px-0">
            <div className="glass-card grid min-w-0 auto-rows-fr">
              <LinkRow
                icon={<Avatar src={data?.profile.avatarUrl} name={profileName} size={34} />}
                title="Моя персона"
                hint={`${profileName} · главный герой своих историй`}
                onClick={() => onNavigate("persona")}
              />
              {latestFact ? (
                <LinkRow
                  icon={<BrainCircuit size={18} aria-hidden="true" />}
                  title={`Не забыть · ${latestFact.characterName}`}
                  hint={
                    latestFact.mysteryHidden ? (
                      <MysteryPlaceholder lines={1} className="p-0" />
                    ) : (
                      `«${latestFact.fact.content}»`
                    )
                  }
                  onClick={() => onNavigate("memory")}
                />
              ) : (
                <LinkRow
                  icon={<BrainCircuit size={18} aria-hidden="true" />}
                  title="Память"
                  hint="Факты и обещания из ваших диалогов"
                  onClick={() => onNavigate("memory")}
                />
              )}
              {latestDiaryEntry ? (
                <LinkRow
                  icon={<NotebookPen size={18} aria-hidden="true" />}
                  title={`Невысказанное · ${latestDiaryEntry.characterName}`}
                  hint={
                    latestDiaryEntry.mysteryHidden ? (
                      <MysteryPlaceholder lines={1} className="p-0" />
                    ) : (
                      `«${latestDiaryEntry.entry.thought}»`
                    )
                  }
                  onClick={() => onNavigate("diary")}
                />
              ) : (
                <LinkRow
                  icon={<NotebookPen size={18} aria-hidden="true" />}
                  title="Дневники"
                  hint="Мысли, которые герои не говорят вслух"
                  onClick={() => onNavigate("diary")}
                />
              )}
            </div>
            <div className="glass-card grid min-w-0 auto-rows-fr">
              <LinkRow
                icon={<BookOpen size={18} aria-hidden="true" />}
                title="Миры и знания"
                hint="Места, магия и термины ваших историй"
                onClick={() => onNavigate("lore")}
              />
              <LinkRow
                icon={<Wand2 size={18} aria-hidden="true" />}
                title="Промпт-студия"
                hint="Кадр из сцены для генерации изображения"
                onClick={() => onNavigate("studio")}
              />
              <LinkRow
                icon={<ShieldCheck size={18} aria-hidden="true" />}
                title="Бэкап и хранилище"
                hint="Всё хранится только у вас"
                onClick={() => onNavigate("backup")}
              />
            </div>
          </section>
        </div>
      )}

      <CharacterSheet
        character={viewing}
        onClose={() => setViewing(null)}
        onEdit={(char) => {
          setViewing(null);
          setEditing(char);
          setEditorOpen(true);
        }}
        onOpenSession={onOpenSession}
      />

      <CharacterEditor
        open={editorOpen}
        initial={editing}
        onClose={() => {
          setEditorOpen(false);
          setEditing(null);
        }}
        onSave={saveCharacter}
      />

    </div>
  );
}

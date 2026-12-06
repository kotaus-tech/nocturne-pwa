import { useEffect, useId, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Plus,
  Search,
  X,
  LayoutGrid,
  List,
  Loader2,
  Users,
  ChevronRight,
  SlidersHorizontal,
  UsersRound,
  Pin,
  Upload,
  Dna,
  FileText,
} from "lucide-react";
import {
  db,
  getUserProfile,
  sanitizeCharacter,
  toggleCharacterFavorite,
} from "../../db";
import { CharacterEditor } from "./CharacterEditor";
import { CharacterSheet } from "./CharacterSheet";
import { CharacterImportModal } from "./CharacterImportModal";
import { supportsCardImport } from "../../utils/characterCardFile";
import { CharacterGeneratorModal } from "./CharacterGeneratorModal";
import { GeneratorV2Modal } from "./v2/GeneratorV2Modal";
import { GroupSceneModal } from "./GroupSceneModal";
import { GroupGeneratorModal } from "./GroupGeneratorModal";
import { TextDnaModal } from "./TextDnaModal";
import {
  GROUP_SIZE_MIN,
  GROUP_SIZE_MAX,
  type GeneratedGroup,
} from "../../services/characterGenerator";
import type { TextDnaResult } from "../../services/textDna";
import { isCatalogCharacter } from "../../utils/scenarioActions";
import { createGroupSession, createSession } from "../../utils/sessionActions";
import { newId } from "../../utils/id";
import { Modal } from "../common/Modal";
import { SegmentedControl } from "../common/SegmentedControl";
import { PortraitCard } from "./PortraitCard";
import type { CreateIntent } from "./createIntent";
import { FavoriteButton } from "../common/FavoriteButton";
import { Avatar } from "../common/Avatar";
import { DEFAULT_STATS } from "../../types";
import type { Character, SceneRelation } from "../../types";
import { cn } from "../../utils/cn";

interface CharactersPageProps {
  /** Создали персонажа в режиме «Избранное» — просьба показать библиотеку целиком. */
  onRevealCreated?: () => void;
  onOpenSession: (sessionId: string) => void;
  favoritesOnly: boolean;
  /** Создание, запрошенное извне: лист способов, группа или импорт. */
  createIntent: CreateIntent | null;
  onConsumeCreateIntent: (intent: CreateIntent) => void;
}

/** Пустая карточка: генератор заполняет только то, что придумал. */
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

type SortOrder = "recommended" | "newest" | "name";
type ViewMode = "grid" | "list";

const NAME_COLLATOR = new Intl.Collator("ru", {
  sensitivity: "base",
  numeric: true,
});

function normalizeSearch(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .trim();
}

export function CharactersPage({
  onRevealCreated,
  onOpenSession,
  favoritesOnly,
  createIntent,
  onConsumeCreateIntent,
}: CharactersPageProps) {
  const characters = useLiveQuery(
    () => db.characters.orderBy("createdAt").filter(isCatalogCharacter).toArray(),
    []
  );

  const [query, setQuery] = useState("");

  const [sortOrder, setSortOrder] = useState<SortOrder>(() => {
    const saved = localStorage.getItem("nocturne_sort_order");
    return (saved as SortOrder) || "recommended";
  });

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem("nocturne_view_mode");
    return (saved as ViewMode) || "grid";
  });

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Character | null>(null);
  const [viewing, setViewing] = useState<Character | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  // Групповая сцена: сначала выбор готовых героев, затем (по желанию) AI-генерация.
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [groupGeneratorOpen, setGroupGeneratorOpen] = useState(false);
  const [groupDnaOpen, setGroupDnaOpen] = useState(false);
  // Text DNA: импорт готового материала, отдельный от всех генераторов.
  const [textDnaOpen, setTextDnaOpen] = useState(false);
  // Character DNA: отдельный генератор V2 (не заменяет классический).
  const [dnaOpen, setDnaOpen] = useState(false);
  const [draggedFile, setDraggedFile] = useState<File | null>(null);
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const [genreFilter, setGenreFilter] = useState("all");
  const [isWindowDragOver, setIsWindowDragOver] = useState(false);

  // Имя активной персоны: им заменяем {{user}} при импорте карточек.
  const userProfile = useLiveQuery(() => getUserProfile(), []);

  const id = useId();

  const handleSortChange = (next: SortOrder) => {
    setSortOrder(next);
    localStorage.setItem("nocturne_sort_order", next);
  };

  const handleViewModeChange = (next: ViewMode) => {
    setViewMode(next);
    localStorage.setItem("nocturne_view_mode", next);
  };

  const openCreate = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openImport = () => {
    setDraggedFile(null);
    setImportModalOpen(true);
  };

  // Запрос может прийти одновременно с открытием библиотеки.
  useEffect(() => {
    if (!createIntent) return;
    if (createIntent.kind === "group") setGroupPickerOpen(true);
    else if (createIntent.kind === "import") openImport();
    else setCreateSheetOpen(true);
    onConsumeCreateIntent(createIntent);
  }, [createIntent, onConsumeCreateIntent]);

  const normalizedQuery = normalizeSearch(query);
  const loading = characters === undefined;
  // «Избранное» из меню слева — тот же фильтр, что и чип на странице.
  const activeFilter = favoritesOnly ? "favorites" : genreFilter;

  const genres = useMemo(() => {
    const set = new Set<string>();
    (characters ?? []).forEach((c) => {
      if (c.genre?.trim()) set.add(c.genre.trim());
    });
    return Array.from(set);
  }, [characters]);

  const visibleCharacters = useMemo(() => {
    if (!characters) return [];

    const filtered = characters.filter((character) => {
      if (activeFilter === "favorites" && !character.isFavorite) return false;
      if (
        activeFilter !== "all" &&
        activeFilter !== "favorites" &&
        character.genre?.trim().toLowerCase() !== activeFilter.toLowerCase()
      ) {
        return false;
      }

      if (!normalizedQuery) return true;

      const searchableText = normalizeSearch(
        [
          character.name,
          character.tagline,
          character.description ?? "",
          (character.tags ?? []).join(" "),
        ].join("\n")
      );

      return searchableText.includes(normalizedQuery);
    });

    return filtered.sort((a, b) => {
      const aPinned = !!a.isPinned;
      const bPinned = !!b.isPinned;
      if (aPinned !== bPinned) return aPinned ? -1 : 1;

      if (sortOrder === "name") {
        return NAME_COLLATOR.compare(a.name, b.name);
      }
      if (sortOrder === "newest") {
        return b.createdAt - a.createdAt;
      }
      return a.createdAt - b.createdAt;
    });
  }, [characters, normalizedQuery, activeFilter, sortOrder]);

  /** Пишет карточку в базу, подстраховывая дату создания. */
  const persistCharacter = async (character: Character) => {
    await db.characters.put(
      sanitizeCharacter({
        ...character,
        createdAt: Number.isFinite(character.createdAt)
          ? character.createdAt
          : Date.now(),
      })
    );
  };

  const saveCharacter = async (character: Character) => {
    const isNew = !editing;

    // createdAt обязан быть числом: Dexie не показывает записи без ключа индекса
    // в orderBy("createdAt"), поэтому без страховки персонаж «терялся» в списке.
    await persistCharacter(character);

    // Персонаж создан в разделе «Избранное» — показываем его, а не пустой список.
    if (isNew && favoritesOnly && !character.isFavorite) {
      onRevealCreated?.();
    }

    setEditorOpen(false);
    setEditing(null);
  };

  /** Одиночный режим генератора из библиотеки: сохраняем и показываем карточку. */
  const handleApplySingle = async (generated: Partial<Character>) => {
    const saved = {
      ...emptyCharacter(),
      ...generated,
      id: newId(),
      createdAt: Date.now(),
    } as Character;

    await persistCharacter(saved);
    // Сразу показываем, кого придумала модель: оттуда видно и «Редактировать».
    setViewing(saved);
  };

  /**
   * AI-группа: сохраняем всех героев в библиотеку и сразу открываем общую
   * ветку — опенинг становится первым сообщением сцены.
   */
  const handleApplyGroup = async (group: GeneratedGroup, mysteryMode = false) => {
    const now = Date.now();

    const entries = group.characters.map((draft, index) => ({
      draft,
      character: sanitizeCharacter({
        ...emptyCharacter(),
        ...draft,
        id: newId(),
        firstMessage: draft.firstMessage || "*Молчит, глядя на тебя.*",
        initialStats: draft.initialStats ?? { ...DEFAULT_STATS },
        lorebook: draft.lorebook ?? [],
        createdAt: now + index,
      } as Character),
    }));
    const saved = entries.map((entry) => entry.character);

    if (saved.length < GROUP_SIZE_MIN) {
      throw new Error("Модель вернула слишком мало персонажей для сцены.");
    }

    const keyToCharacter = new Map<string, Character>();
    entries.forEach(({ draft, character }, index) => {
      keyToCharacter.set(draft.groupKey || `character_${index + 1}`, character);
      keyToCharacter.set(draft.name?.trim() || character.name, character);
    });

    const relations: SceneRelation[] = (group.relations ?? []).flatMap((relation) => {
      const from = keyToCharacter.get(relation.fromKey);
      const to = keyToCharacter.get(relation.toKey);
      if (!from || !to || from.id === to.id || !relation.text.trim()) return [];
      return [{
        id: newId(),
        from: from.id,
        to: to.id,
        text: relation.text.trim().slice(0, 400),
        updatedAt: now,
      }];
    });

    const [leader, ...rest] = saved;
    const session = await createGroupSession(leader, rest, {
      title: group.title,
      opening: group.opening,
      summary: group.summary,
      relations,
      persistCharacters: saved,
      mysteryMode,
    });

    onOpenSession(session.id);
  };

  /**
   * Character DNA (V2): модалка уже собрала полную карточку из blueprint —
   * сохраняем её целиком и сразу показываем. Классический генератор не задет.
   */
  const handleApplyV2 = async (character: Character, mysteryMode = false) => {
    const saved = sanitizeCharacter({
      ...character,
      createdAt: Number.isFinite(character.createdAt) ? character.createdAt : Date.now(),
    });

    if (mysteryMode) {
      // createSession пишет персонажа, сессию и первое сообщение одной
      // транзакцией, уже с mysteryMode=true до монтирования ChatView.
      const session = await createSession(saved, undefined, {
        persistCharacter: saved,
        mysteryMode: true,
      });
      if (favoritesOnly && !saved.isFavorite) onRevealCreated?.();
      onOpenSession(session.id);
      return;
    }

    await db.characters.put(saved);

    if (favoritesOnly && !saved.isFavorite) {
      onRevealCreated?.();
    }

    setViewing(saved);
  };

  /**
   * Text DNA: применяет уже извлечённые данные, а не запускает генератор.
   * Подготовленные id и поля совпадают с тем, что показывал предпросмотр;
   * single/group сохраняются атомарными действиями создания сессии.
   */
  const handleApplyTextDna = async (result: TextDnaResult, mysteryMode: boolean) => {
    if (result.prepared.mode === "single") {
      const saved = sanitizeCharacter(result.prepared.character);
      const session = await createSession(saved, result.prepared.title, {
        persistCharacter: saved,
        mysteryMode,
        summary: result.prepared.summary,
        directorNotes: result.prepared.directorNotes,
      });

      if (favoritesOnly && !saved.isFavorite) onRevealCreated?.();
      onOpenSession(session.id);
      return;
    }

    const prepared = result.prepared;
    if (
      prepared.characters.length < GROUP_SIZE_MIN ||
      prepared.characters.length > GROUP_SIZE_MAX
    ) {
      throw new Error(
        `Text DNA определил ${prepared.characters.length} основных участников. NOCTURNE поддерживает групповые сцены только на ${GROUP_SIZE_MIN}–${GROUP_SIZE_MAX} персонажей; ничего не сохранено.`
      );
    }

    const saved = prepared.characters.map((character) => sanitizeCharacter(character));
    const [leader, ...rest] = saved;
    const session = await createGroupSession(leader, rest, {
      title: prepared.title,
      opening: prepared.opening,
      summary: prepared.summary,
      directorNotes: prepared.directorNotes,
      relations: prepared.relations,
      persistCharacters: saved,
      mysteryMode,
    });

    if (favoritesOnly && saved.some((character) => !character.isFavorite)) {
      onRevealCreated?.();
    }
    onOpenSession(session.id);
  };

  const handleToggleFavorite = (characterId: string) => {
    void toggleCharacterFavorite(characterId).catch((err) => {
      console.error("Favorite toggle failed:", err);
    });
  };

  const handleTogglePin = async (characterId: string) => {
    const char = await db.characters.get(characterId);
    if (char) {
      await db.characters.update(characterId, { isPinned: !char.isPinned });
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (!isWindowDragOver) setIsWindowDragOver(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsWindowDragOver(false);
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsWindowDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && supportsCardImport(dropped)) {
      setDraggedFile(dropped);
      setImportModalOpen(true);
    }
  };

  // Способы создания из листа: лист закрывается, затем открывается нужное окно.
  const createActions: {
    group: string;
    items: { label: string; hint: string; icon: ReactNode; accent?: boolean; run: () => void }[];
  }[] = [
    {
      group: "С помощью модели",
      items: [
        {
          label: "Character DNA",
          hint: "Глубокий взрослый персонаж по вашим предпочтениям",
          icon: <Dna size={19} aria-hidden="true" />,
          accent: true,
          run: () => setDnaOpen(true),
        },
        {
          label: "Группа: Group DNA V2",
          hint: "2–4 героя сразу и общий опенинг сцены",
          icon: <Users size={19} aria-hidden="true" />,
          accent: true,
          run: () => setGroupDnaOpen(true),
        },
        {
          label: "Из готового текста",
          hint: "Извлечь персонажа или сцену из текста другой модели",
          icon: <FileText size={19} aria-hidden="true" />,
          accent: true,
          run: () => setTextDnaOpen(true),
        },
      ],
    },
    {
      group: "Сами",
      items: [
        {
          label: "Пустая карточка",
          hint: "Заполните всё вручную",
          icon: <Plus size={19} aria-hidden="true" />,
          run: openCreate,
        },
        {
          label: "Импорт карточки",
          hint: "SillyTavern, Chub, Risu: JSON или PNG",
          icon: <Upload size={19} aria-hidden="true" />,
          run: openImport,
        },
        {
          label: "Групповая сцена",
          hint: "Собрать сцену из готовых персонажей",
          icon: <UsersRound size={19} aria-hidden="true" />,
          run: () => setGroupPickerOpen(true),
        },
      ],
    },
  ];

  const runCreateAction = (run: () => void) => {
    setCreateSheetOpen(false);
    // Даём листу закрыться, чтобы следующее окно не легло поверх него.
    window.setTimeout(run, 180);
  };

  const filters = [
    { value: "all", label: "Все" },
    { value: "favorites", label: "Избранное" },
    ...genres.map((genre) => ({ value: genre, label: genre })),
  ];

  const pickFilter = (value: string) => {
    setGenreFilter(value);
    // Раздел «Избранное» из меню снимается, как только выбран другой фильтр.
    if (value !== "favorites" && favoritesOnly) onRevealCreated?.();
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative mx-auto w-full max-w-[1440px] px-4 pb-6 pt-[env(safe-area-inset-top)] lg:px-8 lg:pt-7"
    >
      {/* Оверлей при Drag-and-Drop файла на библиотеку */}
      {isWindowDragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-md">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-sheet p-8 text-center shadow-2xl">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/20 text-accent">
              <Upload size={32} />
            </div>
            <p className="text-base font-bold text-zinc-100">
              Отпустите файл для импорта персонажа
            </p>
            <p className="text-xs text-content-secondary">
              Архив NOCTURNE (.json), карточка Character Card (.json) или PNG с карточкой
            </p>
          </div>
        </div>
      )}

      <header className="flex h-14 items-center gap-2 lg:mb-2">
        <h1 className="min-w-0 flex-1 truncate text-[26px] font-bold tracking-tight text-content">
          {favoritesOnly ? "Избранное" : "Персонажи"}{" "}
          {characters && characters.length > 0 && (
            <span className="text-[15px] font-semibold text-content-muted">
              {visibleCharacters.length}
            </span>
          )}
        </h1>
        <button
          type="button"
          onClick={() => setCreateSheetOpen(true)}
          aria-haspopup="dialog"
          className="btn btn--primary rounded-full px-4"
        >
          <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
          <span>Создать</span>
        </button>
      </header>

      <div className="mt-1 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={18}
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-content-muted"
          />
          <input
            id={`${id}-search`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Имя, жанр или описание"
            aria-label="Поиск персонажей"
            className="h-[42px] w-full rounded-full border border-transparent bg-white/[0.06] pl-10 pr-10 text-[15px] text-content placeholder:text-content-muted focus:border-accent/50 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Очистить поиск"
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setViewSheetOpen(true)}
          aria-label="Вид и сортировка"
          title="Вид и сортировка"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-content-secondary transition-colors hover:text-content"
        >
          <SlidersHorizontal size={19} aria-hidden="true" />
        </button>
      </div>

      <div
        role="group"
        aria-label="Фильтр персонажей"
        className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-1 no-scrollbar lg:mx-0 lg:px-0"
      >
        {filters.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={activeFilter === item.value}
            onClick={() => pickFilter(item.value)}
            className="chip shrink-0"
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="mt-3.5">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={24} className="animate-spin text-accent" aria-hidden="true" />
          </div>
        ) : visibleCharacters.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/[0.1] px-6 py-12 text-center">
            <Users size={32} className="mx-auto text-content-muted" aria-hidden="true" />
            <h2 className="mt-4 text-base font-semibold text-content">Персонажи не найдены</h2>
            <p className="mt-1 text-sm text-content-secondary">
              Измените запрос или фильтр, создайте нового персонажа или импортируйте карточку.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={openImport} className="btn btn--secondary btn--sm">
                <Upload size={15} aria-hidden="true" />
                <span>Импорт</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateSheetOpen(true)}
                className="btn btn--primary btn--sm"
              >
                <Plus size={15} aria-hidden="true" />
                <span>Создать</span>
              </button>
            </div>
          </div>
        ) : viewMode === "list" ? (
          <ul className="glass-card overflow-hidden">
            {visibleCharacters.map((char) => {
              const isPinned = !!char.isPinned;
              return (
                <li key={char.id} className="glass-row flex items-center gap-1 pr-1.5">
                  <button
                    type="button"
                    onClick={() => setViewing(char)}
                    className="flex min-h-[68px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03]"
                  >
                    <Avatar src={char.avatarUrl} name={char.name} size={48} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[15px] font-semibold text-content">{char.name}</span>
                        {char.genre?.trim() && (
                          <span className="shrink-0 text-xs text-content-muted">· {char.genre.trim()}</span>
                        )}
                      </span>
                      {char.tagline && (
                        <span className="block truncate text-sm text-content-secondary">{char.tagline}</span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTogglePin(char.id)}
                    aria-pressed={isPinned}
                    aria-label={isPinned ? `Открепить ${char.name}` : `Закрепить ${char.name} вверху`}
                    className={cn(
                      "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors",
                      isPinned ? "text-accent-soft-text" : "text-content-muted hover:text-content"
                    )}
                  >
                    <Pin size={16} className={isPinned ? "rotate-45" : ""} fill={isPinned ? "currentColor" : "none"} aria-hidden="true" />
                  </button>
                  <FavoriteButton
                    isFavorite={!!char.isFavorite}
                    onToggle={() => handleToggleFavorite(char.id)}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 lg:gap-3.5 xl:grid-cols-5">
            {visibleCharacters.map((char) => (
              <PortraitCard
                key={char.id}
                character={char}
                onOpen={() => setViewing(char)}
                onToggleFavorite={() => handleToggleFavorite(char.id)}
                onTogglePin={() => void handleTogglePin(char.id)}
                className="h-[244px] lg:h-[280px]"
              />
            ))}
          </div>
        )}
      </div>

      {/* Лист «Создать персонажа»: все способы с пояснениями */}
      <Modal
        open={createSheetOpen}
        onClose={() => setCreateSheetOpen(false)}
        variant="sheet"
        size="md"
        title="Создать персонажа"
      >
        <div className="space-y-5">
          {createActions.map((section) => (
            <section key={section.group} className="space-y-2">
              <h3 className="section-label">{section.group}</h3>
              <div className="glass-card overflow-hidden">
                {section.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => runCreateAction(item.run)}
                    className="glass-row flex min-h-[64px] w-full items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03]"
                  >
                    <span
                      className={cn(
                        "flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl",
                        item.accent ? "bg-accent/[0.16] text-[#c4b5fd]" : "bg-white/[0.07] text-content"
                      )}
                    >
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-content">{item.label}</span>
                      <span className="block text-xs leading-snug text-content-secondary">{item.hint}</span>
                    </span>
                    <ChevronRight size={18} className="shrink-0 text-content-muted" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </Modal>

      {/* Лист «Вид и сортировка» */}
      <Modal
        open={viewSheetOpen}
        onClose={() => setViewSheetOpen(false)}
        variant="sheet"
        size="sm"
        title="Вид и сортировка"
      >
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="section-label">Вид</h3>
            <SegmentedControl
              label="Вид библиотеки"
              stretch
              value={viewMode}
              onChange={handleViewModeChange}
              options={[
                {
                  value: "grid",
                  label: (
                    <span className="inline-flex items-center gap-2">
                      <LayoutGrid size={16} aria-hidden="true" />
                      Карточки
                    </span>
                  ),
                },
                {
                  value: "list",
                  label: (
                    <span className="inline-flex items-center gap-2">
                      <List size={16} aria-hidden="true" />
                      Список
                    </span>
                  ),
                },
              ]}
            />
          </section>
          <section className="space-y-2">
            <h3 className="section-label">Порядок</h3>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Порядок персонажей">
              {(
                [
                  ["recommended", "Как добавлены"],
                  ["newest", "Сначала новые"],
                  ["name", "По имени"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={sortOrder === value}
                  onClick={() => handleSortChange(value)}
                  className="chip chip--lg"
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-content-muted">Закреплённые всегда наверху.</p>
          </section>
        </div>
      </Modal>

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

      <GroupSceneModal
        open={groupPickerOpen}
        onClose={() => setGroupPickerOpen(false)}
        onOpenGenerator={() => setGroupGeneratorOpen(true)}
        onCreated={(sessionId) => onOpenSession(sessionId)}
      />

      <CharacterGeneratorModal
        open={groupGeneratorOpen}
        onClose={() => setGroupGeneratorOpen(false)}
        onApply={handleApplySingle}
        onApplyGroup={handleApplyGroup}
        initialMode="group"
      />

      <GroupGeneratorModal
        open={groupDnaOpen}
        onClose={() => setGroupDnaOpen(false)}
        onApplyGroup={handleApplyGroup}
      />

      <GeneratorV2Modal
        open={dnaOpen}
        onClose={() => setDnaOpen(false)}
        onApply={handleApplyV2}
      />

      <TextDnaModal
        open={textDnaOpen}
        onClose={() => setTextDnaOpen(false)}
        onApply={handleApplyTextDna}
        onOpenSession={onOpenSession}
      />

      <CharacterImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        initialFile={draggedFile}
        userName={userProfile?.name}
        onSuccess={async (characterId) => {
          setImportModalOpen(false);
          const importedChar = await db.characters.get(characterId);
          if (importedChar) {
            setViewing(importedChar);
          }
        }}
      />
    </div>
  );
}

import type { ReactNode } from "react";
import { ChevronLeft, Search, X } from "lucide-react";
import { Avatar } from "../common/Avatar";
import { cn } from "../../utils/cn";
import type { Character } from "../../types";

/**
 * Шапка раздела «Мир и память»: заголовок, пояснение, действие справа.
 * С `onBack` на телефоне это подэкран главной: стрелка «назад» и заголовок
 * помельче, как у подэкранов настроек; на десктопе раздел открыт из меню.
 */
export function KnowledgeHeader({
  title,
  subtitle,
  action,
  onBack,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
  onBack?: () => void;
}) {
  return (
    <header className="pt-[env(safe-area-inset-top)]">
      <div className={cn("flex min-h-14 items-center", onBack ? "gap-1 lg:gap-3" : "gap-3")}>
        {onBack && (
          // Обёртка прячет кнопку на десктопе: .btn задаёт display и перебивает lg:hidden.
          <span className="-ml-2.5 lg:hidden">
            <button type="button" onClick={onBack} aria-label="Назад" className="btn btn--ghost btn--round">
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
          </span>
        )}
        <h1
          className={cn(
            "min-w-0 flex-1 truncate font-bold tracking-tight text-content",
            onBack ? "text-lg lg:text-[26px]" : "text-[26px]"
          )}
        >
          {title}
        </h1>
        {action}
      </div>
      <p className="-mt-1 text-sm leading-relaxed text-content-secondary">{subtitle}</p>
    </header>
  );
}

export function KnowledgeSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <Search
        size={18}
        aria-hidden="true"
        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-content-muted"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-[42px] w-full rounded-full border border-transparent bg-white/[0.06] pl-10 pr-10 text-[15px] text-content placeholder:text-content-muted focus:border-accent/50 focus:outline-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Очистить поиск"
          className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-content-muted hover:text-content"
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Фильтр по персонажу чипами с аватаром и числом записей. Показывает только
 * тех, у кого записи есть: пустые чипы лишь занимали бы место.
 */
export function CharacterFilterChips({
  items,
  value,
  onChange,
  total,
}: {
  items: { character: Character; count: number }[];
  value: string;
  onChange: (value: string) => void;
  total: number;
}) {
  if (items.length < 2) return null;

  return (
    <div role="group" aria-label="Персонаж" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
      <button type="button" aria-pressed={value === "all"} onClick={() => onChange("all")} className="chip shrink-0">
        Все · {total}
      </button>
      {items.map(({ character, count }) => (
        <button
          key={character.id}
          type="button"
          aria-pressed={value === character.id}
          onClick={() => onChange(character.id)}
          className="chip shrink-0 pl-1"
        >
          <Avatar src={character.avatarUrl} name={character.name} size={24} />
          <span className="max-w-[9rem] truncate">{character.name}</span>
          <span className="text-content-muted">{count}</span>
        </button>
      ))}
    </div>
  );
}

/** Группа записей одного персонажа: аватар и имя один раз над списком. */
export function CharacterGroup({
  character,
  count,
  action,
  children,
}: {
  character: Character;
  count: number;
  /** Ссылка справа вместо счётчика: «Править в карточке». */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={character.name} className="space-y-2">
      <div className="flex min-h-9 items-center gap-2.5 px-1">
        <Avatar src={character.avatarUrl} name={character.name} size={30} />
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-content">{character.name}</h2>
        {action ?? <span className="text-xs tabular-nums text-content-muted">{count}</span>}
      </div>
      <div className="glass-card overflow-hidden">{children}</div>
    </section>
  );
}

export function KnowledgeEmpty({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-white/[0.1] px-6 py-12 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 text-accent">
        {icon}
      </span>
      <h2 className="text-base font-semibold text-content">{title}</h2>
      <p className="mt-1 max-w-md text-sm leading-relaxed text-content-secondary">{text}</p>
    </div>
  );
}

/**
 * Группирует записи по персонажу, сохраняя порядок первого появления.
 * Возвращает и группы, и счётчики для чипов (по всему списку, без фильтра).
 */
export function groupByCharacter<T extends { character: Character }>(items: T[]) {
  const groups = new Map<string, { character: Character; items: T[] }>();
  for (const item of items) {
    const group = groups.get(item.character.id);
    if (group) group.items.push(item);
    else groups.set(item.character.id, { character: item.character, items: [item] });
  }
  return Array.from(groups.values());
}

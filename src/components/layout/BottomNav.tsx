import {
  House,
  MessagesSquare,
  Users,
  BookOpen,
  Settings,
  UserCircle2,
} from "lucide-react";
import { cn } from "../../utils/cn";

export type TabKey =
  | "home"
  | "chats"
  | "characters"
  | "scenarios"
  | "settings"
  | "persona"
  | "memory"
  | "diary"
  | "lore"
  | "studio"
  | "backup";

interface BottomNavProps {
  active: TabKey;
  onChange: (tab: TabKey) => void;
}

const TABS: {
  key: TabKey;
  label: string;
  icon: typeof House;
  compactLabel?: string;
}[] = [
  { key: "home", label: "Главная", icon: House },
  { key: "chats", label: "Чаты", icon: MessagesSquare },
  { key: "characters", label: "Персонажи", compactLabel: "Герои", icon: Users },
  { key: "scenarios", label: "Сценарии", icon: BookOpen },
  { key: "persona", label: "Персона", icon: UserCircle2 },
  { key: "settings", label: "Настройки", icon: Settings },
];

export function BottomNav({ active, onChange }: BottomNavProps) {
  return (
    <nav
      aria-label="Мобильная навигация"
      className={cn(
        "fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 lg:hidden",
        "rounded-[22px] border border-white/[0.08] bg-[rgba(16,20,29,0.94)] p-1.5",
        "shadow-[0_16px_40px_-8px_rgba(0,0,0,0.7)] backdrop-blur-xl"
      )}
    >
      <div className="mx-auto grid w-full grid-cols-6 gap-0.5 sm:gap-1">
        {TABS.map(({ key, label, compactLabel, icon: Icon }) => {
          const isActive =
            active === key ||
            (key === "settings" && active === "backup");

          return (
            <button
              key={key}
              type="button"
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onChange(key)}
              className={cn(
                "flex min-h-[50px] min-w-0 flex-col items-center justify-center gap-[3px] rounded-2xl py-1 text-[10px] font-semibold transition-colors duration-200 sm:text-[11px]",
                isActive
                  ? "bg-accent/[0.16] text-accent-soft-text"
                  : "text-content-secondary hover:bg-white/[0.04] hover:text-content"
              )}
            >
              <Icon
                size={20}
                strokeWidth={isActive ? 2.2 : 1.8}
                aria-hidden="true"
                className="shrink-0"
              />
              <span className={cn("max-w-full truncate", compactLabel && "hidden sm:block")}>{label}</span>
              {compactLabel && <span className="max-w-full truncate sm:hidden">{compactLabel}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

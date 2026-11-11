import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../utils/cn";

interface ResizableColumnProps {
  /** Ключ localStorage: ширина запоминается между заходами. */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  label: string;
  className?: string;
  children: ReactNode;
}

function readWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved > 0) return Math.min(max, Math.max(min, saved));
  } catch {
    // Хранилище недоступно (приватный режим) — просто ширина по умолчанию.
  }
  return fallback;
}

/**
 * Колонка с ручкой на правой границе: тянется мышью или пальцем, с клавиатуры —
 * стрелками (Shift — крупным шагом), двойной щелчок возвращает ширину по умолчанию.
 */
export function ResizableColumn({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  label,
  className,
  children,
}: ResizableColumnProps) {
  const [width, setWidth] = useState(() => readWidth(storageKey, defaultWidth, minWidth, maxWidth));
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; width: number } | null>(null);

  const clamp = (value: number) => Math.round(Math.min(maxWidth, Math.max(minWidth, value)));

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(width));
    } catch {
      // Не запомнилось — не страшно.
    }
  }, [storageKey, width]);

  useEffect(() => {
    if (!dragging) return;

    const onMove = (event: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      setWidth(clamp(start.width + event.clientX - start.x));
    };
    const onUp = () => setDragging(false);

    // Пока тянем, текст не выделяется, а курсор не прыгает между элементами.
    const previousSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      document.body.style.userSelect = previousSelect;
      document.body.style.cursor = previousCursor;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    // clamp зависит только от неизменных границ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft") setWidth((prev) => clamp(prev - step));
    else if (event.key === "ArrowRight") setWidth((prev) => clamp(prev + step));
    else if (event.key === "Home") setWidth(minWidth);
    else if (event.key === "End") setWidth(maxWidth);
    else return;
    event.preventDefault();
  };

  return (
    <div className={cn("relative shrink-0", className)} style={{ width }}>
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={0}
        title="Потяните, чтобы изменить ширину. Двойной щелчок — по умолчанию"
        onPointerDown={(event) => {
          event.preventDefault();
          startRef.current = { x: event.clientX, width };
          setDragging(true);
        }}
        onDoubleClick={() => setWidth(clamp(defaultWidth))}
        onKeyDown={onKeyDown}
        className="group/resize absolute -right-1.5 top-0 z-20 flex h-full w-3 cursor-col-resize justify-center outline-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-full w-px transition-colors",
            dragging ? "bg-accent" : "bg-white/[0.06] group-hover/resize:bg-accent/60 group-focus-visible/resize:bg-accent"
          )}
        />
      </div>
    </div>
  );
}

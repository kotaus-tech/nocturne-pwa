import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { updatePinnedSessionsOrder } from "../../db";
import type { ChatSession } from "../../types";
import { cn } from "../../utils/cn";
import { PinnedChatDragHandle, type PinnedChatGesture } from "./PinnedChatDragHandle";

const SCROLL_EDGE_PX = 56;
const MAX_SCROLL_SPEED = 16;

interface DragState {
  ids: string[];
  index: number;
  centers: number[];
  height: number;
  startY: number;
  clientY: number;
  scrollContainer: HTMLElement | null;
  scrollStart: number;
  frame?: number;
}

interface DragPreview {
  drag: DragState;
  offset: number;
  target: number;
}

/** Граница между местами проходит посередине между исходными центрами строк. */
export function pinnedDropIndex(centers: readonly number[], from: number, offset: number): number {
  const y = centers[from] + offset;
  for (let index = 0; index < centers.length - 1; index++) {
    if (y < (centers[index] + centers[index + 1]) / 2) return index;
  }
  return centers.length - 1;
}

function reorderIds(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

function previewOffset({ drag, target, offset }: DragPreview, index: number): number {
  if (index === drag.index) return offset;
  if (index > drag.index && index <= target) return -drag.height;
  if (index < drag.index && index >= target) return drag.height;
  return 0;
}

function currentOffset(drag: DragState): number {
  return drag.clientY - drag.startY + (drag.scrollContainer?.scrollTop ?? 0) - drag.scrollStart;
}

function scrollNearEdge(list: HTMLElement, container: HTMLElement, clientY: number) {
  const viewport = container.getBoundingClientRect();
  const top = Math.max(0, viewport.top);
  // В мобильном main нижний отступ резервирует место для фиксированной навигации.
  const bottomInset = container.tagName === "MAIN" ? parseFloat(getComputedStyle(container).paddingBottom) : 0;
  const bottom = Math.min(window.innerHeight, viewport.bottom) - bottomInset;
  const edge = Math.min(SCROLL_EDGE_PX, (bottom - top) / 2);
  if (edge <= 0) return;
  const bounds = list.getBoundingClientRect();
  if (clientY < top + edge && bounds.top < top) {
    container.scrollTop -= Math.min(MAX_SCROLL_SPEED, (top + edge - clientY) / 3);
  } else if (clientY > bottom - edge && bounds.bottom > bottom) {
    container.scrollTop += Math.min(MAX_SCROLL_SPEED, (clientY - bottom + edge) / 3);
  }
}

export function PinnedChatsList({ sessions, renderRow }: {
  sessions: ChatSession[];
  renderRow: (session: ChatSession, handle: ReactNode) => ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const activeDrag = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [saveError, setSaveError] = useState(false);

  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  const databaseIds = sessions.map(({ id }) => id);
  const hasSameMembers = (ids: string[]) => ids.length === sessionById.size && ids.every((id) => sessionById.has(id));
  const optimisticIds = pendingOrder && hasSameMembers(pendingOrder) ? pendingOrder : databaseIds;
  // Пока палец на экране, ручка остаётся в исходном DOM-узле, а строки сдвигаются transform.
  const displayIds = preview && hasSameMembers(preview.drag.ids) ? preview.drag.ids : optimisticIds;

  const clearDrag = useCallback(() => {
    const drag = activeDrag.current;
    if (drag?.frame !== undefined) cancelAnimationFrame(drag.frame);
    activeDrag.current = null;
  }, []);

  useLayoutEffect(() => clearDrag, [clearDrag]);
  useLayoutEffect(() => {
    if (activeDrag.current && !hasSameMembers(activeDrag.current.ids)) {
      clearDrag();
      setPreview(null);
    }
    if (pendingOrder && (!hasSameMembers(pendingOrder) || pendingOrder.every((id, index) => id === databaseIds[index]))) {
      setPendingOrder(null);
    }
  });

  const showPreview = (drag: DragState) => {
    const offset = currentOffset(drag);
    setPreview((current) => current?.drag === drag && current.offset === offset
      ? current
      : { drag, offset, target: pinnedDropIndex(drag.centers, drag.index, offset) });
  };

  const scrollDuringDrag = (drag: DragState) => {
    const list = listRef.current;
    if (activeDrag.current !== drag || !list || !drag.scrollContainer) return;
    scrollNearEdge(list, drag.scrollContainer, drag.clientY);
    showPreview(drag);
    drag.frame = requestAnimationFrame(() => scrollDuringDrag(drag));
  };

  const handleGesture = (id: string, gesture: PinnedChatGesture) => {
    const drag = activeDrag.current;
    if (gesture.type === "start") {
      const list = listRef.current;
      const index = displayIds.indexOf(id);
      if (drag || !list || index < 0) return;
      const rows = Array.from(list.children) as HTMLElement[];
      const scrollContainer = list.closest<HTMLElement>(".overflow-y-auto");
      const next: DragState = {
        ids: displayIds, index, centers: rows.map((row) => row.offsetTop + row.offsetHeight / 2),
        height: rows[index].offsetHeight,
        startY: gesture.clientY, clientY: gesture.clientY,
        scrollContainer, scrollStart: scrollContainer?.scrollTop ?? 0,
      };
      activeDrag.current = next;
      setSaveError(false);
      showPreview(next);
      return;
    }
    if (!drag || drag.ids[drag.index] !== id) return;
    if (gesture.type === "move") {
      drag.clientY = gesture.clientY;
      showPreview(drag);
      if (drag.scrollContainer && drag.frame === undefined) {
        drag.frame = requestAnimationFrame(() => scrollDuringDrag(drag));
      }
      return;
    }
    clearDrag();
    setPreview(null);
    if (gesture.type !== "end" || !hasSameMembers(drag.ids)) return;

    const target = pinnedDropIndex(drag.centers, drag.index, currentOffset(drag));
    if (target === drag.index) return;
    const order = reorderIds(drag.ids, drag.index, target);
    setPendingOrder(order);
    void updatePinnedSessionsOrder(order).catch(() => {
      setPendingOrder((current) => current === order ? null : current);
      setSaveError(true);
    });
  };

  return (
    <>
      <ul ref={listRef} className="relative select-none" aria-label="Закреплённые чаты">
        {displayIds.map((id, index) => {
          const dragged = preview?.drag.ids[preview.drag.index] === id;
          const y = preview ? previewOffset(preview, index) : 0;
          return (
            <li
              key={id}
              className={cn(
                "relative",
                dragged && "z-30 rounded-2xl bg-panel shadow-xl",
                preview && !dragged && "transition-transform duration-150 ease-out motion-reduce:transition-none"
              )}
              style={{ transform: y ? `translateY(${y}px)` : undefined }}
            >
              {renderRow(sessionById.get(id)!, <PinnedChatDragHandle onGesture={(gesture) => handleGesture(id, gesture)} />)}
            </li>
          );
        })}
      </ul>
      {saveError && <p role="alert" className="mx-3 mb-2 text-xs text-danger">Не удалось сохранить порядок закреплённых чатов.</p>}
    </>
  );
}

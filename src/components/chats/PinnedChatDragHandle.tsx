import { useEffect, useRef } from "react";
import { GripVertical } from "lucide-react";

const HOLD_MS = 350;
const MOVE_TOLERANCE_PX = 8;

export function bindPinnedChatDragHandle(handle: HTMLElement, startDrag: (event: PointerEvent) => void): () => void {
  let touch: { down: PointerEvent; timer: ReturnType<typeof setTimeout>; ready: boolean } | undefined;

  const reset = () => {
    if (touch) clearTimeout(touch.timer);
    touch = undefined;
    delete handle.dataset.dragReady;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (event.pointerType !== "touch") {
      startDrag(event);
      return;
    }

    reset();
    const timer = setTimeout(() => {
      if (touch?.down !== event) return;
      touch.ready = true;
      handle.dataset.dragReady = "";
      startDrag(event);
    }, HOLD_MS);
    touch = { down: event, timer, ready: false };
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!touch || touch.ready || touch.down.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - touch.down.clientX, event.clientY - touch.down.clientY) >= MOVE_TOLERANCE_PX) {
      reset();
    }
  };

  const onPointerEnd = (event: PointerEvent) => {
    if (touch?.down.pointerId === event.pointerId) reset();
  };

  // touch-action действует с начала жеста. Пока ждём удержания, браузер
  // может начать нативную прокрутку. После удержания перехватываем движение.
  const onTouchMove = (event: TouchEvent) => {
    if (touch?.ready && event.touches.length === 1 && event.cancelable) event.preventDefault();
  };
  const onContextMenu = (event: MouseEvent) => {
    if (touch) event.preventDefault();
  };

  handle.addEventListener("pointerdown", onPointerDown);
  handle.addEventListener("pointermove", onPointerMove);
  handle.addEventListener("pointerup", onPointerEnd);
  handle.addEventListener("pointercancel", onPointerEnd);
  handle.addEventListener("lostpointercapture", onPointerEnd);
  handle.addEventListener("touchmove", onTouchMove, { passive: false });
  handle.addEventListener("contextmenu", onContextMenu);
  return () => {
    reset();
    handle.removeEventListener("pointerdown", onPointerDown);
    handle.removeEventListener("pointermove", onPointerMove);
    handle.removeEventListener("pointerup", onPointerEnd);
    handle.removeEventListener("pointercancel", onPointerEnd);
    handle.removeEventListener("lostpointercapture", onPointerEnd);
    handle.removeEventListener("touchmove", onTouchMove);
    handle.removeEventListener("contextmenu", onContextMenu);
  };
}

export function PinnedChatDragHandle({ startDrag }: { startDrag: (event: PointerEvent) => void }) {
  const handleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handle = handleRef.current;
    if (handle) return bindPinnedChatDragHandle(handle, startDrag);
  }, [startDrag]);

  return (
    <div
      ref={handleRef}
      className="flex h-10 w-5 shrink-0 touch-auto cursor-grab items-center justify-center rounded-lg text-content-muted opacity-60 transition-opacity [-webkit-touch-callout:none] hover:text-accent group-hover/row:opacity-100 active:cursor-grabbing data-[drag-ready]:bg-accent/15 data-[drag-ready]:text-accent data-[drag-ready]:opacity-100"
      title="Зажмите и перетащите для изменения порядка"
    >
      <GripVertical size={15} aria-hidden="true" className="pointer-events-none" />
    </div>
  );
}

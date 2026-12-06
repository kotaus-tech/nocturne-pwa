import { useEffect, useLayoutEffect, useRef } from "react";
import { GripVertical } from "lucide-react";

const HOLD_MS = 350;
const MOVE_TOLERANCE_PX = 8;

export type PinnedChatGesture =
  | { type: "start" | "move"; clientY: number }
  | { type: "end" | "cancel" };

export function bindPinnedChatDragHandle(handle: HTMLElement, dispatch: (gesture: PinnedChatGesture) => void): () => void {
  let touch: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; active: boolean } | undefined;
  let pointerId: number | undefined;

  const finish = (type: "end" | "cancel") => {
    const active = touch?.active || pointerId !== undefined;
    if (touch) clearTimeout(touch.timer);
    touch = undefined;
    const captured = pointerId;
    pointerId = undefined;
    if (captured !== undefined && handle.hasPointerCapture(captured)) handle.releasePointerCapture(captured);
    delete handle.dataset.dragReady;
    if (active) dispatch({ type });
  };

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) {
      finish("cancel");
      return;
    }
    if (touch || pointerId !== undefined) return;
    const { identifier: id, clientX: x, clientY: y } = event.changedTouches[0];
    const timer = setTimeout(() => {
      if (!touch || touch.id !== id) return;
      touch.active = true;
      handle.dataset.dragReady = "";
      dispatch({ type: "start", clientY: y });
    }, HOLD_MS);
    touch = { id, x, y, timer, active: false };
  };

  // На сенсоре удержание и движение идут по Touch Events. До удержания
  // браузер прокручивает список, после — отменяем прокрутку первым touchmove.
  const onTouchMove = (event: TouchEvent) => {
    if (!touch) return;
    const position = Array.from(event.touches).find(({ identifier }) => identifier === touch?.id);
    if (!position || event.touches.length !== 1 || !event.cancelable) {
      finish("cancel");
      return;
    }
    if (touch.active) {
      event.preventDefault();
      dispatch({ type: "move", clientY: position.clientY });
    } else if (Math.hypot(position.clientX - touch.x, position.clientY - touch.y) >= MOVE_TOLERANCE_PX) {
      finish("cancel");
    }
  };

  const onTouchEnd = (event: TouchEvent) => {
    const position = Array.from(event.changedTouches).find(({ identifier }) => identifier === touch?.id);
    if (!position) return;
    if (touch?.active) dispatch({ type: "move", clientY: position.clientY });
    finish("end");
  };
  const onTouchCancel = () => finish("cancel");

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !event.isPrimary || event.button !== 0 || touch || pointerId !== undefined) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    pointerId = event.pointerId;
    handle.dataset.dragReady = "";
    dispatch({ type: "start", clientY: event.clientY });
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId === pointerId) dispatch({ type: "move", clientY: event.clientY });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    onPointerMove(event);
    finish("end");
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish("cancel");
  };
  const onContextMenu = (event: MouseEvent) => {
    if (touch) event.preventDefault();
  };

  const view = handle.ownerDocument.defaultView;
  handle.addEventListener("touchstart", onTouchStart, { passive: true });
  handle.addEventListener("touchmove", onTouchMove, { passive: false });
  handle.addEventListener("touchend", onTouchEnd);
  handle.addEventListener("touchcancel", onTouchCancel);
  handle.addEventListener("pointerdown", onPointerDown);
  handle.addEventListener("pointermove", onPointerMove);
  handle.addEventListener("pointerup", onPointerUp);
  handle.addEventListener("pointercancel", onPointerCancel);
  handle.addEventListener("lostpointercapture", onPointerCancel);
  handle.addEventListener("contextmenu", onContextMenu);
  view?.addEventListener("blur", onTouchCancel);

  return () => {
    handle.removeEventListener("touchstart", onTouchStart);
    handle.removeEventListener("touchmove", onTouchMove);
    handle.removeEventListener("touchend", onTouchEnd);
    handle.removeEventListener("touchcancel", onTouchCancel);
    handle.removeEventListener("pointerdown", onPointerDown);
    handle.removeEventListener("pointermove", onPointerMove);
    handle.removeEventListener("pointerup", onPointerUp);
    handle.removeEventListener("pointercancel", onPointerCancel);
    handle.removeEventListener("lostpointercapture", onPointerCancel);
    handle.removeEventListener("contextmenu", onContextMenu);
    view?.removeEventListener("blur", onTouchCancel);
    finish("cancel");
  };
}

export function PinnedChatDragHandle({ onGesture }: { onGesture: (gesture: PinnedChatGesture) => void }) {
  const handleRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onGesture);
  useLayoutEffect(() => { callbackRef.current = onGesture; }, [onGesture]);

  useEffect(() => {
    const handle = handleRef.current;
    if (handle) return bindPinnedChatDragHandle(handle, (gesture) => callbackRef.current(gesture));
  }, []);

  return (
    <div
      ref={handleRef}
      className="flex h-10 w-5 shrink-0 touch-auto cursor-grab items-center justify-center rounded-lg text-content-muted opacity-60 transition-opacity [-webkit-touch-callout:none] hover:text-accent group-hover/row:opacity-100 data-[drag-ready]:cursor-grabbing data-[drag-ready]:bg-accent/15 data-[drag-ready]:text-accent data-[drag-ready]:opacity-100"
      title="Зажмите и перетащите для изменения порядка"
    >
      <GripVertical size={15} aria-hidden="true" className="pointer-events-none" />
    </div>
  );
}

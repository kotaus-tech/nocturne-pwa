import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindPinnedChatDragHandle, type PinnedChatGesture } from "../src/components/chats/PinnedChatDragHandle";
import { pinnedDropIndex } from "../src/components/chats/PinnedChatsList";

function pointer(type: string, fields: Partial<PointerEvent> = {}): PointerEvent {
  return Object.assign(new Event(type), {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 20,
    clientY: 40,
    ...fields,
  }) as PointerEvent;
}

function touch(type: string, y: number, cancelable = true): Event {
  const changedTouches = [{ identifier: 1, clientX: 20, clientY: y }];
  const touches = type === "touchend" || type === "touchcancel" ? [] : changedTouches;
  return Object.assign(new Event(type, { cancelable }), { touches, changedTouches });
}

function setup() {
  const handle = Object.assign(new EventTarget(), {
    dataset: {} as DOMStringMap,
    ownerDocument: { defaultView: null },
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  const dispatch = vi.fn<(gesture: PinnedChatGesture) => void>();
  const dispose = bindPinnedChatDragHandle(handle as unknown as HTMLElement, dispatch);
  return { handle, dispatch, dispose };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("перетаскивание закреплённого чата", () => {
  it("оставляет быстрый свайп по ручке браузеру и отменяет захват", () => {
    const { handle, dispatch } = setup();
    handle.dispatchEvent(touch("touchstart", 40));
    expect(handle.dispatchEvent(touch("touchmove", 65))).toBe(true);

    vi.advanceTimersByTime(600);
    expect(dispatch).not.toHaveBeenCalled();
    expect(handle.dataset.dragReady).toBeUndefined();
  });

  it("держит захват после потери pointer capture и нескольких перемещений до настоящего touchend", () => {
    const { handle, dispatch } = setup();
    handle.dispatchEvent(touch("touchstart", 40));
    vi.advanceTimersByTime(200);
    expect(handle.dispatchEvent(touch("touchmove", 43))).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "start", clientY: 40 });
    expect(handle.dataset.dragReady).toBe("");
    expect(handle.dispatchEvent(touch("touchmove", 120))).toBe(false);
    handle.dispatchEvent(pointer("lostpointercapture"));
    handle.dispatchEvent(pointer("pointercancel"));
    expect(handle.dispatchEvent(touch("touchmove", 205))).toBe(false);
    expect(handle.dispatchEvent(touch("touchmove", 280))).toBe(false);
    expect(handle.dataset.dragReady).toBe("");
    expect(dispatch.mock.calls.map(([gesture]) => gesture.type)).toEqual(["start", "move", "move", "move"]);

    handle.dispatchEvent(touch("touchend", 300));
    expect(dispatch).toHaveBeenNthCalledWith(5, { type: "move", clientY: 300 });
    expect(dispatch).toHaveBeenLastCalledWith({ type: "end" });
    expect(handle.dataset.dragReady).toBeUndefined();
    expect(handle.dispatchEvent(touch("touchmove", 320))).toBe(true);
  });

  it.each(["touchend", "touchcancel"])("отменяет ожидание при %s", (end) => {
    const { handle, dispatch } = setup();
    handle.dispatchEvent(touch("touchstart", 40));
    handle.dispatchEvent(touch(end, 40));
    vi.advanceTimersByTime(600);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("отменяет активный жест при touchcancel без сохранения порядка", () => {
    const { handle, dispatch } = setup();
    handle.dispatchEvent(touch("touchstart", 40));
    vi.advanceTimersByTime(400);
    handle.dispatchEvent(touch("touchmove", 140));
    handle.dispatchEvent(touch("touchcancel", 140));
    expect(dispatch).toHaveBeenLastCalledWith({ type: "cancel" });
    expect(handle.dataset.dragReady).toBeUndefined();
  });

  it("убирает таймер и обработчики при размонтировании", () => {
    const { handle, dispatch, dispose } = setup();
    handle.dispatchEvent(touch("touchstart", 40));
    dispose();
    handle.dispatchEvent(touch("touchstart", 40));
    vi.advanceTimersByTime(600);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("сразу начинает перетаскивание мышью и завершает его при отпускании", () => {
    const { handle, dispatch } = setup();
    handle.dispatchEvent(pointer("pointerdown", { pointerType: "mouse", button: 2 }));
    expect(dispatch).not.toHaveBeenCalled();
    handle.dispatchEvent(pointer("pointerdown", { pointerType: "mouse" }));
    expect(handle.setPointerCapture).toHaveBeenCalledWith(1);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "start", clientY: 40 });
    handle.dispatchEvent(pointer("pointerup", { pointerType: "mouse", clientY: 90 }));
    expect(dispatch).toHaveBeenNthCalledWith(2, { type: "move", clientY: 90 });
    expect(dispatch).toHaveBeenLastCalledWith({ type: "end" });
    expect(handle.releasePointerCapture).toHaveBeenCalledWith(1);
  });
});

describe("позиция закреплённого чата", () => {
  const centers = [38, 114, 190, 266];

  it("переносит первый чат вниз на несколько мест одним жестом, даже при резком движении", () => {
    expect([0, 40, 130, 195].map((offset) => pinnedDropIndex(centers, 0, offset))).toEqual([0, 1, 2, 3]);
    expect(pinnedDropIndex(centers, 0, 500)).toBe(3);
  });

  it("ставит любой чат первым при пересечении верхней границы и позволяет развернуться", () => {
    expect([-30, -40, -180, -300, -98].map((offset) => pinnedDropIndex(centers, 3, offset))).toEqual([3, 2, 1, 0, 2]);
  });

  it("считает места по реальным центрам строк разной высоты", () => {
    expect(pinnedDropIndex([35, 122, 214], 0, 43)).toBe(0);
    expect(pinnedDropIndex([35, 122, 214], 0, 44)).toBe(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindPinnedChatDragHandle } from "../src/components/chats/PinnedChatDragHandle";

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

function touchMove(): Event {
  return Object.assign(new Event("touchmove", { cancelable: true }), { touches: [{}] });
}

function setup() {
  const handle = Object.assign(new EventTarget(), { dataset: {} as DOMStringMap });
  const startDrag = vi.fn<(event: PointerEvent) => void>();
  const dispose = bindPinnedChatDragHandle(handle as unknown as HTMLElement, startDrag);
  return { handle, startDrag, dispose };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("перетаскивание закреплённого чата", () => {
  it("оставляет быстрый свайп по ручке браузеру и отменяет захват", () => {
    const { handle, startDrag } = setup();
    handle.dispatchEvent(pointer("pointerdown"));
    handle.dispatchEvent(pointer("pointermove", { clientY: 65 }));
    expect(handle.dispatchEvent(touchMove())).toBe(true);

    vi.advanceTimersByTime(600);
    expect(startDrag).not.toHaveBeenCalled();
    expect(handle.dataset.dragReady).toBeUndefined();
  });

  it("начинает перетаскивание после удержания и блокирует прокрутку только на время захвата", () => {
    const { handle, startDrag } = setup();
    const down = pointer("pointerdown");
    handle.dispatchEvent(down);
    handle.dispatchEvent(pointer("pointermove", { clientY: 43 }));
    vi.advanceTimersByTime(200);
    expect(startDrag).not.toHaveBeenCalled();
    expect(handle.dispatchEvent(touchMove())).toBe(true);

    vi.advanceTimersByTime(200);
    expect(startDrag).toHaveBeenCalledExactlyOnceWith(down);
    expect(handle.dataset.dragReady).toBe("");
    expect(handle.dispatchEvent(touchMove())).toBe(false);

    handle.dispatchEvent(pointer("pointerup"));
    expect(handle.dataset.dragReady).toBeUndefined();
    expect(handle.dispatchEvent(touchMove())).toBe(true);
  });

  it.each(["pointerup", "pointercancel", "lostpointercapture"])("отменяет ожидание при %s", (end) => {
    const { handle, startDrag } = setup();
    handle.dispatchEvent(pointer("pointerdown"));
    handle.dispatchEvent(pointer(end));
    vi.advanceTimersByTime(600);
    expect(startDrag).not.toHaveBeenCalled();
  });

  it("убирает таймер и обработчики при размонтировании", () => {
    const { handle, startDrag, dispose } = setup();
    handle.dispatchEvent(pointer("pointerdown"));
    dispose();
    handle.dispatchEvent(pointer("pointerdown"));
    vi.advanceTimersByTime(600);
    expect(startDrag).not.toHaveBeenCalled();
  });

  it("передаёт основную кнопку мыши в перетаскивание сразу", () => {
    const { handle, startDrag } = setup();
    handle.dispatchEvent(pointer("pointerdown", { pointerType: "mouse", button: 2 }));
    expect(startDrag).not.toHaveBeenCalled();
    const down = pointer("pointerdown", { pointerType: "mouse" });
    handle.dispatchEvent(down);
    expect(startDrag).toHaveBeenCalledExactlyOnceWith(down);
  });
});

import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  useId,
} from "react";
import { createPortal } from "react-dom";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from "framer-motion";
import { X } from "lucide-react";
import { cn } from "../../utils/cn";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /**
   * `fullscreen` — на телефоне окно занимает весь экран (крестик слева, как у
   * подэкрана), с `sm` становится обычным окном по центру. Для длинных форм:
   * редактор, генераторы, импорт.
   */
  variant?: "center" | "sheet" | "fullscreen";
  size?: "sm" | "md" | "lg";
  ariaLabel?: string;
  /** Фиолетовое свечение и градиент: для «витринных» окон (отношения). */
  glow?: boolean;
  /** Действие в шапке справа: «Сохранить», переключатель шагов. */
  headerAction?: ReactNode;
  /** Липкая нижняя панель под прокруткой: главное действие окна. */
  footer?: ReactNode;
}

interface ModalLayerProps extends Omit<ModalProps, "open"> {
  titleId: string;
}

interface ActiveModal {
  container: HTMLDivElement;
  panel: HTMLDivElement;
}

const activeModals: ActiveModal[] = [];
const previousInertValues = new Map<HTMLElement, boolean>();

let previousBodyOverflow = "";
let previousBodyOverflowPriority = "";

function getTopModal(): ActiveModal | undefined {
  return activeModals[activeModals.length - 1];
}

function updateBackgroundInert() {
  const topModal = getTopModal();

  for (const [element, previousValue] of previousInertValues) {
    element.inert = previousValue;
  }

  if (!topModal) {
    previousInertValues.clear();
    return;
  }

  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;

    if (!previousInertValues.has(child)) {
      previousInertValues.set(child, child.inert);
    }

    if (child === topModal.container) {
      child.inert = false;
    } else {
      child.inert = true;
    }
  }
}

function registerModal(modal: ActiveModal) {
  if (activeModals.length === 0) {
    previousBodyOverflow = document.body.style.getPropertyValue("overflow");
    previousBodyOverflowPriority =
      document.body.style.getPropertyPriority("overflow");

    document.body.style.setProperty("overflow", "hidden");
  }

  activeModals.push(modal);
  updateBackgroundInert();
}

function unregisterModal(modal: ActiveModal) {
  const index = activeModals.indexOf(modal);

  if (index !== -1) {
    activeModals.splice(index, 1);
  }

  updateBackgroundInert();

  if (activeModals.length === 0) {
    if (previousBodyOverflow) {
      document.body.style.setProperty(
        "overflow",
        previousBodyOverflow,
        previousBodyOverflowPriority
      );
    } else {
      document.body.style.removeProperty("overflow");
    }
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "area[href]",
    "button",
    "input:not([type='hidden'])",
    "select",
    "textarea",
    "[tabindex]",
    "[contenteditable='true']",
    "audio[controls]",
    "video[controls]",
    "summary",
  ].join(",");

  return Array.from(
    container.querySelectorAll<HTMLElement>(selector)
  ).filter((element) => {
    if (element.tabIndex < 0) return false;
    if (element.matches(":disabled")) return false;
    if (element.closest("[inert], [hidden]")) return false;
    if (element.getClientRects().length === 0) return false;

    const styles = window.getComputedStyle(element);

    return (
      styles.visibility !== "hidden" &&
      styles.display !== "none"
    );
  });
}

function focusWithoutScroll(element: HTMLElement | null) {
  if (!element) return;

  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

function ModalLayer({
  onClose,
  title,
  children,
  variant = "center",
  size = "md",
  ariaLabel = "Диалог",
  glow = false,
  headerAction,
  footer,
  titleId,
}: ModalLayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const backdropPointerDown = useRef(false);

  const reducedMotion = useReducedMotion();
  const isPresent = useIsPresent();
  const isPresentRef = useRef(isPresent);

  const [returnFocusElement] = useState<HTMLElement | null>(() =>
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  );

  useLayoutEffect(() => {
    closeRef.current = onClose;
    isPresentRef.current = isPresent;
  }, [onClose, isPresent]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const panel = panelRef.current;

    if (!container || !panel) return;

    const modal: ActiveModal = { container, panel };
    registerModal(modal);

    if (!panel.contains(document.activeElement)) {
      focusWithoutScroll(panel);
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (getTopModal() !== modal) return;

      if (event.key === "Escape") {
        if (event.isComposing || !isPresentRef.current) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        closeRef.current();
        return;
      }

      if (event.key !== "Tab") return;

      const focusable = getFocusableElements(panel);
      if (focusable.length === 0) {
        event.preventDefault();
        focusWithoutScroll(panel);
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;

      const focusIsOutside =
        !(activeElement instanceof Node) ||
        !panel.contains(activeElement);

      if (
        event.shiftKey &&
        (activeElement === first ||
          activeElement === panel ||
          focusIsOutside)
      ) {
        event.preventDefault();
        focusWithoutScroll(last);
        return;
      }

      if (
        !event.shiftKey &&
        (activeElement === last ||
          activeElement === panel ||
          focusIsOutside)
      ) {
        event.preventDefault();
        focusWithoutScroll(first);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (getTopModal() !== modal) return;
      const target = event.target;
      if (!(target instanceof Node) || !panel.contains(target)) {
        focusWithoutScroll(panel);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);

      const wasTopModal = getTopModal() === modal;
      unregisterModal(modal);

      if (!wasTopModal) return;

      const nextModal = getTopModal();
      const canRestoreOriginalFocus =
        returnFocusElement?.isConnected &&
        !returnFocusElement.closest("[inert]") &&
        !returnFocusElement.matches(":disabled") &&
        returnFocusElement.getClientRects().length > 0 &&
        (!nextModal || nextModal.panel.contains(returnFocusElement));

      if (canRestoreOriginalFocus) {
        focusWithoutScroll(returnFocusElement);
      } else if (nextModal) {
        focusWithoutScroll(nextModal.panel);
      }
    };
  }, [returnFocusElement]);

  const isSheet = variant === "sheet";
  const isFullscreen = variant === "fullscreen";

  const panelInitial = reducedMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        y: isSheet ? 20 : 10,
        scale: isSheet ? 1 : 0.985,
      };

  const panelExit = reducedMotion
    ? { opacity: 0 }
    : {
        opacity: 0,
        y: isSheet ? 16 : 8,
        scale: isSheet ? 1 : 0.99,
      };

  return (
    <motion.div
      ref={containerRef}
      className={cn(
        "fixed inset-0 z-50 flex justify-center overflow-hidden",
        "bg-[rgba(3,4,8,0.66)] backdrop-blur-md",
        "p-3 sm:p-6",
        isSheet
          ? "items-end pb-0 sm:items-center sm:pb-6"
          : isFullscreen
            ? "items-stretch p-0 sm:items-center sm:p-6"
            : "items-center"
      )}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.16 }}
      onPointerDown={(event) => {
        backdropPointerDown.current =
          event.target === event.currentTarget && event.button === 0;
      }}
      onPointerCancel={() => {
        backdropPointerDown.current = false;
      }}
      onClick={(event) => {
        const isBackdropClick =
          event.target === event.currentTarget && backdropPointerDown.current;
        backdropPointerDown.current = false;

        if (
          isBackdropClick &&
          isPresentRef.current &&
          getTopModal()?.container === containerRef.current
        ) {
          closeRef.current();
        }
      }}
    >
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        initial={panelInitial}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={panelExit}
        transition={{
          duration: reducedMotion ? 0 : 0.2,
          ease: [0.16, 1, 0.3, 1],
        }}
        className={cn(
          "relative flex min-h-0 w-full flex-col",
          !isFullscreen && "max-h-[92vh] sm:max-h-[88vh]",
          "overflow-hidden border text-content outline-none focus-visible:outline-none",
          glow
            ? "border-accent/25 bg-[linear-gradient(180deg,#1b1631_0%,#141824_60%)] shadow-[0_24px_70px_-12px_rgba(0,0,0,0.85),0_0_48px_-12px_rgba(139,92,246,0.4)]"
            : "border-white/[0.1] bg-sheet shadow-[0_24px_70px_-12px_rgba(0,0,0,0.8)]",
          isSheet
            ? "rounded-t-3xl sm:rounded-3xl"
            : isFullscreen
              ? "max-h-none border-0 sm:max-h-[88vh] sm:rounded-3xl sm:border"
              : "rounded-3xl",
          size === "sm" && "max-w-md",
          size === "md" && "max-w-lg",
          size === "lg" && "max-w-3xl"
        )}
      >
        {isSheet && (
          // Ручка нижнего листа: только на телефоне, где лист выезжает снизу.
          <div aria-hidden="true" className="flex shrink-0 justify-center pt-2.5 sm:hidden">
            <span className="h-1 w-10 rounded-full bg-white/20" />
          </div>
        )}

        <header
          className={cn(
            "relative z-10 flex shrink-0 items-center justify-between gap-3",
            isFullscreen
              ? "min-h-14 gap-1 py-1.5 pl-2 pr-3 pt-[max(6px,env(safe-area-inset-top))] sm:min-h-0 sm:gap-3 sm:px-5 sm:py-3.5"
              : "px-4 py-3 sm:px-5 sm:py-3.5",
            title && "border-b border-white/[0.06]"
          )}
        >
          <h2
            id={titleId}
            className={cn(
              title
                ? "min-w-0 flex-1 truncate text-base sm:text-lg font-bold tracking-tight text-zinc-100"
                : "sr-only"
            )}
          >
            {title || ariaLabel}
          </h2>

          <button
            type="button"
            aria-label="Закрыть диалог"
            onClick={() => {
              if (
                isPresentRef.current &&
                getTopModal()?.container === containerRef.current
              ) {
                closeRef.current();
              }
            }}
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full",
              isFullscreen
                ? "order-first h-11 w-11 text-content-secondary sm:order-last sm:h-10 sm:w-10 sm:bg-glass"
                : "order-last ml-auto h-10 w-10 bg-glass",
              "text-content-secondary transition-all",
              "hover:bg-glass-strong hover:text-content",
              "active:scale-95 motion-reduce:transition-none"
            )}
          >
            <X size={isFullscreen ? 20 : 16} strokeWidth={2} aria-hidden="true" />
          </button>
          {headerAction && (
            <div className="flex shrink-0 items-center gap-2">
              {headerAction}
            </div>
          )}
        </header>

        <div
          className={cn(
            "min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5",
            isFullscreen && "flex-1 sm:flex-initial",
            isSheet && !footer && "pb-[max(20px,env(safe-area-inset-bottom))] sm:pb-5"
          )}
        >
          {children}
        </div>

        {footer && (
          <div className="shrink-0 border-t border-white/[0.06] bg-sheet px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 sm:px-5 sm:pb-4">
            {footer}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  variant = "center",
  size = "md",
  ariaLabel,
  glow = false,
  headerAction,
  footer,
}: ModalProps) {
  const titleId = useId();

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <ModalLayer
          key="modal-layer"
          onClose={onClose}
          title={title}
          titleId={titleId}
          variant={variant}
          size={size}
          ariaLabel={ariaLabel}
          glow={glow}
          headerAction={headerAction}
          footer={footer}
        >
          {children}
        </ModalLayer>
      )}
    </AnimatePresence>,
    document.body
  );
}
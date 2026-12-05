import { AlertCircle, CheckCircle2, Dices, Sparkles, XCircle } from "lucide-react";
import { fateResultForRoll, type FateResult } from "../../services/dice";
import type { Message } from "../../types";
import { cn } from "../../utils/cn";

const appearances = {
  triumph: { color: "text-amber-300", icon: Sparkles },
  success: { color: "text-success", icon: CheckCircle2 },
  twist: { color: "text-warning", icon: AlertCircle },
  fail: { color: "text-danger", icon: XCircle },
};

export const FATE_REVEAL_MS = 750;

export function FateBadge({ fate, legacy, animate = false }: {
  fate?: Message["fate"];
  legacy?: Pick<FateResult, "outcome" | "label"> | null;
  animate?: boolean;
}) {
  const result = fate ? fateResultForRoll(fate.roll) : legacy;
  if (!result) return null;

  const revealed = !fate || fate.revealed || animate;
  const rolling = Boolean(fate && animate);
  const { color, icon: OutcomeIcon } = appearances[result.outcome];

  return (
    <span
      aria-live={fate ? "polite" : undefined}
      className={cn(
        "inline-flex min-h-9 items-center gap-2 rounded-full border border-white/10 bg-black/20 py-1 pl-1.5 pr-2.5 font-sans text-xs font-semibold",
        fate && "min-w-[9.5rem]",
        revealed ? color : "text-content-muted"
      )}
    >
      {fate ? (
        <span
          aria-hidden="true"
          className={cn(
            "relative grid h-7 w-7 shrink-0 place-items-center [clip-path:polygon(50%_0,96%_25%,96%_75%,50%_100%,4%_75%,4%_25%)] bg-[conic-gradient(from_30deg,#5b3b91_0deg_60deg,#3b2465_60deg_120deg,#7252a9_120deg_180deg,#4c327b_180deg_240deg,#805eb6_240deg_300deg,#634593_300deg)] text-xs leading-none text-white",
            rolling && "fate-die--rolling"
          )}
        >
          <span className={cn(rolling && "fate-result--revealing")}>{revealed ? fate.roll : "?"}</span>
        </span>
      ) : <Dices size={16} aria-hidden="true" className="shrink-0" />}

      {revealed ? (
        <span className={cn("inline-flex items-center gap-1.5", rolling && "fate-result--revealing")}>
          {fate && <span className="sr-only">Выпало {fate.roll}. </span>}
          {result.label}
          <OutcomeIcon size={14} aria-hidden="true" className="shrink-0" />
        </span>
      ) : <span>Бросок скрыт</span>}
    </span>
  );
}

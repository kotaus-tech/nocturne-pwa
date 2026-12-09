import type { ChatSession } from "../types";
import { getSynopsisText } from "./sceneChronicle";

export const MYSTERY_TOASTS_LOCKED_HINT =
  "Заблокировано режимом тайны. Выключите режим, чтобы менять.";

/**
 * Патч сессии при переключении режима. Включение принудительно выключает
 * «Уведомления отношений»; при выходе из режима они остаются выключенными,
 * и пользователь включает их вручную. При новом включении режима тайны
 * сбрасывается предыдущее ручное отключение фильтра мета-информации.
 */
export function mysteryModePatch(
  enabled: boolean,
  session?: Pick<ChatSession, "hideNarrativeMeta">
): Partial<ChatSession> {
  return enabled
    ? {
        mysteryMode: true,
        showRelationshipToasts: false,
        ...(session?.hideNarrativeMeta === false ? { hideNarrativeMeta: undefined } : {}),
      }
    : { mysteryMode: false };
}

/** Плашки отношений создаются только если режим тайны выключен. */
export function canShowRelationshipToasts(
  session: Pick<ChatSession, "mysteryMode" | "showRelationshipToasts">
): boolean {
  return !session.mysteryMode && session.showRelationshipToasts !== false;
}

/** Копирование синопсиса берёт текст из данных сессии, а не из DOM. */
export async function copySynopsisFromSession(
  session: Pick<ChatSession, "summary" | "manualSynopsis" | "chronicleEntries">
): Promise<boolean> {
  const text = getSynopsisText(session);
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

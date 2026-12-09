import type { Character, ChatSession, Message, UserProfile } from "../types";
import { activateLorebook } from "./lorebookEngine";
import { isNarrativeMetaHidden, NARRATIVE_POV_INSTRUCTION } from "./narrativePov";
import { journalPromptBlock } from "./secretChannel";
import { getSynopsisText } from "./sceneChronicle";

/**
 * Системный промпт для «ответь за меня» (кнопки «открыто» и «тайно»).
 *
 * Раньше рассказчик получал промпт персонажа: «Ты отыгрываешь X» плюс
 * мета-протокол ответа персонажа, а команда «напиши ход игрока» стояла только
 * в хвосте запроса. Модель регулярно отвечала как персонаж, и эта реплика
 * сохранялась как ход игрока. Здесь роль задана явно и целиком: пишем только
 * ход игрока, о персонажах — лишь справка о том, кто в сцене.
 */

function brief(character: Character, limit = 400): string {
  const source =
    character.description?.trim() ||
    character.personality?.trim() ||
    character.tagline?.trim() ||
    "";
  if (!source) return "без дополнительных деталей";
  return source.length > limit ? `${source.slice(0, limit).trim()}…` : source;
}

export function buildNarratorSystemPrompt(params: {
  userProfile: UserProfile;
  /** Все, кто в сцене: основной персонаж первым. */
  scene: Character[];
  session: ChatSession;
  recentMessages: Message[];
}): string {
  const { userProfile, scene, session, recentMessages } = params;
  const player = userProfile.name;
  const parts: string[] = [];

  parts.push(
    `### ТВОЯ РОЛЬ: ПИШЕШЬ ХОД ИГРОКА\n` +
      `Ты — соавтор-рассказчик. Твоя единственная задача — написать ход игрока (${player}): что он делает и говорит, от первого лица, с его точки зрения.\n` +
      `1. Ты НЕ играешь за персонажей сцены. Никогда не пиши их реплики, мысли, действия и реакции — даже если последняя реплика в истории обращена к игроку и на неё «хочется ответить».\n` +
      `2. Ответ — это ТОЛЬКО ход ${player}. Не подписывай его именем, не добавляй заголовков.\n` +
      `3. Прямая речь — через тире (— Реплика), действия и обстановка — в *звёздочках*.\n` +
      `4. Без мета-блоков, служебных тегов, JSON и пояснений.`
  );

  parts.push(`### ИГРОК: ${player}\n${userProfile.personaDescription?.trim() || "без описания"}`);

  if (scene.length > 0) {
    parts.push(
      `### КТО В СЦЕНЕ (справка — это не твои роли)\n` +
        scene.map((item) => `- ${item.name}: ${brief(item)}`).join("\n")
    );
  }

  const synopsis = getSynopsisText(session);
  if (synopsis) {
    parts.push(`### СЮЖЕТНЫЙ КОНТЕКСТ\n${synopsis}`);
  }

  if (session.directorNotes?.trim()) {
    parts.push(`### РЕЖИССЁРСКИЙ КОНТЕКСТ\n${session.directorNotes.trim()}`);
  }

  // Рассказчик видит всё, включая тайное. Поле «revealed» нужно только
  // персонажам, поэтому журнал даётся в «локальной» форме, без него.
  const journal = journalPromptBlock(session.secretJournal ?? [], true);
  if (journal) parts.push(journal);

  const lore = scene.flatMap((item) =>
    item.lorebook?.length ? activateLorebook(item.lorebook, recentMessages) : []
  );
  if (lore.length > 0) {
    parts.push(`### МИР И ЗНАНИЯ СЦЕНЫ\n${lore.map((entry) => `- ${entry.content}`).join("\n")}`);
  }

  if (isNarrativeMetaHidden(session)) parts.push(NARRATIVE_POV_INSTRUCTION);

  return parts.join("\n\n");
}

/**
 * Проверяет ответ рассказчика и чистит его. Возвращает `null`, если это не
 * ход игрока: пусто или модель ответила репликой персонажа («Имя: …»).
 */
export function sanitizeNarration(
  text: string,
  playerName: string,
  characterNames: string[]
): string | null {
  const labelOf = (line: string) => line.match(/^\s*\**\s*([^\n:：*]{1,40}?)\s*\**\s*[:：]/)?.[1];

  let result = text.trim();
  const label = labelOf(result)?.toLowerCase();

  if (label) {
    if (characterNames.some((name) => name.trim().toLowerCase() === label)) return null;
    // Подпись самого игрока лишняя: ход и так его.
    if (label === playerName.trim().toLowerCase()) {
      result = result.replace(/^\s*\**\s*[^\n:：*]{1,40}?\s*\**\s*[:：]\s*/, "").trim();
    }
  }

  return result.length > 0 ? result : null;
}

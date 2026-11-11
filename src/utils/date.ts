/**
 * Форматирует время сообщения в компактный вид (14:35)
 */
export function formatMessageTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Время в списке чатов, как в мессенджерах: сегодня — «21:16», вчера —
 * «Вчера», на этой неделе — день недели, раньше — «14.10».
 */
export function formatChatListTime(timestamp: number, now: Date = new Date()): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp);
  if (d.toDateString() === now.toDateString()) return formatMessageTime(timestamp);

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Вчера";

  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const daysAgo = Math.floor((startOfDay - timestamp) / 86_400_000) + 1;
  if (daysAgo < 7 && timestamp <= now.getTime()) {
    const weekday = d.toLocaleDateString("ru-RU", { weekday: "short" });
    return weekday.charAt(0).toUpperCase() + weekday.slice(1);
  }

  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: d.getFullYear() !== now.getFullYear() ? "2-digit" : undefined,
  });
}

/**
 * Форматирует разделитель дат в ленте чата (Сегодня / Вчера / 19 августа)
 */
export function formatDateDivider(timestamp: number): string {
  const d = new Date(timestamp);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  if (isToday) return "Сегодня";
  if (isYesterday) return "Вчера";

  return d.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
  });
}
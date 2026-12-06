import { db, getPersonaState, resolvePersonaForChat } from "../db";
import { parseFateTag } from "../services/dice";
import { parseMetaBlock } from "../services/metaParser";
import { isCharacterVisible, publicTextOf } from "../services/secretChannel";
import type { Message, RemoteKind } from "../types";
import { downloadBlob, safeFileName } from "./download";
import { splitByAsterisks } from "./textRenderer";

export type StoryExportFormat = "html" | "md";

export interface StoryExportMessage {
  author: string;
  text: string;
  timestamp: number;
  ooc: boolean;
  remoteKind?: RemoteKind;
}

export interface StoryExport {
  title: string;
  messages: StoryExportMessage[];
}

const REMOTE_LABELS: Record<RemoteKind, string> = {
  sms: "SMS",
  call_missed: "Пропущенный звонок",
  social_post: "Публикация",
  message: "Переписка",
};

/** Собирает открытую часть истории, которую можно читать и пересылать. */
export function prepareStoryMessages(
  messages: Message[],
  authors: { player: string; mainId: string; characterNames: ReadonlyMap<string, string> }
): StoryExportMessage[] {
  const result: StoryExportMessage[] = [];

  for (const message of messages) {
    if (!isCharacterVisible(message)) continue;
    const raw = message.swipes[message.currentSwipeIndex] ?? "";
    const publicText = publicTextOf(raw).replace(/\[\[тайно:[\s\S]*$/i, "").trim();
    const withoutFate = parseFateTag(publicText)?.cleanText ?? publicText;
    const clean = message.sender === "assistant"
      ? parseMetaBlock(withoutFate).text
          .replace(/<(thought|think|thinking|intention)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
          .replace(/<(?:thought|think|thinking|intention)\b[\s\S]*$/i, "")
          .replace(/^[ \t]*```meta\b[\s\S]*$/im, "")
          .trim()
      : withoutFate;

    const ooc = /^\[(?:OOC|Вне роли):\s*/i.exec(clean);
    const text = ooc ? clean.slice(ooc[0].length).replace(/\]$/, "").trim() : clean;
    if (!text) continue;

    const author = message.sender === "user"
      ? authors.player
      : message.characterName?.trim() ||
        authors.characterNames.get(message.characterId || authors.mainId) ||
        "Персонаж";
    result.push({ author, text, timestamp: message.timestamp, ooc: Boolean(ooc), remoteKind: message.remoteKind });
  }

  return result;
}

export async function loadStoryForExport(sessionId: string): Promise<StoryExport> {
  return db.transaction("r", [db.sessions, db.messages, db.characters, db.kv], async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) throw new Error("Ветка диалога не найдена.");

    const [messages, personas] = await Promise.all([
      db.messages.where("sessionId").equals(sessionId).sortBy("timestamp"),
      getPersonaState(),
    ]);
    const ids = new Set([session.characterId, ...(session.characterIds ?? [])]);
    for (const message of messages) {
      if (message.characterId && !message.characterName?.trim()) ids.add(message.characterId);
    }

    const characters = await db.characters.bulkGet([...ids]);
    const names = new Map<string, string>();
    for (const character of characters) {
      if (character?.name.trim()) names.set(character.id, character.name.trim());
    }

    const persona = resolvePersonaForChat(personas, [session.personaId, characters[0]?.defaultPersonaId]);
    return {
      title: session.title.trim() || names.get(session.characterId) || "История",
      messages: prepareStoryMessages(messages, {
        player: persona?.name.trim() || "Игрок",
        mainId: session.characterId,
        characterNames: names,
      }),
    };
  });
}

const storyDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });

function groupByChatDate(messages: StoryExportMessage[]) {
  const sections: { date: string; messages: StoryExportMessage[] }[] = [];
  for (const message of messages) {
    const day = new Date(message.timestamp);
    const date = Number.isFinite(day.getTime()) ? storyDate.format(day) : "";
    const current = sections.at(-1);
    if (current?.date === date) current.messages.push(message);
    else sections.push({ date, messages: [message] });
  }
  return sections;
}

function messageLabel(message: StoryExportMessage): string {
  const tags = [
    message.ooc ? "Вне роли" : "",
    message.remoteKind ? REMOTE_LABELS[message.remoteKind] : "",
  ].filter(Boolean);
  return [message.author, ...tags].join(" · ");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inlineMarkdown(text: string): string {
  return escapeHtml(text.replace(/\s+/g, " ").trim()).replace(/[\\`*_\[\]#]/g, "\\$&");
}

export function renderStoryMarkdown(story: StoryExport, firstNumber = 1): string {
  const blocks = [`# ${inlineMarkdown(story.title)}`];
  let number = firstNumber;
  const sections = groupByChatDate(story.messages);
  for (const section of sections) {
    if (section.date) blocks.push(`## Переписка за ${section.date}`);
    for (const message of section.messages) {
      const body = escapeHtml(message.text.replace(/\r\n?/g, "\n"))
        .replace(/[\[\]]/g, "\\$&")
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
      blocks.push(`### ${number++} · ${inlineMarkdown(messageLabel(message))}\n\n${body}`);
    }
  }
  return blocks.join("\n\n") + "\n";
}

export function renderStoryHtml(story: StoryExport): string {
  const title = escapeHtml(story.title);
  const sections = groupByChatDate(story.messages);
  const hasDates = sections.length > 1;
  const contents = hasDates
    ? `<nav aria-label="Даты переписки"><strong>Даты переписки</strong><ul>${sections.map((section, index) =>
        `<li><a href="#day-${index + 1}">${section.date || "Без даты"}</a></li>`
      ).join("")}</ul></nav>`
    : "";
  const storySections = sections.map((section, index) => {
    const heading = hasDates ? `<h2>${section.date || "Без даты"}</h2>` : "";
    const authorHeading = hasDates ? "h3" : "h2";
    const entries = section.messages.map((message) => {
      const text = message.text.replace(/\r\n?/g, "\n").split("\n").map((line) =>
        splitByAsterisks(line).map(({ isAction, text }) =>
          isAction ? `<em>${escapeHtml(text)}</em>` : escapeHtml(text)
        ).join("")
      ).join("\n");
      return `<article><${authorHeading}>${escapeHtml(messageLabel(message))}</${authorHeading}><div class="prose">${text}</div></article>`;
    }).join("\n");
    return `<section id="day-${index + 1}">${heading}${entries}</section>`;
  }).join("\n");

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>
  :root { color-scheme: light; --paper: #fcf8f0; --ink: #29241e; --muted: #6b5d51; --accent: #6c3e3b; --line: #ded3c6; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 1.125rem/1.72 Georgia, "Times New Roman", serif; }
  main { max-width: 46rem; margin: auto; padding: clamp(2.5rem, 8vw, 6rem) clamp(1.15rem, 5vw, 3rem); overflow-wrap: anywhere; }
  header { padding-bottom: 1.6rem; border-bottom: 1px solid var(--line); margin-bottom: 2rem; }
  h1 { font-size: clamp(2.1rem, 6vw, 3.75rem); line-height: 1.05; letter-spacing: -.035em; margin: 0; }
  header p { color: var(--muted); font-size: .95rem; margin-bottom: 0; }
  section > h2 { font-size: 1.4rem; line-height: 1.2; margin: 3rem 0 1.4rem; color: var(--accent); }
  article > :is(h2,h3) { font: 700 .88rem/1.4 system-ui, sans-serif; color: var(--accent); margin: 0 0 .4rem; }
  nav { padding: .8rem 1rem; border: 1px solid var(--line); border-radius: .75rem; font-size: .95rem; }
  nav ul { padding-left: 1.2rem; margin: .35rem 0 0; }
  a { color: var(--accent); text-underline-offset: .15em; }
  article + article { margin-top: 1.4rem; }
  .prose { white-space: pre-wrap; }
  em { color: var(--muted); }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme: dark; --paper: #191619; --ink: #eee5db; --muted: #c3b4a8; --accent: #e4b7aa; --line: #4a3c3e; }
  }
  @media print {
    :root { color-scheme: light; --paper: #fff; --ink: #191519; --muted: #463c36; --accent: #372622; --line: #ccc; }
    main { padding: 0; max-width: none; }
    nav { display: none; }
    h2, h3 { break-after: avoid; }
    .prose { widows: 3; orphans: 3; }
  }
</style>
</head>
<body>
<main>
<header><h1>${title}</h1>${!hasDates && sections[0]?.date ? `<p>Переписка за ${sections[0].date}</p>` : ""}</header>
${contents}
${storySections}
</main>
</body>
</html>
`;
}

export function downloadStory(
  story: StoryExport,
  format: StoryExportFormat,
  firstNumber: number
): void {
  const text = format === "html" ? renderStoryHtml(story) : renderStoryMarkdown(story, firstNumber);
  const type = format === "html" ? "text/html;charset=utf-8" : "text/markdown;charset=utf-8";
  downloadBlob(new Blob([text], { type }), `${safeFileName(story.title, "История")}.${format}`);
}

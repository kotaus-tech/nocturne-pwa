import { describe, expect, it } from "vitest";
import { buildNarratorSystemPrompt, sanitizeNarration } from "../src/services/narratorPrompt";
import { DEFAULT_STATS } from "../src/types";
import type { Character, ChatSession, UserProfile } from "../src/types";

const player: UserProfile = {
  name: "Лев",
  avatarUrl: "",
  personaDescription: "Путник с севера.",
};

const aya: Character = {
  id: "aya",
  name: "Ая",
  avatarUrl: "",
  tagline: "",
  description: "Хозяйка таверны.",
  systemPrompt: "",
  firstMessage: "",
  initialStats: { ...DEFAULT_STATS },
  lorebook: [],
  createdAt: 1,
};

const session: ChatSession = {
  id: "s",
  characterId: "aya",
  title: "Ветка",
  directorNotes: "Идёт дождь.",
  currentStats: { ...DEFAULT_STATS },
  createdAt: 1,
  updatedAt: 1,
  summary: "Лев пришёл в таверну.",
  secretJournal: [{ id: "t1", text: "Лев украл ключ", createdAt: 1 }],
};

describe("«за меня»: промпт рассказчика", () => {
  const prompt = buildNarratorSystemPrompt({
    userProfile: player,
    scene: [aya],
    session,
    recentMessages: [],
  });

  it("задаёт роль рассказчика, а не персонажа", () => {
    expect(prompt).toContain("ПИШЕШЬ ХОД ИГРОКА");
    expect(prompt).toContain("НЕ играешь за персонажей");
    expect(prompt).not.toContain("Ты отыгрываешь персонажа");
  });

  it("не тащит мета-протокол персонажа", () => {
    expect(prompt).not.toContain("META-ПРОТОКОЛ");
    expect(prompt).not.toContain("```meta");
  });

  it("знает сцену, хронику, заметки режиссёра и тайны игрока", () => {
    expect(prompt).toContain("Ая: Хозяйка таверны.");
    expect(prompt).toContain("Лев пришёл в таверну.");
    expect(prompt).toContain("Идёт дождь.");
    expect(prompt).toContain("Лев украл ключ");
  });

  it("не просит поле revealed, оно нужно только персонажам", () => {
    expect(prompt).not.toContain("revealed");
  });
});

describe("«за меня»: проверка ответа рассказчика", () => {
  const names = ["Ая", "Бран"];

  it("принимает обычный ход игрока", () => {
    expect(sanitizeNarration("*Лев кивает.* — Спасибо.", "Лев", names)).toBe(
      "*Лев кивает.* — Спасибо."
    );
  });

  it("отвергает пустой ответ", () => {
    expect(sanitizeNarration("   ", "Лев", names)).toBeNull();
  });

  it("отвергает ответ за персонажа, подписанный его именем", () => {
    expect(sanitizeNarration("Ая: — Добро пожаловать!", "Лев", names)).toBeNull();
    expect(sanitizeNarration("**Ая:** *улыбается*", "Лев", names)).toBeNull();
    expect(sanitizeNarration("бран: — Эй!", "Лев", names)).toBeNull();
  });

  it("снимает подпись самого игрока", () => {
    expect(sanitizeNarration("Лев: — Привет.", "Лев", names)).toBe("— Привет.");
  });

  it("не принимает за подпись двоеточие в середине текста", () => {
    const text = "— Слушай, вот что я скажу: уходим.";
    expect(sanitizeNarration(text, "Лев", names)).toBe(text);
  });
});

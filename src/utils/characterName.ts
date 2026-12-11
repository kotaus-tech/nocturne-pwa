import type { Character } from "../types";

export const MAX_CHARACTER_DISPLAY_NAME_LENGTH = 80;

export function normalizeCharacterDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim().replace(/\s+/g, " ").slice(0, MAX_CHARACTER_DISPLAY_NAME_LENGTH).trimEnd() || undefined;
}

export function getCharacterDisplayName(character: Pick<Character, "name" | "displayName">): string {
  return character.displayName || character.name;
}

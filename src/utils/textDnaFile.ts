/** Text DNA читает обычный текст и Markdown как исходный текст. */
export function isTextDnaTextFile(file: File | null | undefined): file is File {
  if (!file || typeof file.name !== "string") return false;
  return /\.(txt|md)$/i.test(file.name.trim());
}

/**
 * Читает весь файл без обрезания. MIME у drag-and-drop может быть пустым,
 * поэтому решение принимает расширение, а не недостоверный content type.
 */
export async function readTextDnaFile(file: File): Promise<string> {
  if (!isTextDnaTextFile(file)) {
    throw new Error("Text DNA принимает только файлы с расширением .txt или .md.");
  }
  try {
    return await file.text();
  } catch {
    throw new Error("Не удалось прочитать текстовый файл. Проверьте его и попробуйте ещё раз.");
  }
}

/** UI state transition: changing visibility must never mutate or clear source. */
export function toggleTextDnaSourceVisibility(state: {
  source: string;
  visible: boolean;
}): { source: string; visible: boolean } {
  return { source: state.source, visible: !state.visible };
}

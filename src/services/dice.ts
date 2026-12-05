export type FateOutcome = "triumph" | "success" | "twist" | "fail";

export interface FateResult {
  roll: number;
  outcome: FateOutcome;
  label: string;
  subtext: string;
  tag: string;
}

/** У каждого из четырёх исходов по пять граней d20. */
export function rollFate(): FateResult {
  return fateResultForRoll(Math.floor(Math.random() * 20) + 1);
}

export function fateResultForRoll(roll: number): FateResult {
  if (roll >= 16) {
    return {
      roll,
      outcome: "triumph",
      label: "Превосходно",
      subtext: "Идеальное попадание, яркий восторг",
      tag: `[🎲 Проверка судьбы: Триумф (Действие удалось великолепно, вызови восхищение или яркую взаимность!)]`,
    };
  }

  if (roll >= 11) {
    return {
      roll,
      outcome: "success",
      label: "Успех",
      subtext: "Всё прошло гладко и уверенно",
      tag: `[🎲 Проверка судьбы: Успех (Действие удалось без помех)]`,
    };
  }

  if (roll >= 6) {
    return {
      roll,
      outcome: "twist",
      label: "С нюансом",
      subtext: "Удалось, но возникла неловкость или подвох",
      tag: `[🎲 Проверка судьбы: С нюансом (Задуманное удалось, НО возникла неловкая деталь, заминка, смущение или лёгкий подвох)]`,
    };
  }

  return {
    roll,
    outcome: "fail",
    label: "Неудача",
    subtext: "Пошло не по плану, помеха",
    tag: `[🎲 Проверка судьбы: Провал (Действие сорвалось или вызвало насмешку/помеху)]`,
  };
}

// Хелпер для парсинга тега судьбы из сообщения
export function parseFateTag(text: string): { outcome: FateOutcome; label: string; cleanText: string } | null {
  const match = text.match(/\[🎲 Проверка судьбы:\s*([^(]+?)\s*\([^)]+?\)]/i);
  if (!match) return null;

  const rawLabel = match[1].trim().toLowerCase();
  let outcome: FateOutcome = "success";
  let label = "Успех";

  if (rawLabel.includes("триумф")) {
    outcome = "triumph";
    label = "Триумф";
  } else if (rawLabel.includes("нюанс")) {
    outcome = "twist";
    label = "С нюансом";
  } else if (rawLabel.includes("провал")) {
    outcome = "fail";
    label = "Неудача";
  } else {
    outcome = "success";
    label = "Успех";
  }

  const cleanText = text.replace(match[0], "").trim();
  return { outcome, label, cleanText };
}

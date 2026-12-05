export interface AddressQuery {
  start: number;
  end: number;
  query: string;
}

export interface AddressMention {
  participantId: string;
  start: number;
  label: string;
}

const BEFORE_MENTION = /[\s([{«"'“—:;,!?]/u;
const NAME_WORD = /^[\p{L}\p{M}\p{N}_-]*/u;

function canStartMention(value: string, start: number): boolean {
  return start === 0 || BEFORE_MENTION.test(value[start - 1]);
}

export function findAddressQuery(value: string, caret: number): AddressQuery | null {
  const start = value.lastIndexOf("@", caret - 1);
  if (start < 0 || start >= caret || !canStartMention(value, start)) return null;

  const query = value.slice(start + 1, caret);
  if (/^\s|[\r\n]/u.test(query)) return null;

  const wordAfterCaret = value.slice(caret).match(NAME_WORD)?.[0] ?? "";
  return { start, end: caret + wordAfterCaret.length, query: query.trimEnd() };
}

export function insertAddressMention(value: string, query: AddressQuery, name: string) {
  const label = `@${name.trim()}`;
  const after = value.slice(query.end);
  const separator = !after || !/^[\s.,;:!?)}\]»]/u.test(after) ? " " : "";
  const next = value.slice(0, query.start) + label + separator + after;
  const caret = query.start + label.length + (separator || /^[ \t]/u.test(after) ? 1 : 0);
  return { value: next, label, caret };
}

/** Сохраняет выбранный тег при правке текста вокруг него. */
export function rebaseAddressMention(
  mention: AddressMention,
  previous: string,
  next: string
): AddressMention | null {
  let firstChange = 0;
  const sharedLength = Math.min(previous.length, next.length);
  while (firstChange < sharedLength && previous[firstChange] === next[firstChange]) {
    firstChange += 1;
  }

  let start = mention.start;
  if (firstChange < start + mention.label.length) {
    let previousEnd = previous.length;
    let nextEnd = next.length;
    while (
      previousEnd > firstChange && nextEnd > firstChange &&
      previous[previousEnd - 1] === next[nextEnd - 1]
    ) {
      previousEnd -= 1;
      nextEnd -= 1;
    }
    if (previousEnd > start) return null;
    start += nextEnd - previousEnd;
  }

  const end = start + mention.label.length;
  if (!canStartMention(next, start) || next.slice(start, end) !== mention.label) return null;
  if (next.slice(end).match(NAME_WORD)?.[0]) return null;
  return { ...mention, start };
}

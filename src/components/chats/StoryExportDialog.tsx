import { useEffect, useId, useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Modal } from "../common/Modal";
import { SegmentedControl, type SegmentOption } from "../common/SegmentedControl";
import { downloadStory, loadStoryForExport, type StoryExport, type StoryExportFormat } from "../../utils/storyExport";

interface Props {
  sessionId: string;
  format: StoryExportFormat;
  onClose: () => void;
}

const RANGE_OPTIONS: SegmentOption<"all" | "range">[] = [
  { value: "all", label: "Вся ветка" },
  { value: "range", label: "Фрагмент" },
];

export function StoryExportDialog({ sessionId, format, onClose }: Props) {
  const id = useId();
  const [story, setStory] = useState<StoryExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "range">("all");
  const [from, setFrom] = useState("1");
  const [to, setTo] = useState<string | null>(null);
  const [includeOoc, setIncludeOoc] = useState(false);

  useEffect(() => {
    let active = true;
    void loadStoryForExport(sessionId).then(
      (data) => {
        if (active) setStory(data);
      },
      () => {
        if (active) setError("Не удалось прочитать историю чата.");
      }
    );
    return () => { active = false; };
  }, [sessionId]);

  const messages = useMemo(
    () => story?.messages.filter((message) => includeOoc || !message.ooc) ?? [],
    [story, includeOoc]
  );
  const first = scope === "all" ? 1 : Number(from);
  const last = scope === "all" ? messages.length : Number(to ?? messages.length);
  const validRange = Number.isInteger(first) && Number.isInteger(last) &&
    first >= 1 && first <= last && last <= messages.length;
  const count = validRange ? last - first + 1 : 0;
  const rangeStart = validRange ? messages[first - 1] : undefined;
  const rangeEnd = validRange && last !== first ? messages[last - 1] : undefined;

  const handleDownload = () => {
    if (!story || !validRange) return;
    try {
      downloadStory({ title: story.title, messages: messages.slice(first - 1, last) }, format, first);
      onClose();
    } catch {
      setError("Не удалось скачать файл. Попробуйте ещё раз.");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={format === "html" ? "Скачать для чтения" : "Скачать для анализа"}
      footer={(
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn btn--secondary" onClick={onClose}>Отмена</button>
          <button type="button" className="btn btn--primary" disabled={!story || !validRange} onClick={handleDownload}>
            <Download size={16} aria-hidden="true" />
            Скачать .{format}
          </button>
        </div>
      )}
    >
      <div className="space-y-4">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {!story && !error && (
          <p role="status" className="flex items-center gap-2 text-sm text-content-secondary">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            Загружаем историю…
          </p>
        )}
        {story && (
          <>
            <p className="wrap-anywhere text-sm font-semibold text-content">{story.title}</p>
            <SegmentedControl<"all" | "range">
              value={scope}
              options={RANGE_OPTIONS}
              onChange={setScope}
              label="Какие сообщения скачать"
              stretch
            />
            {format === "md" && story.messages.some((message) => message.ooc) && (
              <label className="flex min-h-10 items-center gap-2.5 text-sm text-content">
                <input
                  type="checkbox"
                  className="size-4 accent-accent-solid"
                  checked={includeOoc}
                  onChange={(event) => {
                    setIncludeOoc(event.target.checked);
                    setFrom("1");
                    setTo(null);
                  }}
                />
                Включить сообщения «Вне роли»
              </label>
            )}
            {scope === "range" && messages.length > 0 && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label htmlFor={`${id}-from`} className="space-y-1 text-xs text-content-secondary">
                    <span>С реплики №</span>
                    <input
                      id={`${id}-from`}
                      type="number"
                      min={1}
                      max={messages.length}
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                      className="input-field"
                    />
                  </label>
                  <label htmlFor={`${id}-to`} className="space-y-1 text-xs text-content-secondary">
                    <span>По реплику №</span>
                    <input
                      id={`${id}-to`}
                      type="number"
                      min={1}
                      max={messages.length}
                      value={to ?? messages.length}
                      onChange={(event) => setTo(event.target.value)}
                      className="input-field"
                    />
                  </label>
                </div>
                {rangeStart && (
                  <div className="space-y-1.5 rounded-xl bg-surface-2 p-3 text-xs text-content-secondary">
                    <p className="line-clamp-2 wrap-anywhere"><strong>№{first} · {rangeStart.author}</strong> — {rangeStart.text}</p>
                    {rangeEnd && (
                      <p className="line-clamp-2 wrap-anywhere"><strong>№{last} · {rangeEnd.author}</strong> — {rangeEnd.text}</p>
                    )}
                  </div>
                )}
              </>
            )}
            <p role="status" className="text-xs text-content-secondary">
              {messages.length === 0
                ? "Нет сообщений для экспорта."
                : validRange
                  ? `${count} из ${messages.length} реплик в файле`
                  : `Укажите диапазон от 1 до ${messages.length}.`}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}

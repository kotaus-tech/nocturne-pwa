import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowRight, Download, ImagePlus, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { buildBlindScenarioPreview } from "../../services/storyImportV2";
import type { ScenarioTemplate } from "../../types";
import { MAX_CHARACTER_DISPLAY_NAME_LENGTH } from "../../utils/characterName";
import { downloadBlob, safeFileName } from "../../utils/download";
import { AVATAR_OPTIONS, prepareImageFile } from "../../utils/image";
import {
  copyScenarioCharacter,
  deleteScenario,
  listScenarioPlaythroughs,
  showScenarioPlaythroughInChats,
  startScenario,
  updateScenarioAvatar,
  updateScenarioDisplayName,
} from "../../utils/scenarioActions";
import { Avatar } from "../common/Avatar";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { Modal } from "../common/Modal";
import { PromptDialog } from "../common/PromptDialog";

type Preview = ReturnType<typeof buildBlindScenarioPreview>;
const playthroughDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

export function ScenarioCoverage({ counts }: { counts: Preview["counts"] }) {
  const rows = [
    ["Локации", counts.locationsCount],
    ["Записи лора", counts.worldLoreCount],
    ["Правила", counts.rulesCount],
    ["Слои знаний", counts.knowledgeFactsCount],
    ["Линии мира", counts.worldThreadsCount],
  ] as const;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-content-secondary">
      {rows.map(([label, count]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt>{label}</dt>
          <dd className="font-semibold tabular-nums text-content">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ScenarioCast({
  cast,
  disabled,
  onAvatarFile,
  onDisplayNameChange,
  onCopy,
}: {
  cast: Preview["cast"];
  disabled: boolean;
  onAvatarFile: (index: number, file: File) => void;
  onDisplayNameChange: (index: number, value: string) => void | Promise<void>;
  onCopy?: (index: number) => void;
}) {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const editingMember = editingIndex === null ? undefined : cast[editingIndex];

  return (
    <>
      <ul className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-surface-2/50">
        {cast.map(({ name, avatarUrl }, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2.5 px-3 py-2.5">
            <Avatar src={avatarUrl} name={name} size={38} />
            <span className="min-w-0 flex-1 break-words text-sm font-medium text-content">{name}</span>
            <button
              type="button"
              className="btn btn--ghost min-h-11 min-w-11"
              aria-label={`Изменить отображаемое имя · ${name}`}
              title="Изменить отображаемое имя"
              disabled={disabled}
              onClick={() => setEditingIndex(index)}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
            <label className="btn btn--ghost relative focus-within:ring-2 focus-within:ring-accent has-disabled:opacity-40">
              <ImagePlus size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Аватар</span>
              <input
                type="file"
                accept="image/*"
                aria-label={`Загрузить аватар · ${name}`}
                disabled={disabled}
                className="absolute inset-0 w-full cursor-pointer opacity-0 disabled:cursor-default"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) onAvatarFile(index, file);
                }}
              />
            </label>
            {onCopy && (
              <button type="button" className="btn btn--secondary text-xs" disabled={disabled} onClick={() => onCopy(index)}>
                Скопировать в каталог
              </button>
            )}
          </li>
        ))}
      </ul>
      <PromptDialog
        open={editingMember !== undefined}
        title="Отображаемое имя"
        label="Имя в интерфейсе"
        description="Оставьте поле пустым, чтобы вернуть исходное имя."
        initialValue={editingMember?.displayName}
        placeholder={editingMember?.name}
        maxLength={MAX_CHARACTER_DISPLAY_NAME_LENGTH}
        onClose={() => setEditingIndex(null)}
        onConfirm={(value) => {
          if (editingIndex !== null) return onDisplayNameChange(editingIndex, value);
        }}
      />
    </>
  );
}

export function ScenarioCardModal({
  scenario,
  onClose,
  onOpenSession,
}: {
  scenario: ScenarioTemplate;
  onClose: () => void;
  onOpenSession: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const playthroughs = useLiveQuery(() => listScenarioPlaythroughs(scenario.id), [scenario.id]);
  const preview = buildBlindScenarioPreview(scenario);
  const handleAction = async (action: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось выполнить действие.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open onClose={onClose} title={preview.title} size="md" footer={
        <button type="button" className="btn btn--primary min-h-11 w-full" disabled={busy}
          onClick={() => void handleAction(async () => {
            const session = await startScenario(scenario.id);
            onClose();
            onOpenSession(session.id);
          })}>
          <Play size={16} aria-hidden="true" />
          Начать новое прохождение
        </button>
      }>
        <div className="space-y-5">
          {preview.safeSummary && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-content-secondary">{preview.safeSummary}</p>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {notice && <p role="status" className="text-sm text-success">{notice}</p>}
          <section aria-label="Прохождения" className="space-y-2">
            <h3 className="text-sm font-semibold text-content">
              Прохождения{playthroughs ? ` · ${playthroughs.length}` : ""}
            </h3>
            {playthroughs === undefined ? (
              <p role="status" className="text-sm text-content-muted">Загружаем прохождения…</p>
            ) : playthroughs.length === 0 ? (
              <p className="text-sm text-content-muted">У этого сценария пока нет прохождений.</p>
            ) : (
              <ul className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-surface-2/50">
                {playthroughs.map((session) => {
                  const title = !session.title || session.title === scenario.title ? preview.title : session.title;
                  const createdAt = new Date(session.createdAt);
                  const date = Number.isFinite(createdAt.getTime()) ? playthroughDate.format(createdAt) : "";
                  return (
                    <li key={session.id} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        className="flex min-h-11 min-w-32 flex-1 items-center gap-2 rounded-xl py-1.5 text-left text-sm text-content hover:text-accent-soft-text disabled:opacity-50"
                        onClick={() => {
                          onClose();
                          onOpenSession(session.id);
                        }}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{title}</span>
                          {date && <time dateTime={createdAt.toISOString()} className="block text-xs text-content-muted">{date}</time>}
                        </span>
                        <ArrowRight size={16} className="shrink-0" aria-hidden="true" />
                      </button>
                      {session.scenarioId === scenario.id && session.hiddenFromChatList === true ? (
                        <button
                          type="button"
                          className="btn btn--secondary min-h-11 text-xs"
                          disabled={busy}
                          onClick={() => void handleAction(async () => {
                            await showScenarioPlaythroughInChats(session.id);
                            setNotice(`«${title}» теперь в списке чатов.`);
                          })}
                        >
                          <Plus size={14} aria-hidden="true" />
                          Добавить в «Чаты»
                        </button>
                      ) : (
                        <span className="text-xs text-content-muted">В списке чатов</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <ScenarioCoverage counts={preview.counts} />
          <ScenarioCast cast={preview.cast} disabled={busy}
            onDisplayNameChange={(index, value) => handleAction(() =>
              updateScenarioDisplayName(scenario.id, scenario.cast[index].key, value)
            )}
            onAvatarFile={(index, file) => void handleAction(async () => {
              const avatar = await prepareImageFile(file, AVATAR_OPTIONS);
              await updateScenarioAvatar(scenario.id, scenario.cast[index].key, avatar);
            })}
            onCopy={(index) => void handleAction(async () => {
              await copyScenarioCharacter(scenario.id, scenario.cast[index].key);
              setNotice("Карточка добавлена в каталог персонажей.");
            })}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="btn btn--secondary" onClick={() => void handleAction(() => {
              downloadBlob(new Blob([JSON.stringify(scenario, null, 2)], { type: "application/json" }),
                `${safeFileName(preview.title)}.scenario.json`);
            })}>
              <Download size={16} aria-hidden="true" />
              Экспорт JSON
            </button>
            <button type="button" disabled={busy} className="btn btn--ghost text-danger" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={16} aria-hidden="true" />
              Удалить шаблон
            </button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        title="Удалить шаблон сценария?"
        description="Все сохранённые прохождения будут доступны во вкладке «Чаты»."
        tone="danger"
        confirmLabel="Удалить"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => handleAction(async () => {
          await deleteScenario(scenario.id);
          onClose();
        })}
      />
    </>
  );
}

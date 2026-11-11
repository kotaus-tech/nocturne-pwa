import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertCircle, Check, Copy, ImagePlus, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  createPersona,
  deletePersona,
  getPersonaState,
  setActivePersona,
  updatePersona,
} from "../../db";
import type { Persona } from "../../types";
import { Avatar } from "../common/Avatar";
import { ImageCropperModal } from "../common/ImageCropperModal";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { Modal } from "../common/Modal";
import { MAX_SOURCE_MB } from "../../utils/image";

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const EMPTY_DRAFT = { name: "", avatarUrl: "", personaDescription: "" };

export function PersonaPage() {
  // Один запрос на всё состояние: список и активная персона обновляются вместе
  // и сразу после переключения (см. комментарий в db.ts про liveQuery).
  const personaState = useLiveQuery(() => getPersonaState(), []);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropImage, setCropImage] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Persona | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const editorOpen = creating || editingId !== null;

  const startCreate = (from?: Persona) => {
    setError(null);
    setSaved(false);
    setCreating(true);
    setEditingId(null);
    setDraft(
      from
        ? { ...from, name: `${from.name} (копия)` }
        : { ...EMPTY_DRAFT }
    );
  };

  const startEdit = (persona: Persona) => {
    setError(null);
    setSaved(false);
    setCreating(false);
    setEditingId(persona.id);
    setDraft({
      name: persona.name,
      avatarUrl: persona.avatarUrl,
      personaDescription: persona.personaDescription,
    });
  };

  const closeEditor = () => {
    setCreating(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setError(null);
  };

  const handleAvatarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;

    try {
      if (file.size > MAX_SOURCE_MB * 1024 * 1024) {
        throw new Error(
          `Файл слишком большой (${Math.round(file.size / 1024 / 1024)} МБ). Максимум — ${MAX_SOURCE_MB} МБ.`
        );
      }

      setCropImage(await fileToDataUrl(file));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось прочитать выбранное изображение."
      );
    } finally {
      event.currentTarget.value = "";
    }
  };

  const handleSave = async () => {
    if (saving) return;

    if (!draft.name.trim()) {
      setError("Укажите имя персоны — именно так вас будут называть персонажи.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      if (creating) {
        const created = await createPersona({
          name: draft.name,
          avatarUrl: draft.avatarUrl,
          personaDescription: draft.personaDescription,
        });
        // Новая персона сразу становится активной: её и ждали от создания.
        await setActivePersona(created.id);
      } else if (editingId) {
        await updatePersona(editingId, {
          name: draft.name,
          avatarUrl: draft.avatarUrl,
          personaDescription: draft.personaDescription,
        });
      }

      setSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaved(false), 2000);
      closeEditor();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка сохранения.");
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (persona: Persona) => {
    setError(null);
    try {
      await setActivePersona(persona.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сменить персону.");
    }
  };

  const handleDelete = async (persona: Persona) => {
    setError(null);
    try {
      await deletePersona(persona.id);
      if (editingId === persona.id) closeEditor();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось удалить персону.");
    }
  };

  const list = personaState?.personas ?? [];
  const active = personaState?.activePersona ?? list[0];
  const others = list.filter((persona) => persona.id !== active?.id);
  const editingPersona = editingId ? list.find((p) => p.id === editingId) ?? null : null;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-8 lg:pt-7">
      <header className="flex min-h-14 items-center gap-3 pt-[env(safe-area-inset-top)]">
        <h1 className="min-w-0 flex-1 text-[26px] font-bold tracking-tight text-content">Персона</h1>
        <button
          type="button"
          onClick={() => startCreate()}
          aria-label="Новая персона"
          className="btn btn--accent btn--round"
        >
          <Plus size={22} aria-hidden="true" />
        </button>
      </header>

      {error && !editorOpen && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-3.5 text-sm text-danger"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Скрыть сообщение" className="shrink-0">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {saved && (
        <p role="status" className="flex items-center gap-2 text-sm text-success">
          <Check size={16} aria-hidden="true" />
          Сохранено
        </p>
      )}

      {personaState === undefined ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-accent" aria-label="Загрузка" />
        </div>
      ) : (
        <>
          {active && (
            <section
              aria-label="Активная персона"
              className="space-y-3.5 rounded-[20px] border border-accent/35 bg-[#151225] p-4"
            >
              <div className="flex items-center gap-3.5">
                <Avatar src={active.avatarUrl} name={active.name} size={72} />
                <div className="min-w-0 flex-1">
                  <p className="section-label text-accent-soft-text">Вы играете за</p>
                  <h2 className="mt-0.5 truncate text-xl font-bold text-content">{active.name || "Странник"}</h2>
                </div>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
                {active.personaDescription || "Загадочный гость этого мира."}
              </p>
              <button type="button" onClick={() => startEdit(active)} className="btn btn--secondary w-full">
                <Pencil size={16} aria-hidden="true" />
                Редактировать
              </button>
            </section>
          )}

          {others.length > 0 && (
            <section className="space-y-2">
              <h2 className="section-label ml-1">Другие персоны</h2>
              <div className="glass-card overflow-hidden">
                {others.map((persona) => (
                  <div key={persona.id} className="glass-row flex min-h-[68px] items-center gap-3 py-2 pl-2 pr-2">
                    <button
                      type="button"
                      onClick={() => startEdit(persona)}
                      aria-label={`Изменить персону «${persona.name || "Странник"}»`}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-1 pl-1.5 text-left"
                    >
                      <Avatar src={persona.avatarUrl} name={persona.name} size={44} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-content">
                          {persona.name || "Странник"}
                        </span>
                        <span className="block truncate text-xs text-content-secondary">
                          {persona.personaDescription || "Без описания"}
                        </span>
                      </span>
                    </button>
                    <button type="button" onClick={() => void handleActivate(persona)} className="btn btn--accent btn--sm">
                      Выбрать
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <p className="ml-1 text-xs leading-relaxed text-content-muted">
            Смена персоны влияет на новые ответы. Персону по умолчанию для конкретного героя можно задать в его карточке.
            Персоны хранятся в этом браузере и попадают в резервную копию.
          </p>
        </>
      )}

      <Modal
        open={editorOpen}
        onClose={closeEditor}
        variant="sheet"
        size="md"
        title={creating ? "Новая персона" : "Персона"}
        footer={
          <div className="flex gap-2.5">
            {editingPersona && (
              <>
                <button
                  type="button"
                  onClick={() => setPendingDelete(editingPersona)}
                  disabled={list.length <= 1}
                  aria-label="Удалить персону"
                  className="btn btn--danger btn--round h-12 min-h-12 w-12 rounded-[14px]"
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => startCreate(editingPersona)}
                  aria-label="Дублировать персону"
                  className="btn btn--secondary btn--round h-12 min-h-12 w-12 rounded-[14px]"
                >
                  <Copy size={18} aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="btn btn--primary min-h-12 flex-1"
            >
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              {creating ? "Создать и выбрать" : "Сохранить"}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-danger">
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}

          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Сменить аватар"
              className="relative shrink-0 rounded-full"
            >
              <Avatar src={draft.avatarUrl} name={draft.name || "Странник"} size={64} />
              <span className="absolute -bottom-0.5 -right-0.5 flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 border-sheet bg-accent-solid text-white">
                <ImagePlus size={13} aria-hidden="true" />
              </span>
            </button>
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
            <label className="min-w-0 flex-1 space-y-1.5">
              <span className="ml-1 block text-[13px] font-semibold text-zinc-300">Имя в историях</span>
              <input
                type="text"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                placeholder="Например: Алекс"
                className="input-field"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="ml-1 block text-[13px] font-semibold text-zinc-300">Кто вы в этих историях</span>
            <textarea
              rows={6}
              value={draft.personaDescription}
              onChange={(event) =>
                setDraft((current) => ({ ...current, personaDescription: event.target.value }))
              }
              placeholder="Высокий парень в тёмном пальто, сдержанный, внимательный к деталям…"
              className="input-field resize-y leading-relaxed"
            />
            <span className="ml-1 block text-xs leading-snug text-content-muted">
              Внешность, манеры, статус, предыстория. Текст попадает в контекст каждого ответа.
              {creating && " Новая персона сразу станет активной."}
            </span>
          </label>
        </div>
      </Modal>

      <ImageCropperModal
        open={!!cropImage}
        imageSrc={cropImage}
        onClose={() => setCropImage(null)}
        onCropComplete={(cropped) => {
          setCropImage(null);
          setDraft((current) => ({ ...current, avatarUrl: cropped }));
        }}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        title="Удалить персону?"
        description={
          pendingDelete
            ? `«${pendingDelete.name}» исчезнет из списка. История диалогов и персонажи останутся на месте.`
            : ""
        }
        confirmLabel="Удалить"
        tone="danger"
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void handleDelete(pendingDelete);
        }}
      />
    </div>
  );
}

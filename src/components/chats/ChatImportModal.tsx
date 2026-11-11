import { useState, useRef, useEffect, useId } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertCircle, FileText, Heart, Loader2, Upload } from "lucide-react";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { db } from "../../db";
import {
  parseChatBundle,
  saveImportedSession,
  type ParsedChatPreview,
} from "../../utils/chatExport";
import { cn } from "../../utils/cn";

interface ChatImportModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (sessionId: string) => void;
  initialCharacterId?: string;
  initialFile?: File | null;
}

export function ChatImportModal({
  open,
  onClose,
  onSuccess,
  initialCharacterId,
  initialFile,
}: ChatImportModalProps) {
  const characters = useLiveQuery(() => db.characters.toArray(), []);

  // Содержимое файла читается в preview; здесь храним только сам выбор.
  const [file, setFile] = useState<File | null>(initialFile || null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<ParsedChatPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedCharacterId, setSelectedCharacterId] = useState<string>("");
  const [createNewCharacter, setCreateNewCharacter] = useState<boolean>(false);
  const [customTitle, setCustomTitle] = useState<string>("");
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputId = useId();

  useEffect(() => {
    if (open) {
      setError(null);
      setSaving(false);
      if (initialFile) {
        setFile(initialFile);
        void handleParseFile(initialFile);
      } else {
        setFile(null);
        setPreview(null);
      }
    }
  }, [open, initialFile]);

  useEffect(() => {
    if (characters && characters.length > 0) {
      if (initialCharacterId) {
        setSelectedCharacterId(initialCharacterId);
        setCreateNewCharacter(false);
      } else if (!selectedCharacterId) {
        setSelectedCharacterId(characters[0].id);
      }
    }
  }, [characters, initialCharacterId]);

  const handleParseFile = async (f: File) => {
    setParsing(true);
    setError(null);
    try {
      const result = await parseChatBundle(f);
      setPreview(result);
      setCustomTitle(result.title);

      if (initialCharacterId) {
        setSelectedCharacterId(initialCharacterId);
        setCreateNewCharacter(false);
      } else if (result.character) {
        const found = (characters || []).find(
          (c) =>
            c.id === result.character?.id ||
            c.name.trim().toLowerCase() === result.character?.name.trim().toLowerCase()
        );
        if (found) {
          setSelectedCharacterId(found.id);
          setCreateNewCharacter(false);
        } else {
          setCreateNewCharacter(true);
        }
      }
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : "Не удалось прочитать файл чата.");
    } finally {
      setParsing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.currentTarget.files?.[0];
    if (!selected) return;
    setFile(selected);
    void handleParseFile(selected);
    e.currentTarget.value = "";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && dropped.name.endsWith(".json")) {
      setFile(dropped);
      void handleParseFile(dropped);
    } else {
      setError("Пожалуйста, загрузите файл резервной копии чата в формате .json.");
    }
  };

  const handleImportSubmit = async () => {
    if (!preview || saving) return;
    setSaving(true);
    setError(null);

    try {
      const targetId = createNewCharacter ? "" : selectedCharacterId;
      const { sessionId } = await saveImportedSession({
        preview,
        targetCharacterId: targetId,
        customTitle: customTitle.trim() || preview.title,
        createNewCharacter,
      });

      onSuccess(sessionId);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка при сохранении ветки.");
      setSaving(false);
    }
  };

  const selectedChar = (characters || []).find((c) => c.id === selectedCharacterId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Импорт ветки"
      size="md"
      variant="sheet"
      footer={
        preview ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleImportSubmit()}
            className="btn btn--primary min-h-12 w-full"
          >
            {saving && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
            Импортировать ветку
          </button>
        ) : undefined
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="space-y-4">
        {!preview ? (
          <button
            type="button"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "flex min-h-[220px] w-full flex-col items-center justify-center rounded-[20px] border-2 border-dashed p-6 text-center transition-colors",
              isDragOver ? "border-accent bg-accent/15" : "border-white/[0.14] bg-white/[0.03] hover:border-accent/60"
            )}
          >
            <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/[0.14]">
              {parsing ? (
                <Loader2 size={26} className="animate-spin text-accent" aria-hidden="true" />
              ) : (
                <Upload size={26} className="text-accent" aria-hidden="true" />
              )}
            </span>
            <span className="text-base font-semibold text-content">
              {parsing ? "Анализируем файл истории…" : "Выберите или перетащите .json"}
            </span>
            <span className="mt-1 text-sm text-content-secondary">Форматы NOCTURNE и AnimaRP</span>
          </button>
        ) : (
          <>
            <div className="glass-card flex items-center gap-3 py-2.5 pl-3.5 pr-2">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/[0.16] text-accent-soft-text">
                <FileText size={19} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-content">{file?.name ?? preview.title}</span>
                <span className="block truncate text-xs text-content-secondary">
                  {preview.messagesCount} сообщ. · персонаж «{preview.character?.name || "Оригинальный персонаж"}»
                  {preview.participants.length > 0 ? ` · ещё ${preview.participants.length} в сцене` : ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setFile(null);
                }}
                className="btn btn--ghost btn--sm text-accent-soft-text"
              >
                Другой
              </button>
            </div>

            {(preview.lastMessagePreview || preview.stats) && (
              <div className="space-y-2 px-1">
                {preview.lastMessagePreview && (
                  <p className="line-clamp-2 text-[13px] italic leading-relaxed text-content-secondary">
                    «{preview.lastMessagePreview}»
                  </p>
                )}
                {preview.stats && (
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-content-muted">
                    <span className="inline-flex items-center gap-1 font-semibold text-accent-soft-text">
                      <Heart size={12} fill="currentColor" aria-hidden="true" />
                      {preview.stats.statusTitle || "Знакомство"}
                    </span>
                    <span>
                      Доверие {preview.stats.trust} · Привязанность {preview.stats.affection}
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <p className="ml-1 text-[13px] font-semibold text-zinc-300">С кем эта ветка</p>
              {preview.character && (
                <div
                  role="group"
                  aria-label="Персонаж"
                  className="grid grid-cols-2 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]"
                >
                  {[
                    { value: false, label: "Существующий" },
                    { value: true, label: `Создать «${preview.character.name}»` },
                  ].map((option) => (
                    <button
                      key={String(option.value)}
                      type="button"
                      aria-pressed={createNewCharacter === option.value}
                      onClick={() => setCreateNewCharacter(option.value)}
                      className={cn(
                        "min-h-10 truncate rounded-[11px] px-2 text-[13px] font-semibold transition-colors",
                        createNewCharacter === option.value
                          ? "bg-accent-solid text-on-accent"
                          : "text-content-secondary hover:text-content"
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}

              {createNewCharacter ? (
                <p className="ml-1 text-[13px] leading-relaxed text-content-secondary">
                  Карточка будет создана из данных файла: описание, аватар и приветствие.
                </p>
              ) : (
                <>
                  <div role="radiogroup" aria-label="Существующий персонаж" className="glass-card max-h-[240px] overflow-y-auto">
                    {(characters || []).map((char) => {
                      const checked = selectedCharacterId === char.id;
                      return (
                        <button
                          key={char.id}
                          type="button"
                          role="radio"
                          aria-checked={checked}
                          onClick={() => setSelectedCharacterId(char.id)}
                          className="glass-row flex min-h-14 w-full items-center gap-3 py-1.5 pl-3.5 pr-3.5 text-left"
                        >
                          <Avatar src={char.avatarUrl} name={char.name} size={36} />
                          <span className="min-w-0 flex-1 truncate text-[15px] text-content">{char.name}</span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                              checked ? "border-accent" : "border-white/30"
                            )}
                          >
                            {checked && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {selectedChar && (
                    <p className="ml-1 text-xs text-content-muted">
                      Ветка будет добавлена к персонажу «{selectedChar.name}».
                    </p>
                  )}
                </>
              )}
            </div>

            <label className="block space-y-1.5">
              <span className="ml-1 block text-[13px] font-semibold text-zinc-300">Название ветки</span>
              <input
                id={titleInputId}
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Введите название ветки..."
                className="input-field"
              />
            </label>
          </>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-danger/30 bg-danger/5 p-3.5 text-sm leading-relaxed text-danger"
          >
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="[overflow-wrap:anywhere]">{error}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}

import { useState, useEffect, useId, useRef } from "react";
import { AlertCircle, Check, Copy, Loader2, RefreshCw } from "lucide-react";
import { Modal } from "./Modal";
import { getApiConfig } from "../../db";
import { requestImagePrompt } from "../../services/apiClient";
import type { Character } from "../../types";
import { cn } from "../../utils/cn";
import { copyTextToClipboard } from "../../utils/clipboard";

interface Props {
  open: boolean;
  onClose: () => void;
  character: Character;
}

/*
 * label и promptSpec — часть существующего запроса.
 * Не изменяем их ради оформления.
 */
const STYLES = [
  {
    id: "casual_phone",
    label: "📱 Casual Фото (iPhone)",
    promptSpec:
      "Aesthetic candid smartphone photo, taken on iPhone 15 Pro portrait mode, casual lifestyle aesthetic, naturally beautiful, stunning charming face, clear smooth glowing skin, natural soft daylight, authentic candid vibe, flattering angle, aesthetic instagram photo",
  },
  {
    id: "soft_portrait",
    label: "📸 Мягкий Портрет",
    promptSpec:
      "Soft aesthetic photography, 35mm f/1.8 shallow depth of field, beautiful attractive young woman, glowing clear skin, soft warm golden hour light, cinematic pleasant color grading, high aesthetic, natural charm",
  },
  {
    id: "anime",
    label: "🌸 Аниме",
    promptSpec:
      "Modern high-end aesthetic anime style, Makoto Shinkai / Kyoto Animation visual novel art, gorgeous expressive eyes, vibrant atmospheric lighting, clean line art, charming expression",
  },
  {
    id: "manhwa",
    label: "✨ Манхва / Webtoon",
    promptSpec:
      "Modern Korean Manhwa aesthetic, romantic webtoon cover art, crisp beautiful character art, clean shading, captivating gaze, stylish aesthetic",
  },
  {
    id: "cinematic_dark",
    label: "🌃 Dark Neon / Mood",
    promptSpec:
      "Moody atmospheric portrait, soft neon city ambient lights, beautiful aesthetic face, glowing clear skin, stylish street fashion, volumetric soft night glow, cinematic 35mm",
  },
];

/* Только отображение — эти значения не передаются модели. */
const STYLE_PRESENTATION: Record<string, { label: string }> = {
  casual_phone: { label: "Фото · iPhone" },
  soft_portrait: { label: "Мягкий портрет" },
  anime: { label: "Аниме" },
  manhwa: { label: "Манхва" },
  cinematic_dark: { label: "Dark Neon" },
};

export function ImagePromptModal({
  open,
  onClose,
  character,
}: Props) {
  const [selectedStyle, setSelectedStyle] = useState(STYLES[0].id);
  const [frameType, setFrameType] = useState<
    "avatar" | "wallpaper"
  >("avatar");

  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(
    null
  );
  const [copyError, setCopyError] = useState<string | null>(null);

  const id = useId();
  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const generate = async (
    styleId = selectedStyle,
    type = frameType
  ) => {
    const requestId = ++requestIdRef.current;

    setLoading(true);
    setCopied(false);
    setCopyError(null);
    setGenerationError(null);

    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }

    try {
      const apiConfig = await getApiConfig();
      const style =
        STYLES.find((item) => item.id === styleId) || STYLES[0];

      const result = await requestImagePrompt(
        apiConfig,
        character,
        `${style.label}: ${style.promptSpec}`,
        type
      );

      /*
       * Более старый ответ не должен подменить результат
       * последнего выбранного стиля или типа кадра.
       * Запросы не отменяются и новые запросы не создаются.
       */
      if (
        mountedRef.current &&
        requestId === requestIdRef.current
      ) {
        setPrompt(result);
      }
    } catch {
      if (
        mountedRef.current &&
        requestId === requestIdRef.current
      ) {
        setPrompt("");
        setGenerationError(
          "Ошибка генерации промпта. Проверьте настройки API и попробуйте ещё раз."
        );
      }
    } finally {
      if (
        mountedRef.current &&
        requestId === requestIdRef.current
      ) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (open && character) {
      void generate(selectedStyle, frameType);
    }

    /*
     * Существующие триггеры сохранены:
     * открытие окна и смена персонажа.
     * Выбор стиля/кадра запускается обработчиками ниже.
     */
  }, [open, character?.id]);

  const handleCopy = async () => {
    if (!prompt || loading || generationError) return;

    const requestId = requestIdRef.current;
    setCopyError(null);

    try {
      await copyTextToClipboard(prompt);

      if (
        !mountedRef.current ||
        requestId !== requestIdRef.current
      ) {
        return;
      }

      setCopied(true);

      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }

      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      if (
        mountedRef.current &&
        requestId === requestIdRef.current
      ) {
        setCopied(false);
        setCopyError(
          "Не удалось скопировать промпт. Можно выделить текст в поле и скопировать его вручную."
        );
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      size="md"
      title="Промпт для арта"
      footer={
        <div className="space-y-2">
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => void generate(selectedStyle, frameType)}
              disabled={loading}
              className="btn btn--accent min-h-12 flex-1"
            >
              <RefreshCw size={16} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
              Ещё вариант
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!prompt || loading || !!generationError}
              className="btn btn--primary min-h-12 flex-1"
            >
              {copied ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
              {copied ? "Скопировано" : "Копировать"}
            </button>
          </div>
          <div role="status" aria-live="polite" className="sr-only">
            {copied ? "Промпт скопирован." : ""}
          </div>
          {copyError && (
            <p role="alert" className="text-[13px] leading-relaxed text-danger">
              {copyError}
            </p>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <p className="ml-1 text-[13px] leading-relaxed text-content-secondary">
          {character.name} · английский промпт по описанию персонажа. Здесь создаётся текст, а не изображение.
        </p>

        <div
          role="group"
          aria-label="Тип изображения"
          className="grid grid-cols-2 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]"
        >
          {(
            [
              { value: "avatar", label: "Портрет" },
              { value: "wallpaper", label: "Сцена / фон" },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={frameType === option.value}
              onClick={() => {
                setFrameType(option.value);
                void generate(selectedStyle, option.value);
              }}
              className={cn(
                "min-h-10 rounded-[11px] text-[13px] font-semibold transition-colors",
                frameType === option.value ? "bg-accent-solid text-on-accent" : "text-content-secondary hover:text-content"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 ml-1 text-[13px] font-semibold text-zinc-300">Стиль</legend>
          <div className="flex flex-wrap gap-2">
            {STYLES.map((style) => {
              const selected = selectedStyle === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setSelectedStyle(style.id);
                    void generate(style.id, frameType);
                  }}
                  className="chip chip--lg"
                >
                  {STYLE_PRESENTATION[style.id]?.label ?? style.label}
                </button>
              );
            })}
          </div>
          <p className="ml-1 mt-2 text-xs leading-relaxed text-content-muted">
            Открытие окна и выбор стиля или типа запускают запрос к модели.
          </p>
        </fieldset>

        <section
          className={cn(
            "relative rounded-[var(--radius-card)] border p-3.5",
            prompt && !loading && !generationError ? "border-accent/35 bg-[#151225]" : "border-white/[0.08] bg-white/[0.03]"
          )}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor={`${id}-prompt`} className="section-label">
              Готовый промпт
            </label>
            {prompt && !loading && !generationError && (
              <span className="text-xs tabular-nums text-content-muted">
                {prompt.length.toLocaleString("ru-RU")} симв.
              </span>
            )}
          </div>
          <textarea
            id={`${id}-prompt`}
            readOnly
            rows={7}
            lang="en"
            spellCheck={false}
            aria-busy={loading}
            aria-describedby={generationError ? `${id}-generation-error` : undefined}
            value={loading ? "" : prompt}
            placeholder={loading ? "" : "Здесь появится готовый промпт."}
            className="w-full resize-y bg-transparent font-mono text-[13px] leading-relaxed text-zinc-200 placeholder:text-content-muted focus:outline-none"
          />

          {loading && (
            <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-5 text-center">
              <Loader2 size={24} strokeWidth={1.8} aria-hidden="true" className="animate-spin text-accent" />
              <p className="text-sm text-content-secondary">Составляем промпт по описанию персонажа…</p>
            </div>
          )}
        </section>

        {generationError && (
          <div
            id={`${id}-generation-error`}
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-danger/30 bg-danger/5 p-3.5"
          >
            <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
            <p className="min-w-0 text-sm leading-relaxed text-danger">{generationError}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { formatMessageTime } from "../../utils/date";

interface ThoughtModalProps {
  open: boolean;
  onClose: () => void;
  thought: string;
  /** Тот, кто думал: в групповой сцене это автор реплики, а не лидер ветки. */
  characterName: string;
  avatarUrl?: string;
  /** Время реплики, к которой относится мысль. */
  timestamp?: number;
}

/**
 * Тайная мысль персонажа к одной реплике. Только чтение: вектор следующих
 * мыслей выбирается в панели режиссёра («Сцена → Скрытые мысли»).
 */
export function ThoughtModal({
  open,
  onClose,
  thought,
  characterName,
  avatarUrl,
  timestamp,
}: ThoughtModalProps) {
  const text = thought.trim();

  return (
    <Modal open={open} onClose={onClose} title="Тайная мысль" size="md" glow>
      <div className="space-y-5 pb-1">
        <div className="flex items-center gap-3">
          <Avatar src={avatarUrl} name={characterName} size={44} className="shrink-0" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-content">{characterName}</p>
            <p className="text-xs text-content-secondary">
              думает про себя{timestamp ? ` · ${formatMessageTime(timestamp)}` : ""}
            </p>
          </div>
        </div>

        {text ? (
          <figure className="relative m-0 overflow-hidden rounded-[20px] border border-accent/20 bg-[linear-gradient(160deg,rgba(139,92,246,0.14)_0%,rgba(139,92,246,0.04)_60%,rgba(255,255,255,0.02)_100%)] px-5 pb-5 pt-10">
            <span
              aria-hidden="true"
              className="novel-font pointer-events-none absolute left-4 top-2 select-none text-[64px] leading-[0.9] text-accent/30"
            >
              “
            </span>
            <blockquote className="relative m-0">
              <p className="novel-font whitespace-pre-wrap text-[18px] italic leading-[1.75] text-zinc-100 [overflow-wrap:anywhere]">
                {text}
              </p>
            </blockquote>
          </figure>
        ) : (
          <p className="rounded-2xl border border-dashed border-white/[0.1] p-5 text-center text-sm text-content-secondary">
            Для этой реплики мысль не сохранена.
          </p>
        )}

        <p className="text-center text-xs leading-relaxed text-content-muted">
          Другие персонажи этого не слышат. Каким будет следующий внутренний голос,
          настраивается в панели режиссёра.
        </p>
      </div>
    </Modal>
  );
}

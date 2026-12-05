import { renderRoleplayText } from "../../utils/textRenderer";
import { parseFateTag } from "../../services/dice";
import type {
  Character,
  Message,
  UserProfile,
} from "../../types";
import { cn } from "../../utils/cn";
import { FateBadge } from "./FateBadge";

interface NovelReaderProps {
  messages: Message[];
  character: Character;
  userProfile: UserProfile;
  revealingFateId?: string | null;
  /** Групповая сцена: имя автора конкретной реплики. */
  resolveSpeakerName?: (message: Message) => string;
}

export function NovelReader({
  messages,
  character,
  userProfile,
  revealingFateId,
  resolveSpeakerName,
}: NovelReaderProps) {
  return (
    <article
      aria-label="История в режиме книги"
      className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-5 sm:py-6"
    >
      <div className="rounded-[20px] bg-surface px-5 py-6 sm:px-8 sm:py-8 lg:px-10">
        {messages.length === 0 ? (
          <p className="py-6 text-base leading-relaxed text-content-secondary">
            В этой истории пока нет сообщений.
          </p>
        ) : (
          <div className="mx-auto max-w-[62ch] space-y-6 sm:space-y-7">
            {messages.map((message) => {
              const rawText =
                message.swipes[message.currentSwipeIndex] ?? "";

              const fateInfo = parseFateTag(rawText);
              const displayText = fateInfo
                ? fateInfo.cleanText
                : rawText;

              const isUser = message.sender === "user";
              const senderName = isUser
                ? userProfile.name
                : resolveSpeakerName?.(message) || character.name;

              const isOOC =
                displayText.startsWith("[OOC:") ||
                displayText.startsWith("[Вне роли:");

              return (
                <section
                  key={message.id}
                  id={`novel-msg-${message.id}`}
                  aria-label={`Сообщение: ${senderName}`}
                  className="min-w-0"
                >
                  {(message.fate || fateInfo) && (
                    <div className="mb-3">
                      <FateBadge
                        fate={message.fate}
                        legacy={fateInfo}
                        animate={message.id === revealingFateId}
                      />
                    </div>
                  )}

                  {isOOC && (
                    <p className="mb-2 text-xs font-medium text-warning">
                      Вне роли · OOC
                    </p>
                  )}

                  <p className="novel-font whitespace-pre-wrap text-lg leading-[1.85] text-content [overflow-wrap:anywhere]">
                    <span
                      className={cn(
                        "mr-2 font-semibold",
                        isUser
                          ? "text-[var(--relationship-affection)]"
                          : "text-accent"
                      )}
                    >
                      {senderName}:
                    </span>
                    {renderRoleplayText(displayText)}
                  </p>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </article>
  );
}

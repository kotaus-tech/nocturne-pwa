import { useState, useMemo } from "react";
import { Check, Copy, Info } from "lucide-react";
import { Modal } from "../common/Modal";
import { characterView } from "../../services/secretChannel";
import { MysteryPlaceholder } from "../common/MysteryPlaceholder";
import type { Character, ChatSession, Message, UserProfile, ApiConfig } from "../../types";
import {
  buildPromptParts,
  composeTurnTail,
} from "../../services/promptBuilder";
import { isLocalEndpoint, messagesToTurns } from "../../services/apiClient";
import {
  buildCharacterIndex,
  getParticipantMemory,
  isRemoteThreadMessage,
  statsForCharacter,
} from "../../services/groupScene";
import { copyTextToClipboard } from "../../utils/clipboard";
import { cn } from "../../utils/cn";

interface PromptInspectorModalProps {
  open: boolean;
  onClose: () => void;
  character: Character;
  session: ChatSession;
  userProfile: UserProfile;
  apiConfig: ApiConfig;
  contextMessages: Message[];
  lastAssistantMessage?: Message;
  /** Групповая сцена: все участники (первый — основной персонаж ветки). */
  participants?: Character[];
  /** Групповая сцена: кто сейчас за кадром — блок присутствия в промпте. */
  absent?: { character: Character; reason?: string }[];
  /** Кто отвечал в последнем запросе — для него и показывается промпт. */
  speakerId?: string;
}

type TabKey = "overview" | "system" | "turns" | "raw";

function estimateTokens(text: string): number {
  if (!text) return 0;
  // Калибровка токенизатора: в среднем 3.2 символа на токен для русского и 4.0 для латиницы
  const cyrillicCount = (text.match(/[а-яА-ЯёЁ]/g) || []).length;
  const ratio = cyrillicCount > text.length * 0.4 ? 3.1 : 3.8;
  return Math.ceil(text.length / ratio);
}

export function PromptInspectorModal({
  open,
  onClose,
  character,
  session,
  userProfile,
  apiConfig,
  contextMessages,
  lastAssistantMessage,
  participants,
  absent,
  speakerId,
}: PromptInspectorModalProps) {
  // Инспектор показывает ровно то, что уходит персонажам: без тайных действий.
  const characterMessages = useMemo(() => characterView(contextMessages), [contextMessages]);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isLocal = isLocalEndpoint(apiConfig.baseUrl);

  const roster = participants && participants.length > 1 ? participants : null;
  const activeSpeaker =
    (roster && speakerId && roster.find((item) => item.id === speakerId)) ||
    (roster && roster.find((item) => item.id === character.id)) ||
    character;
  const othersKey = roster
    ? roster
        .filter((item) => item.id !== activeSpeaker.id)
        .map((item) => item.id)
        .join(",")
    : "";

  const others = useMemo(
    () => roster?.filter((item) => item.id !== activeSpeaker.id) ?? [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [othersKey, roster]
  );

  const speakerStats = useMemo(() => {
    if (!roster) return undefined;

    return statsForCharacter(
      session,
      activeSpeaker.id,
      buildCharacterIndex(roster)
    );
  }, [roster, session, activeSpeaker.id]);

  // Сборка запроса так же, как в ChatView: стабильный префикс, история и
  // эфемерный хвост хода после неё. Хвост не сохраняется в истории.
  const promptParts = useMemo(() => {
    const absentIds = new Set((absent ?? []).map((item) => item.character.id));
    const presentList = (participants ?? [character]).filter(
      (item) => !absentIds.has(item.id)
    );
    // Дистанционные ответы отсутствующих не попадают в основную сцену.
    const sceneMessages = characterMessages.filter(
      (message) => !isRemoteThreadMessage(message, participants ?? [character], presentList)
    );

    const memory = getParticipantMemory(session, activeSpeaker.id);

    return buildPromptParts(
      activeSpeaker,
      session,
      userProfile,
      sceneMessages,
      isLocal,
      others.length > 0
        ? {
            others,
            currentStats: speakerStats,
            absent,
            relations: session.relations,
            personalMemory: {
              privateNotes: memory.privateNotes,
              intention: memory.intention,
            },
          }
        : undefined
    );
  }, [
    activeSpeaker,
    session,
    userProfile,
    characterMessages,
    isLocal,
    others,
    absent,
    speakerStats,
    participants,
    character,
  ]);

  const systemPrompt = promptParts.system;

  // Сборка массива реплик turns (история окна)
  const historyTurns = useMemo(() => {
    const options = { hidePendingFate: true };
    if (!roster) return messagesToTurns(characterMessages, undefined, options);

    const namesById = new Map(roster.map((item) => [item.id, item.name]));

    return messagesToTurns(characterMessages, (message) => {
      const authorId = message.characterId ?? character.id;
      if (authorId === activeSpeaker.id) return undefined;
      return namesById.get(authorId) || message.characterName;
    }, options);
  }, [characterMessages, roster, activeSpeaker.id, character.id]);

  // Хвост хода: контекст без директивы. Директива продолжения/инициативы и
  // подсказка адресата добавляются только к конкретному ручному запросу.
  const tailText = useMemo(
    () => composeTurnTail(promptParts.turnContext),
    [promptParts.turnContext]
  );

  const turns = useMemo(
    () =>
      tailText ? [...historyTurns, { role: "user" as const, content: tailText }] : historyTurns,
    [historyTurns, tailText]
  );

  // Расчёт метрик токенов
  const systemTokens = useMemo(() => estimateTokens(systemPrompt), [systemPrompt]);

  const historyText = useMemo(() => {
    return historyTurns.map((t) => `${t.role}: ${t.content}`).join("\n\n");
  }, [historyTurns]);

  const historyTokens = useMemo(() => estimateTokens(historyText), [historyText]);

  const tailTokens = useMemo(() => estimateTokens(tailText), [tailText]);

  const turnsText = useMemo(() => {
    return turns.map((t) => `${t.role}: ${t.content}`).join("\n\n");
  }, [turns]);

  const turnsTokens = historyTokens + tailTokens;

  const inputTokensTotal = systemTokens + turnsTokens;

  const outputText = lastAssistantMessage
    ? lastAssistantMessage.swipes[lastAssistantMessage.currentSwipeIndex] || ""
    : "";

  const outputTokens = useMemo(() => estimateTokens(outputText), [outputText]);

  const handleCopy = async (text: string, key: string) => {
    await copyTextToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Режим тайны: инспектор целиком скрыт (в нём мысли, намерения, память).
  if (session.mysteryMode) {
    return (
      <Modal open={open} onClose={onClose} title="Инспектор скрыт" size="md">
        <div className="space-y-4">
          <MysteryPlaceholder lines={3} />
          <p className="text-xs leading-relaxed text-content-secondary">
            Инспектор показывает полный запрос к модели и скрыт режимом тайны.
            Выключите режим тайны в режиссёре, чтобы его открыть. Сам запрос при
            этом не меняется.
          </p>
        </div>
      </Modal>
    );
  }

  const parts = [
    { label: "Системный", tokens: systemTokens, color: "var(--accent-primary)" },
    { label: "История", tokens: historyTokens, color: "var(--info)" },
    { label: "Контекст хода", tokens: tailTokens, color: "var(--warning)" },
    { label: "Ответ", tokens: outputTokens, color: "var(--success)" },
  ];
  const partsTotal = Math.max(1, parts.reduce((sum, part) => sum + part.tokens, 0));

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Параметры" },
    { key: "system", label: "Системный" },
    { key: "turns", label: "История" },
    { key: "raw", label: "Ответ" },
  ];

  const copyButton = (text: string, key: string, label = "Копировать") => (
    <button type="button" onClick={() => handleCopy(text, key)} className="btn btn--secondary btn--sm shrink-0">
      {copiedKey === key ? (
        <Check size={14} className="text-success" aria-hidden="true" />
      ) : (
        <Copy size={14} aria-hidden="true" />
      )}
      {copiedKey === key ? "Скопировано" : label}
    </button>
  );

  const paramRows = [
    { k: "Модель", v: apiConfig.model || "openai/gpt-4o-mini" },
    { k: "Провайдер / режим", v: `${apiConfig.mode}${isLocal ? " (Local)" : ""}` },
    { k: "Окно истории", v: apiConfig.steppedContextEnabled !== false ? "Ступенчатое (KV-кэш)" : "Скользящее" },
    { k: "Температура", v: String(apiConfig.temperature) },
    { k: "Top-P / Top-K", v: `${apiConfig.topP ?? 0.9} / ${apiConfig.topK ?? 40}` },
    { k: "Штрафы (pres / freq)", v: `${apiConfig.presencePenalty ?? 0} / ${apiConfig.frequencyPenalty ?? 0}` },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Инспектор контекста" size="lg" variant="fullscreen">
      <div className="space-y-4">
        <section className="glass-card space-y-3 p-3.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[28px] font-bold tabular-nums text-content">~{inputTokensTotal.toLocaleString("ru-RU")}</span>
            <span className="text-sm text-content-secondary">ток. в запросе</span>
            <span className="ml-auto text-xs tabular-nums text-content-muted">
              {(systemPrompt.length + turnsText.length).toLocaleString("ru-RU")} симв.
            </span>
          </div>
          <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
            {parts.map((part) =>
              part.tokens > 0 ? (
                <span key={part.label} style={{ width: `${(part.tokens / partsTotal) * 100}%`, background: part.color }} />
              ) : null
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            {parts.map((part) => (
              <div key={part.label} className="flex items-center gap-2 text-[13px]">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: part.color }} />
                <dt className="flex-1 text-zinc-300">{part.label}</dt>
                <dd className="tabular-nums text-content-secondary">~{part.tokens.toLocaleString("ru-RU")}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-content-muted">
            Системный префикс кэшируется · реплик в окне: {historyTurns.length}
          </p>
        </section>

        <div
          role="tablist"
          aria-label="Части запроса"
          className="grid grid-cols-4 gap-0.5 rounded-[14px] border border-glass-border bg-white/[0.05] p-[3px]"
        >
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "min-h-10 rounded-[11px] px-1 text-[13px] font-semibold whitespace-nowrap transition-colors",
                activeTab === tab.key ? "bg-accent-solid text-on-accent" : "text-content-secondary hover:text-content"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "overview" && (
          <div className="space-y-3">
            <div className="glass-card overflow-hidden">
              {paramRows.map((row) => (
                <div key={row.k} className="glass-row flex min-h-12 items-center gap-3 px-3.5 py-2">
                  <span className="flex-1 text-sm text-content-secondary">{row.k}</span>
                  <span className="min-w-0 truncate text-right text-sm font-semibold text-content">{row.v}</span>
                </div>
              ))}
            </div>

            <details className="glass-card px-3.5">
              <summary className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-semibold text-content">
                <Info size={15} className="shrink-0 text-accent" aria-hidden="true" />
                Как расходуются токены в этой ветке
              </summary>
              <div className="space-y-2 pb-3.5 text-[13px] leading-relaxed text-content-secondary">
                <p>
                  Системный префикс (правила, паспорта, синопсис) и история при ступенчатом окне совпадают побайтно
                  между ходами, поэтому провайдер с автоматическим кэшем может их переиспользовать. Изменчивый контекст
                  хода (шкалы, лор, заметки режиссёра, мысли, присутствие) идёт отдельным служебным сообщением в конце
                  запроса и в кэш не попадает.
                </p>
                <p>
                  Каждые 8 сообщений фоновый экстрактор памяти сохраняет важные события в синопсис и дневник персонажа.
                </p>
              </div>
            </details>
          </div>
        )}

        {activeTab === "system" && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[13px] text-content-secondary">
                ~{systemTokens.toLocaleString("ru-RU")} ток. · {systemPrompt.length.toLocaleString("ru-RU")} симв.
              </span>
              {copyButton(systemPrompt, "system")}
            </div>
            <pre className="max-h-[60vh] overflow-y-auto overscroll-contain whitespace-pre-wrap rounded-[14px] border border-white/[0.08] bg-[#0a0c12] p-3.5 font-mono text-xs leading-relaxed text-zinc-300 select-text">
              {systemPrompt}
            </pre>
          </div>
        )}

        {activeTab === "turns" && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[13px] leading-snug text-content-secondary">
                Реплик: {historyTurns.length} · ~{historyTokens.toLocaleString("ru-RU")} ток.
                {tailText ? ` · хвост хода ~${tailTokens.toLocaleString("ru-RU")}, не сохраняется` : ""}
              </span>
              {copyButton(turnsText, "turns")}
            </div>

            <div className="max-h-[60vh] space-y-2 overflow-y-auto overscroll-contain">
              {turns.map((turn, idx) => {
                const isTail = Boolean(tailText) && idx === turns.length - 1;
                return (
                  <div
                    key={idx}
                    className={cn(
                      "rounded-[14px] border p-3 text-[13px] leading-relaxed",
                      isTail
                        ? "border-dashed border-warning/40 bg-warning/5 text-zinc-300"
                        : turn.role === "user"
                          ? "border-accent/30 bg-[#271D40] text-zinc-100"
                          : "border-white/[0.07] bg-white/[0.04] text-zinc-200"
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold text-content-muted">
                      <span className="truncate">
                        {isTail
                          ? `#${idx + 1} · Хвост хода (служебный, не сохраняется)`
                          : `#${idx + 1} · ${turn.role === "user" ? userProfile.name : character.name}`}
                      </span>
                      <span className="shrink-0 tabular-nums">~{estimateTokens(turn.content)} ток.</span>
                    </div>
                    <p className="whitespace-pre-wrap select-text">{turn.content}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === "raw" &&
          (lastAssistantMessage ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[13px] text-content-secondary">
                  ~{outputTokens.toLocaleString("ru-RU")} ток. · {outputText.length.toLocaleString("ru-RU")} симв.
                </span>
                {copyButton(outputText, "output")}
              </div>

              {lastAssistantMessage.innerThought && (
                <div className="space-y-1 rounded-[14px] border border-accent/30 bg-accent/10 p-3.5">
                  <span className="section-label text-accent-soft-text">Скрытые мысли персонажа</span>
                  <p className="novel-font text-sm italic leading-relaxed text-zinc-200">
                    «{lastAssistantMessage.innerThought}»
                  </p>
                </div>
              )}

              <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-[14px] border border-white/[0.08] bg-[#0a0c12] p-3.5 font-mono text-xs leading-relaxed text-zinc-300 select-text">
                {outputText}
              </pre>

              {lastAssistantMessage.statsSnapshot && (
                <p className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-[13px] text-content-muted">
                  <span>Доверие <strong className="text-content">{lastAssistantMessage.statsSnapshot.trust}</strong></span>
                  <span>Привязанность <strong className="text-content">{lastAssistantMessage.statsSnapshot.affection}</strong></span>
                  <span>Напряжение <strong className="text-content">{lastAssistantMessage.statsSnapshot.tension}</strong></span>
                  <span>Статус <strong className="text-accent-soft-text">{lastAssistantMessage.statsSnapshot.statusTitle}</strong></span>
                </p>
              )}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-content-muted">В этой ветке пока нет ответов от персонажа.</p>
          ))}
      </div>
    </Modal>
  );
}

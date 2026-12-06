import { useState, useMemo } from "react";
import { Check, Copy, Info } from "lucide-react";
import { Modal } from "../common/Modal";
import { characterView } from "../../services/secretChannel";
import type { Character, ChatSession, Message, UserProfile, ApiConfig } from "../../types";
import { buildPromptParts, composeTurnTail } from "../../services/promptBuilder";
import { isLocalEndpoint, messagesToTurns, type LlmUsageStats } from "../../services/apiClient";
import { estimateTokens, fitHistoryToContext } from "../../services/contextWindow";
import {
  buildAssistantLabeler,
  buildCharacterIndex,
  getParticipantMemory,
  isRemoteThreadMessage,
  projectSceneHistory,
  resolveSpeakerName,
  statsForCharacter,
} from "../../services/groupScene";
import { isPlayerOocMessage } from "../../services/turnDirectives";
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
  chronicleHistory?: Message[];
  currentTurnIndex?: number;
  lastAssistantMessage?: Message;
  participants?: Character[];
  absent?: { character: Character; reason?: string }[];
  speakerId?: string;
  lastUsage?: LlmUsageStats;
}

type TabKey = "overview" | "system" | "turns" | "raw";

function formatTokens(count: number | undefined): string {
  return count === undefined ? "—" : count.toLocaleString("ru-RU");
}

function PromptTokenSummary({
  rows,
  usage,
}: {
  rows: { label: string; tokens: number }[];
  usage?: LlmUsageStats;
}) {
  const cachePercent = usage?.cachedTokens !== undefined && usage.promptTokens && usage.promptTokens > 0
    ? ` (${(usage.cachedTokens / usage.promptTokens).toLocaleString("ru-RU", { style: "percent", maximumFractionDigits: 1 })})`
    : "";

  return (
    <section className="glass-card space-y-3 p-3.5">
      <h3 className="text-sm font-semibold text-content">Оценка токенов</h3>
      <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {rows.map(({ label, tokens }) => (
          <div key={label} className="flex items-baseline justify-between gap-2 text-[13px]">
            <dt className="text-content-secondary">{label}</dt>
            <dd className="font-semibold tabular-nums text-content">~{formatTokens(tokens)}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-glass-border pt-2.5 text-xs leading-relaxed tabular-nums text-content-secondary">
        {usage
          ? <>Факт API: вход {formatTokens(usage.promptTokens)} ток. · из кэша {formatTokens(usage.cachedTokens)} ток.{cachePercent} · ответ {formatTokens(usage.completionTokens)} ток.
            {usage.cacheWriteTokens !== undefined && <> · записано в кэш {formatTokens(usage.cacheWriteTokens)} ток.</>}</>
          : "Статистика API для последнего ответа недоступна."}
      </p>
    </section>
  );
}

export function PromptInspectorModal({
  open,
  onClose,
  character,
  session,
  userProfile,
  apiConfig,
  contextMessages,
  chronicleHistory,
  currentTurnIndex,
  lastAssistantMessage,
  participants,
  absent,
  speakerId,
  lastUsage,
}: PromptInspectorModalProps) {
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isLocal = isLocalEndpoint(apiConfig.baseUrl);
  const isGroup = (participants?.length ?? 0) > 1;
  const { promptParts, historyTurns, tailText } = useMemo(() => {
    const roster = participants ?? [character];
    const activeSpeaker = roster.find((item) => item.id === speakerId) ?? character;
    const index = buildCharacterIndex(roster);
    const absentIds = new Set((absent ?? []).map((item) => item.character.id));
    const presentList = roster.filter((item) => !absentIds.has(item.id));
    const sceneMessages = characterView(contextMessages).filter(
      (message) => !isRemoteThreadMessage(message, roster, presentList)
    );
    const sceneHistory = projectSceneHistory(
      sceneMessages, activeSpeaker.id, isGroup && session.strictPresenceFilter === true
    );
    const parts = buildPromptParts(
      activeSpeaker,
      session,
      userProfile,
      sceneHistory.visibleMessages,
      isLocal,
      isGroup
        ? {
            others: presentList.filter((item) => item.id !== activeSpeaker.id),
            currentStats: statsForCharacter(session, activeSpeaker.id, index),
            absent,
            relations: session.relations,
            chronicleHistory,
            personalMemory: getParticipantMemory(session, activeSpeaker.id),
          }
        : undefined,
      isPlayerOocMessage(sceneHistory.history.at(-1)),
      currentTurnIndex
    );
    const labeler = isGroup ? buildAssistantLabeler(
      (message) => resolveSpeakerName(message, character, index, userProfile.name)
    ) : undefined;
    const tail = composeTurnTail(parts.turnContext);
    const history = fitHistoryToContext(messagesToTurns(sceneHistory.history, labeler, { hidePendingFate: true }), {
      system: parts.system,
      tail,
      isLocal,
      numCtx: apiConfig.localNumCtx,
      maxTokens: apiConfig.maxTokens,
    });
    return { promptParts: parts, historyTurns: history, tailText: tail };
  }, [
    session, userProfile, contextMessages, isLocal, isGroup, absent, participants,
    character, speakerId, apiConfig.localNumCtx, apiConfig.maxTokens, currentTurnIndex, chronicleHistory,
  ]);

  const systemPrompt = promptParts.system;
  const systemTokens = estimateTokens(systemPrompt);
  const historyTokens = historyTurns.reduce((total, turn) => total + estimateTokens(turn.content), 0);
  const tailTokens = estimateTokens(tailText);
  const { sectionChars } = promptParts;
  const systemCharacter = Math.floor(systemTokens * sectionChars.systemCharacter / Math.max(1, systemPrompt.length));
  const turnCharacter = Math.floor(tailTokens * sectionChars.turnCharacterAndKnowledge / Math.max(1, tailText.length));
  const lorebook = Math.floor(tailTokens * sectionChars.lorebook / Math.max(1, tailText.length));
  const tokenRows = [
    { label: "Общий system (кэш)", tokens: systemTokens - systemCharacter },
    { label: "История (кэш)", tokens: historyTokens },
    { label: "Персонаж и знания", tokens: systemCharacter + turnCharacter },
    { label: "Лорбук", tokens: lorebook },
    { label: "Хвост хода", tokens: tailTokens - turnCharacter - lorebook },
    { label: "Итого вход", tokens: systemTokens + historyTokens + tailTokens },
  ];

  if (session.mysteryMode) {
    return (
      <Modal open={open} onClose={onClose} title="Инспектор токенов" size="md">
        <PromptTokenSummary rows={tokenRows} usage={lastUsage} />
      </Modal>
    );
  }

  const turns = tailText ? [...historyTurns, { role: "user" as const, content: tailText }] : historyTurns;
  const turnsText = turns.map((turn) => `${turn.role}: ${turn.content}`).join("\n\n");
  const outputText = lastAssistantMessage?.swipes[lastAssistantMessage.currentSwipeIndex] ?? "";
  const outputTokens = estimateTokens(outputText);

  const handleCopy = async (text: string, key: string) => {
    await copyTextToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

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
        <PromptTokenSummary rows={tokenRows} usage={lastUsage} />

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
                  Оценка относится к текущему окну истории, а факт API — к последнему ответу.
                  Ступенчатое окно сохраняет начало истории, а изменчивый контекст хода идёт после неё.
                  Повторное использование токенов определяет провайдер.
                </p>
              </div>
            </details>
          </div>
        )}

        {activeTab === "system" && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[13px] text-content-secondary">
                ~{formatTokens(systemTokens)} ток. · {formatTokens(systemPrompt.length)} симв.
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
                Реплик: {historyTurns.length} · ~{formatTokens(historyTokens)} ток.
                {tailText ? ` · хвост хода ~${formatTokens(tailTokens)} ток.` : ""}
              </span>
              {copyButton(turnsText, "turns")}
            </div>

            <div className="max-h-[60vh] space-y-2 overflow-y-auto overscroll-contain">
              {turns.map((turn, index) => {
                const isTail = Boolean(tailText) && index === turns.length - 1;
                const author = turn.role === "user" ? userProfile.name : isGroup ? "Персонаж" : character.name;
                return (
                  <div
                    key={index}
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
                      <span className="truncate">#{index + 1} · {isTail ? "Хвост хода" : author}</span>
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

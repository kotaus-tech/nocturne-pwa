import type { ReactNode } from "react";
import { ChevronDown, RefreshCw, RotateCcw } from "lucide-react";
import type { GroupGenerationResult, GroupRegenerationSection } from "../../services/groupGenerator/types";
import { ErrorBanner } from "./GroupGeneratorFeedback";

/**
 * Результат Group DNA. «Создать ветку» и «Другой ансамбль» — в липкой панели
 * окна; здесь содержимое и частичная перегенерация по разделам.
 */
export function GroupGeneratorResult({
  result,
  error,
  onRegenerate,
  onBack,
}: {
  result: GroupGenerationResult;
  error: string | null;
  onRegenerate: (section: GroupRegenerationSection, label: string, targetKey?: string) => void;
  onBack: () => void;
}) {
  const names = new Map(result.blueprint.cast.map((item) => [item.key, item.name]));
  const who = (key: string) => (key === "player" ? "игрок" : names.get(key) ?? key);
  const scene = result.blueprint.scene;

  return (
    <div className="space-y-4">
      <div className="min-w-0 px-1">
        <h3 className="text-xl font-bold text-content">{scene.title}</h3>
        <p className="mt-0.5 text-[13px] leading-relaxed text-content-secondary">
          {scene.setting} · {scene.tone}
        </p>
      </div>

      <section className="space-y-2 rounded-[var(--radius-card)] border border-accent/35 bg-[#151225] py-3 pl-3.5 pr-1.5">
        <div className="flex items-center gap-2">
          <h4 className="flex-1 text-[15px] font-bold text-content">Общий опенинг</h4>
          <RegenButton label="Другой опенинг" onClick={() => onRegenerate("opening", "Перегенерируем опенинг")} />
        </div>
        <p className="novel-font whitespace-pre-wrap pr-2 text-[15px] leading-relaxed text-zinc-200">
          {result.blueprint.opening}
        </p>
        {scene.hook && <p className="pr-2 text-xs leading-relaxed text-content-secondary">{scene.hook}</p>}
      </section>

      <section className="glass-card space-y-1.5 p-3.5">
        <h4 className="text-[15px] font-bold text-content">Что происходит</h4>
        <p className="text-sm leading-relaxed text-zinc-200">{scene.premise}</p>
        <p className="text-sm leading-relaxed text-content-secondary">{scene.currentMoment}</p>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-2 pl-1">
          <h4 className="section-label flex-1">Герои</h4>
          <button type="button" onClick={() => onRegenerate("cast", "Пересобираем героев")} className="btn btn--ghost btn--sm -mr-2 text-accent-soft-text">
            Другой состав
          </button>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {result.blueprint.cast.map((character) => (
            <article key={character.key} className="glass-card space-y-1.5 py-3 pl-3.5 pr-1.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/[0.16] text-sm font-bold text-accent-soft-text"
                >
                  {character.name.slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <h5 className="truncate text-[15px] font-bold text-content">{character.name}</h5>
                  <p className="truncate text-xs text-content-secondary">
                    {character.age} · {character.tagline}
                  </p>
                </div>
                <RegenButton
                  label={`Перегенерировать только ${character.name}`}
                  onClick={() => onRegenerate("cast", `Перегенерируем только ${character.name}`, character.key)}
                />
              </div>
              <p className="pr-2 text-sm leading-relaxed text-zinc-300">{character.personality}</p>
              <Line label="Роль">{character.role}</Line>
              <Line label="Цель">{character.wants[0]}</Line>
              <Line label="Голос">
                {character.speech.register}; {character.speech.rhythm}
              </Line>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-2 pl-1">
          <h4 className="section-label flex-1">Связи внутри группы</h4>
          <button type="button" onClick={() => onRegenerate("relations", "Пересобираем связи")} className="btn btn--ghost btn--sm -mr-2 text-accent-soft-text">
            Другие связи
          </button>
        </div>
        <div className="glass-card overflow-hidden">
          {result.blueprint.relations.map((relation) => (
            <div key={`${relation.fromKey}-${relation.toKey}`} className="glass-row px-3.5 py-2.5">
              <p className="text-sm font-semibold text-content">
                {who(relation.fromKey)} → {who(relation.toKey)}
                <span className="font-normal text-content-secondary"> · {relation.label}</span>
              </p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-content-secondary">{relation.currentDynamic}</p>
            </div>
          ))}
        </div>
        <p className="ml-1 text-xs text-content-muted">Связи направленные: А может доверять Б, а Б при этом не доверять А.</p>
      </section>

      <div className="glass-card overflow-hidden">
        {(scene.playerAnchor ||
          (scene.locationConditions?.length ?? 0) > 0 ||
          (scene.ensembleRoles?.length ?? 0) > 0) && (
          <Fold
            title="Позиция игрока и место"
            hint={scene.playerAnchor?.visibleRole ?? "Социальная рамка и физика места"}
            action={<RegenButton label="Другая позиция игрока" onClick={() => onRegenerate("anchoring", "Пересобираем позицию игрока")} />}
          >
            {scene.playerAnchor && (
              <>
                <Line label="Позиция">{scene.playerAnchor.mode}</Line>
                <Line label="В сцене">{scene.playerAnchor.visibleRole}</Line>
                {scene.playerAnchor.playerKnowledge.length > 0 && (
                  <Line label="Игрок знает на старте">{scene.playerAnchor.playerKnowledge.join("; ")}</Line>
                )}
                {scene.playerAnchor.pressurePoints.length > 0 && (
                  <Line label="Точки давления">{scene.playerAnchor.pressurePoints.join("; ")}</Line>
                )}
              </>
            )}
            {scene.locationConditions && scene.locationConditions.length > 0 && (
              <Line label="Физические условия">{scene.locationConditions.join("; ")}</Line>
            )}
            {scene.ensembleRoles && scene.ensembleRoles.length > 0 && (
              <Line label="Доминанты ансамбля">{scene.ensembleRoles.join("; ")}</Line>
            )}
            {scene.microCatalyst && <Line label="Микро-катализатор">{scene.microCatalyst}</Line>}
          </Fold>
        )}

        {(result.blueprint.informationLayers?.length ?? 0) > 0 && (
          <Fold
            title="Скрытая социальная сетка"
            hint="Кто что знает: герои получают только свои знания"
            action={<RegenButton label="Другая сетка" onClick={() => onRegenerate("information", "Пересобираем скрытые связи")} />}
          >
            {result.blueprint.informationLayers?.map((layer, index) => (
              <div key={`${layer.type}-${index}`} className="space-y-0.5 rounded-xl bg-white/[0.04] p-3">
                <p className="text-sm font-semibold text-warning">{layer.type}</p>
                <p className="text-sm leading-relaxed text-zinc-200">{layer.content}</p>
                <Line label="Знают">{layer.holders.map(who).join(", ")}</Line>
                {layer.hiddenFrom.length > 0 && <Line label="Скрыто от">{layer.hiddenFrom.map(who).join(", ")}</Line>}
                {layer.visibleClue && <Line label="След">{layer.visibleClue}</Line>}
                {layer.revealCondition && <Line label="Раскрытие">{layer.revealCondition}</Line>}
              </div>
            ))}
          </Fold>
        )}

        {(result.blueprint.chemistry?.length ?? 0) > 0 && (
          <Fold
            title="Взрослый подтекст и химия"
            hint="Взаимность и границы обязательны"
            action={<RegenButton label="Другая химия" onClick={() => onRegenerate("chemistry", "Пересобираем взрослую химию")} />}
          >
            {result.blueprint.chemistry?.map((item, index) => (
              <div key={`${item.pattern}-${index}`} className="space-y-0.5 rounded-xl bg-white/[0.04] p-3">
                <p className="text-sm font-semibold text-accent-soft-text">{item.pattern}</p>
                <Line label="Участники">{item.participants.map(who).join(", ")}</Line>
                {item.intensity && <Line label="Интенсивность">{item.intensity}</Line>}
                {item.publicMask && <Line label="Снаружи">{item.publicMask}</Line>}
                {item.trigger && <Line label="Триггер">{item.trigger}</Line>}
                {item.boundaries.length > 0 && <Line label="Границы">{item.boundaries.join("; ")}</Line>}
              </div>
            ))}
          </Fold>
        )}
      </div>

      {error && <ErrorBanner message={error} />}

      <button type="button" onClick={onBack} className="btn btn--ghost w-full">
        <RotateCcw size={16} aria-hidden="true" />
        К настройкам
      </button>
    </div>
  );
}

function RegenButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="btn btn--ghost btn--round h-10 min-h-10 w-10 shrink-0 text-content-secondary"
    >
      <RefreshCw size={16} aria-hidden="true" />
    </button>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="pr-2 text-[13px] leading-relaxed text-zinc-300">
      <span className="text-content-muted">{label}:</span> {children}
    </p>
  );
}

/** Раскрывающийся раздел результата: тяжёлые подробности не мешают читать главное. */
function Fold({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="glass-row group">
      <summary className="flex min-h-[60px] cursor-pointer list-none items-center gap-2.5 py-1.5 pl-3.5 pr-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] text-content">{title}</span>
          <span className="block truncate text-xs text-content-secondary">{hint}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-content-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-2 pb-3.5 pl-3.5 pr-2">
        <div className="-mt-1 flex justify-end">{action}</div>
        {children}
      </div>
    </details>
  );
}

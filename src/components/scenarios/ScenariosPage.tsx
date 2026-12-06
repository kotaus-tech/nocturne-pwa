import { useState } from "react";
import { ArrowRight, BookOpen, Upload } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../db";
import { buildBlindScenarioPreview } from "../../services/storyImportV2";
import { TextDnaModal } from "../characters/TextDnaModal";
import { Avatar } from "../common/Avatar";
import { ScenarioCardModal, ScenarioCoverage } from "./ScenarioCardModal";

export function ScenariosPage({ onOpenSession }: { onOpenSession: (id: string) => void }) {
  const [importOpen, setImportOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const scenarios = useLiveQuery(() => db.scenarios.orderBy("updatedAt").reverse().toArray(), []);
  const selected = scenarios?.find(({ id }) => id === selectedId);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-8 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-content sm:text-3xl">Сценарии</h1>
        <button type="button" className="btn btn--primary min-h-11" onClick={() => setImportOpen(true)}>
          <Upload size={17} aria-hidden="true" />
          Импорт сценария
        </button>
      </header>

      {scenarios === undefined ? (
        <p role="status" className="text-sm text-content-muted">Загружаем сценарии…</p>
      ) : scenarios.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          {scenarios.map((scenario) => {
            const preview = buildBlindScenarioPreview(scenario);
            return (
              <li key={scenario.id}>
                <article className="glass-card flex h-full flex-col gap-3.5 p-4">
                  <div className="flex items-start gap-2.5">
                    <div className="flex shrink-0 -space-x-1.5">
                      {preview.cast.map(({ name, avatarUrl }, index) => (
                        <Avatar key={index} src={avatarUrl} name={name} size={30} className="ring-2 ring-surface" />
                      ))}
                    </div>
                    <div className="min-w-0">
                      <h2 className="break-words font-semibold leading-snug text-content">{preview.title}</h2>
                      {preview.tagline && <p className="mt-1 break-words text-xs text-content-muted">{preview.tagline}</p>}
                    </div>
                  </div>
                  {preview.safeSummary && <p className="line-clamp-4 break-words text-sm leading-relaxed text-content-secondary">{preview.safeSummary}</p>}
                  {(preview.genre || preview.tags.length > 0) && (
                    <p className="break-words text-xs text-accent-soft-text">{[preview.genre, ...preview.tags].filter(Boolean).join(" · ")}</p>
                  )}
                  <ScenarioCoverage counts={preview.counts} />
                  <button type="button" className="btn btn--secondary mt-auto self-start" onClick={() => setSelectedId(scenario.id)}>
                    Открыть сценарий
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </article>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="glass-card flex flex-col items-center gap-3 px-5 py-12 text-center">
          <BookOpen size={29} className="text-accent" aria-hidden="true" />
          <p className="font-semibold text-content">Сценариев пока нет</p>
          <p className="text-sm text-content-secondary">Загрузите файл .txt или .md, чтобы сохранить шаблон и начать прохождение.</p>
        </div>
      )}

      <TextDnaModal open={importOpen} onClose={() => setImportOpen(false)} onOpenSession={onOpenSession} />
      {selected && <ScenarioCardModal key={selected.id} scenario={selected} onClose={() => setSelectedId(null)} onOpenSession={onOpenSession} />}
    </div>
  );
}

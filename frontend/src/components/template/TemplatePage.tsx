import { useState } from 'react'
import { useStore } from '../../hooks/useStore'
import { Layout } from '../layout/Layout'
import { clsx } from 'clsx'
import { Download, ChevronDown, ChevronUp, Key, Hash } from 'lucide-react'
import type { TemplateEntitySetting, NerRule } from '../../types'

function ScoreRing({ score }: { score: number }) {
  const pct = Math.round(score * 100)
  const r   = 18
  const circ = 2 * Math.PI * r
  const dash = (score * circ).toFixed(1)
  const color = score >= 0.9 ? '#34d399' : score >= 0.6 ? '#fbbf24' : '#fb7185'

  return (
    <div className="relative w-12 h-12 shrink-0">
      <svg width="48" height="48" viewBox="0 0 48 48" className="-rotate-90">
        <circle cx="24" cy="24" r={r} fill="none" stroke="var(--border)" strokeWidth="3"/>
        <circle
          cx="24" cy="24" r={r}
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium" style={{ color }}>
        {pct}%
      </span>
    </div>
  )
}

function NerRuleCard({ rule }: { rule: NerRule }) {
  const [open, setOpen] = useState(false)

  return (
    <div className="rounded-lg border border-[var(--border)] overflow-hidden">
      <div
        className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-[var(--surface)] transition-colors"
        onClick={() => setOpen(o => !o)}
      >
        <span className="badge badge-gray mono text-[10px]">{rule.nerRuleType}</span>
        <span className="text-xs text-[var(--text-muted)] flex-1 truncate">{rule.name}</span>
        {open ? <ChevronUp size={12} className="text-[var(--text-faint)]"/> : <ChevronDown size={12} className="text-[var(--text-faint)]"/>}
      </div>

      {open && (
        <div className="border-t border-[var(--border)] bg-[var(--bg)] px-3 py-3 space-y-3 animate-fade-in">
          {/* Value match setting */}
          {rule.valueMatchSetting && (
            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <Hash size={11} className="text-[var(--accent)]" />
                <span className="text-[10px] font-medium text-[var(--accent)] uppercase tracking-wider">Value patterns</span>
              </div>
              {rule.valueMatchSetting.patterns.map((p, i) => (
                <div key={i} className="mono text-[11px] text-[var(--text-muted)] bg-[var(--surface)] rounded px-2 py-1 mb-1 break-all">
                  {p.pattern || <span className="text-[var(--text-faint)] italic">no pattern</span>}
                </div>
              ))}
              {rule.valueMatchSetting.patterns.length === 0 && (
                <p className="text-[11px] text-[var(--text-faint)] italic">No inline patterns</p>
              )}
            </div>
          )}

          {/* Key match setting */}
          {rule.keyMatchSetting && (
            <div>
              <div className="flex items-center gap-1.5 mb-1.5">
                <Key size={11} className="text-[var(--warn)]" />
                <span className="text-[10px] font-medium text-[var(--warn)] uppercase tracking-wider">Key patterns</span>
              </div>
              {rule.keyMatchSetting.patterns.map((p, i) => (
                <div key={i} className="mono text-[11px] text-[var(--text-muted)] bg-[var(--surface)] rounded px-2 py-1 mb-1 break-all">
                  {p.pattern || <span className="text-[var(--text-faint)] italic">no pattern</span>}
                </div>
              ))}
            </div>
          )}

          {/* Connection info */}
          <div className="flex gap-2 text-[10px] text-[var(--text-faint)]">
            <span>connection: <span className="mono text-[var(--text-muted)]">{rule.connectionType}</span></span>
            <span>direction: <span className="mono text-[var(--text-muted)]">{rule.direction}</span></span>
          </div>
        </div>
      )}
    </div>
  )
}

function EntityCard({ tes }: { tes: TemplateEntitySetting }) {
  const [open, setOpen] = useState(false)
  const score = tes.validationScore
  const matches = tes.extractionResult?.value_matches ?? []

  return (
    <div className="card overflow-hidden animate-slide-up">
      <div
        className="flex items-center gap-4 p-4 cursor-pointer hover:bg-[var(--surface2)] transition-colors"
        onClick={() => setOpen(o => !o)}
      >
        <ScoreRing score={score} />

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="mono text-sm font-medium text-[var(--text)]">{tes.name}</span>
            <span className="badge badge-gray text-[10px]">{tes.nerRules.length} rule{tes.nerRules.length !== 1 ? 's' : ''}</span>
          </div>
          {matches.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {matches.slice(0, 3).map((m, i) => (
                <span key={i} className="mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--surface2)] border border-[var(--border)] text-[var(--text-muted)] max-w-[180px] truncate">
                  {m}
                </span>
              ))}
              {matches.length > 3 && (
                <span className="text-[11px] text-[var(--text-faint)]">+{matches.length - 3} more</span>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-[var(--text-faint)] italic">No matches extracted</span>
          )}
        </div>

        {open ? <ChevronUp size={14} className="text-[var(--text-faint)] shrink-0"/> : <ChevronDown size={14} className="text-[var(--text-faint)] shrink-0"/>}
      </div>

      {open && (
        <div className="border-t border-[var(--border)] p-4 bg-[var(--surface2)] animate-fade-in">
          <p className="text-[10px] font-medium text-[var(--text-faint)] uppercase tracking-wider mb-3">
            NER Rules
          </p>
          <div className="space-y-2">
            {tes.nerRules.map(rule => (
              <NerRuleCard key={rule.nerRuleId} rule={rule} />
            ))}
          </div>

          {/* Key matches */}
          {tes.extractionResult?.key_matches?.length > 0 && (
            <div className="mt-3">
              <p className="text-[10px] font-medium text-[var(--text-faint)] uppercase tracking-wider mb-1.5">
                Key matches
              </p>
              <div className="flex flex-wrap gap-1">
                {tes.extractionResult.key_matches.map((m, i) => (
                  <span key={i} className="mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]">{m}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function TemplatePage() {
  const { template, sessionId } = useStore()

  const handleDownload = () => {
    if (!template) return
    const blob = new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = `template_${template.nerTemplateId}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!template) {
    return (
      <Layout currentStep="template">
        <div className="flex items-center justify-center h-full text-[var(--text-muted)]">
          Loading template…
        </div>
      </Layout>
    )
  }

  const avg = template._meta.avg_validation_score
  const settings = template.nerTemplateEntitySettings

  return (
    <Layout currentStep="template">
      <div className="max-w-2xl mx-auto px-8 py-10 animate-fade-in">

        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-[var(--text)] mb-1">
              {template.name}
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              ID <span className="mono">{template.nerTemplateId}</span>
              <span className="mx-2 text-[var(--border)]">·</span>
              {settings.length} entities
              <span className="mx-2 text-[var(--border)]">·</span>
              avg score{' '}
              <span className={clsx(
                'font-medium',
                avg >= 0.9 ? 'text-[var(--success)]'
                : avg >= 0.6 ? 'text-[var(--warn)]'
                : 'text-[var(--danger)]',
              )}>
                {Math.round(avg * 100)}%
              </span>
            </p>
          </div>
          <button className="btn btn-primary shrink-0" onClick={handleDownload}>
            <Download size={14} /> Download JSON
          </button>
        </div>

        {/* New entities notice */}
        {template._meta.new_entities.length > 0 && (
          <div className="card p-4 mb-5 border-[var(--accent-border)] bg-[var(--accent-dim)]">
            <p className="text-xs font-medium text-[var(--accent)] mb-1">
              New entities added to knowledge graph
            </p>
            <div className="flex flex-wrap gap-1.5">
              {template._meta.new_entities.map(e => (
                <span key={e} className="badge badge-teal mono">{e}</span>
              ))}
            </div>
          </div>
        )}

        {/* Entity cards */}
        <div className="space-y-3">
          {settings.map(tes => (
            <EntityCard key={tes.nerTemplateEntitySettingId} tes={tes} />
          ))}
        </div>

        {/* Raw JSON preview */}
        <details className="mt-6 card overflow-hidden">
          <summary className="px-4 py-3 text-xs text-[var(--text-muted)] cursor-pointer hover:text-[var(--text)] select-none">
            View raw template.json
          </summary>
          <div className="border-t border-[var(--border)] p-4 overflow-x-auto">
            <pre className="mono text-[11px] text-[var(--text-muted)] whitespace-pre-wrap">
              {JSON.stringify(template, null, 2)}
            </pre>
          </div>
        </details>
      </div>
    </Layout>
  )
}

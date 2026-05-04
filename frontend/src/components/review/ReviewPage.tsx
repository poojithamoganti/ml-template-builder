import { useState } from 'react'
import { useStore } from '../../hooks/useStore'
import { usePolling } from '../../hooks/usePolling'
import { resumeSession } from '../../api/client'
import { AnnotationViewer } from '../annotation/AnnotationViewer'
import toast from 'react-hot-toast'
import type { HumanEdit } from '../../types'

// ── Shared light-theme tokens ─────────────────────────────────────────────────
const T = {
  bg:       '#f9fafb',
  surface:  '#ffffff',
  border:   '#e5e7eb',
  border2:  '#d1d5db',
  text:     '#111827',
  muted:    '#6b7280',
  faint:    '#9ca3af',
  success:  '#16a34a',
  successBg:'#f0fdf4',
  warn:     '#d97706',
  warnBg:   '#fffbeb',
  danger:   '#dc2626',
  dangerBg: '#fef2f2',
  accent:   '#2563eb',
  accentBg: '#eff6ff',
}

function scoreColor(s: number) {
  return s >= 0.9 ? T.success : s >= 0.6 ? T.warn : T.danger
}
function scoreBg(s: number) {
  return s >= 0.9 ? T.successBg : s >= 0.6 ? T.warnBg : T.dangerBg
}

// ── Section header ────────────────────────────────────────────────────────────
function SectionHeader({ label, sub }: { label: string; sub?: string }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>{label}</div>
      {sub && <div style={{ fontSize: 12, color: T.muted, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

// ── Per-entity edit card ──────────────────────────────────────────────────────
function EntityCard({
  entity,
  score,
  isNew,
  regexOverride,
  notes,
  onRegex,
  onNotes,
  focused,
  onFocus,
}: {
  entity: string
  score: number
  isNew: boolean
  regexOverride: string
  notes: string
  onRegex: (v: string) => void
  onNotes: (v: string) => void
  focused: boolean
  onFocus: () => void
}) {
  const [open, setOpen] = useState(score < 0.9)
  const pct = Math.round(score * 100)
  const col = scoreColor(score)

  return (
    <div
      onClick={onFocus}
      style={{
        border: `1.5px solid ${focused ? T.accent : T.border}`,
        borderRadius: 10, overflow: 'hidden', marginBottom: 8,
        background: T.surface, cursor: 'pointer',
        transition: 'border-color 0.15s',
      }}
    >
      {/* Header row */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 12px',
          background: focused ? T.accentBg : T.surface,
        }}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
      >
        {/* Score badge */}
        <div style={{
          minWidth: 38, height: 38, borderRadius: 8,
          background: scoreBg(score),
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
        }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: col }}>{pct}%</span>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600, color: T.text }}>
              {entity}
            </span>
            {isNew && (
              <span style={{
                padding: '1px 6px', borderRadius: 20, fontSize: 10, fontWeight: 600,
                background: '#eff6ff', color: T.accent, border: `1px solid ${T.accent}40`,
              }}>
                new
              </span>
            )}
          </div>
          {/* Progress bar */}
          <div style={{ height: 3, borderRadius: 2, background: T.border }}>
            <div style={{
              width: `${pct}%`, height: '100%', borderRadius: 2,
              background: col, transition: 'width 0.6s ease',
            }} />
          </div>
        </div>

        <svg
          width="14" height="14" viewBox="0 0 24 24" fill="none"
          stroke={T.faint} strokeWidth="2"
          style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', flexShrink: 0 }}
        >
          <path d="m6 9 6 6 6-6"/>
        </svg>
      </div>

      {/* Edit panel */}
      {open && (
        <div
          style={{ borderTop: `1px solid ${T.border}`, padding: 12, background: T.bg }}
          onClick={e => e.stopPropagation()}
        >
          <div style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 11, color: T.muted, display: 'block', marginBottom: 4 }}>
              Regex override
              <span style={{ color: T.faint, marginLeft: 4 }}>(replaces generated pattern)</span>
            </label>
            <input
              value={regexOverride}
              onChange={e => onRegex(e.target.value)}
              placeholder={`e.g. \\d{2}/\\d{2}/\\d{4}`}
              style={{
                width: '100%', padding: '7px 10px', borderRadius: 7,
                border: `1px solid ${T.border2}`, fontFamily: 'monospace',
                fontSize: 12, color: T.text, background: T.surface,
                outline: 'none', boxSizing: 'border-box',
              }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: T.muted, display: 'block', marginBottom: 4 }}>
              Notes for re-run
            </label>
            <input
              value={notes}
              onChange={e => onNotes(e.target.value)}
              placeholder="e.g. dates are DD/MM/YYYY in this document"
              style={{
                width: '100%', padding: '7px 10px', borderRadius: 7,
                border: `1px solid ${T.border2}`, fontSize: 12,
                color: T.text, background: T.surface, outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main ReviewPage ───────────────────────────────────────────────────────────
export function ReviewPage({ onApproved }: { onApproved: () => void }) {
  const { sessionId, validationScores, selectedEntities, newEntities } = useStore()
  usePolling(sessionId)

  const [edits, setEdits] = useState<Record<string, { regex: string; notes: string }>>(() =>
    Object.fromEntries(selectedEntities.map(e => [e, { regex: '', notes: '' }]))
  )
  const [focusedEntities, setFocusedEntities] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [activeTab, setActiveTab]   = useState<'patterns' | 'annotation'>('annotation')

  const handleFocusEntity = (entity: string) => {
    setFocusedEntities(prev =>
      prev.includes(entity) ? prev.filter(e => e !== entity) : [...prev, entity]
    )
  }

  const handleSubmit = async (approveAll = false) => {
    if (!sessionId) return
    setSubmitting(true)
    try {
      const humanEdits: Record<string, HumanEdit> = {}
      if (!approveAll) {
        for (const [entity, edit] of Object.entries(edits)) {
          if (edit.regex || edit.notes) {
            humanEdits[entity] = {
              regexOverride: edit.regex || undefined,
              notes:         edit.notes || undefined,
            }
          }
        }
      }
      await resumeSession(sessionId, { human_edits: humanEdits })
      toast.success('Review submitted — pipeline resuming')
      onApproved()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setSubmitting(false)
    }
  }

  const passing = selectedEntities.filter(e => (validationScores[e] ?? 0) >= 0.9).length
  const partial  = selectedEntities.filter(e => { const s = validationScores[e] ?? 0; return s >= 0.6 && s < 0.9 }).length
  const failing  = selectedEntities.filter(e => (validationScores[e] ?? 0) < 0.6).length

  return (
    <div style={{ background: T.bg, minHeight: '100%', fontFamily: 'system-ui, sans-serif' }}>

      {/* ── Page header ─────────────────────────────────────────────────── */}
      <div style={{
        borderBottom: `1px solid ${T.border}`, background: T.surface,
        padding: '16px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <div>
          <h1 style={{ fontSize: 18, fontWeight: 700, color: T.text, margin: 0 }}>
            Review & validate
          </h1>
          <p style={{ fontSize: 12, color: T.muted, margin: '3px 0 0' }}>
            Visually validate annotations on the document, then edit patterns or approve.
          </p>
        </div>

        {/* Summary pills */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {[
            { label: 'Passing', count: passing, color: T.success, bg: T.successBg },
            { label: 'Partial',  count: partial,  color: T.warn,    bg: T.warnBg },
            { label: 'Failing',  count: failing,  color: T.danger,  bg: T.dangerBg },
          ].map(({ label, count, color, bg }) => (
            <div key={label} style={{
              padding: '4px 10px', borderRadius: 20, background: bg,
              fontSize: 12, fontWeight: 600, color,
            }}>
              {count} {label}
            </div>
          ))}
        </div>
      </div>

      {/* ── Tab bar ─────────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex', gap: 0, borderBottom: `1px solid ${T.border}`,
        background: T.surface, padding: '0 28px',
      }}>
        {([
          { id: 'annotation', label: 'PDF annotation' },
          { id: 'patterns',   label: 'Pattern editor' },
        ] as const).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: '10px 16px', fontSize: 13, fontWeight: 500,
              color: activeTab === tab.id ? T.accent : T.muted,
              background: 'none', border: 'none', cursor: 'pointer',
              borderBottom: `2px solid ${activeTab === tab.id ? T.accent : 'transparent'}`,
              transition: 'all 0.15s',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Body ────────────────────────────────────────────────────────── */}
      <div style={{ padding: '20px 28px', maxWidth: 1100, margin: '0 auto' }}>

        {activeTab === 'annotation' && sessionId && (
          <div>
            <SectionHeader
              label="Document annotation"
              sub="Click an entity chip to filter highlights. Click a match in the sidebar to jump to its location."
            />
            <AnnotationViewer
              sessionId={sessionId}
              focusedEntities={focusedEntities}
              onEntityClick={handleFocusEntity}
            />
          </div>
        )}

        {activeTab === 'patterns' && (
          <div style={{ maxWidth: 640 }}>
            <SectionHeader
              label="Pattern editor"
              sub="Optionally override regex or add notes for entities that failed. Click an entity to highlight it in the annotation view."
            />
            {selectedEntities.map(entity => (
              <EntityCard
                key={entity}
                entity={entity}
                score={validationScores[entity] ?? 0}
                isNew={newEntities.includes(entity)}
                regexOverride={edits[entity]?.regex ?? ''}
                notes={edits[entity]?.notes ?? ''}
                onRegex={v => setEdits(p => ({ ...p, [entity]: { ...p[entity], regex: v } }))}
                onNotes={v => setEdits(p => ({ ...p, [entity]: { ...p[entity], notes: v } }))}
                focused={focusedEntities.includes(entity)}
                onFocus={() => handleFocusEntity(entity)}
              />
            ))}
          </div>
        )}

        {/* ── Actions ───────────────────────────────────────────────────── */}
        <div style={{
          display: 'flex', gap: 10, marginTop: 20, paddingTop: 16,
          borderTop: `1px solid ${T.border}`,
        }}>
          <button
            onClick={() => handleSubmit(true)}
            disabled={submitting}
            style={{
              flex: 1, padding: '10px 16px', borderRadius: 8,
              border: `1px solid ${T.border2}`, background: T.surface,
              color: T.muted, fontSize: 13, fontWeight: 500, cursor: 'pointer',
            }}
          >
            Approve all as-is
          </button>
          <button
            onClick={() => handleSubmit(false)}
            disabled={submitting}
            style={{
              flex: 2, padding: '10px 16px', borderRadius: 8,
              border: 'none', background: T.accent,
              color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            }}
          >
            {submitting ? 'Submitting…' : 'Submit edits & re-run'}
          </button>
        </div>
        <p style={{ textAlign: 'center', fontSize: 11, color: T.faint, marginTop: 8 }}>
          Pipeline will re-apply patterns with your changes and re-validate
        </p>
      </div>
    </div>
  )
}

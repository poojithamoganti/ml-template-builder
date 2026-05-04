import { useEffect, useState } from 'react'
import { useStore } from '../../hooks/useStore'
import { usePolling } from '../../hooks/usePolling'
import { listSessionDocuments } from '../../api/client'
import { Layout } from '../layout/Layout'
import { Database, Sparkles, Tag, GitBranch } from 'lucide-react'

const T = {
  surface:'#fff', border:'#e5e7eb', text:'#111827',
  muted:'#6b7280', faint:'#9ca3af',
  accent:'#2563eb', accentBg:'#eff6ff',
  green:'#16a34a', greenBg:'#f0fdf4',
  amber:'#d97706', amberBg:'#fffbeb',
  danger:'#dc2626', dangerBg:'#fef2f2',
  purple:'#7c3aed', purpleBg:'#f3e8ff',
}

const STAGES = [
  'Ingesting document',
  'Querying knowledge graph',
  'Generating patterns',
  'Applying patterns to PDF',
  'Validating extractions',
  'Writing to graph',
  'Building template',
]

function scoreColor(s: number) {
  return s >= 0.9 ? T.green : s >= 0.6 ? T.amber : T.danger
}

// ── Gap analysis row ─────────────────────────────────────────────────────────
function GapRow({ entity, gap, score }: {
  entity: string
  gap: import('../../types').EntityGap
  score?: number
}) {
  const sourceMeta = {
    kb:        { label:'From KB',        color:T.purple, bg:T.purpleBg, icon:<Database size={11}/> },
    generated: { label:'New (LLM)',      color:T.accent, bg:T.accentBg, icon:<Sparkles size={11}/> },
    hybrid:    { label:'Hybrid',         color:T.amber,  bg:T.amberBg,  icon:<GitBranch size={11}/> },
  }[gap.source]

  return (
    <div style={{
      display:'flex', alignItems:'center', gap:10,
      padding:'10px 12px', borderRadius:8,
      border:`1px solid ${T.border}`, background:T.surface,
      marginBottom:6,
    }}>
      <div style={{
        padding:'3px 7px', borderRadius:5, flexShrink:0,
        background:sourceMeta.bg, color:sourceMeta.color,
        display:'flex', alignItems:'center', gap:3,
        fontSize:10, fontWeight:600,
      }}>
        {sourceMeta.icon}
        {sourceMeta.label}
      </div>

      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontFamily:'monospace', fontSize:12, color:T.text, fontWeight:600, marginBottom:3 }}>
          {entity}
        </div>
        <div style={{ display:'flex', gap:10, fontSize:10, color:T.muted, flexWrap:'wrap' }}>
          {gap.kb_pattern_count > 0 && (
            <span><strong style={{color:T.purple}}>{gap.kb_pattern_count}</strong> from KB</span>
          )}
          {gap.generated_pattern_count > 0 && (
            <span><strong style={{color:T.accent}}>{gap.generated_pattern_count}</strong> generated</span>
          )}
          {gap.annotation_pattern_count > 0 && (
            <span><strong style={{color:T.green}}>{gap.annotation_pattern_count}</strong> from your tags</span>
          )}
          {gap.kb_similar_to && (
            <span style={{ color:T.faint }}>
              based on <code style={{ color:T.muted }}>{gap.kb_similar_to}</code>
            </span>
          )}
          {gap.annotation_used && (
            <span style={{
              color:T.green, padding:'1px 5px', borderRadius:3,
              background:T.greenBg, fontSize:9, fontWeight:600,
            }}>
              <Tag size={8} style={{display:'inline',marginRight:2,verticalAlign:'middle'}}/>
              annotated
            </span>
          )}
        </div>
      </div>

      {score !== undefined && (
        <div style={{
          padding:'4px 9px', borderRadius:6, flexShrink:0,
          fontSize:11, fontWeight:600, color:scoreColor(score),
          background: score >= 0.9 ? T.greenBg : score >= 0.6 ? T.amberBg : T.dangerBg,
        }}>
          {Math.round(score*100)}%
        </div>
      )}
    </div>
  )
}

// ── Main ─────────────────────────────────────────────────────────────────────
export function ProcessingPage({ onReviewNeeded, onDone }: {
  onReviewNeeded: () => void; onDone: () => void
}) {
  const { sessionId, status, retryCount, validationScores, gapAnalysis, error } = useStore()
  const [sessionDocs, setSessionDocs] = useState<{ doc_id: string; page_count: number }[]>([])
  usePolling(sessionId)

  useEffect(() => {
    if (!sessionId) return
    listSessionDocuments(sessionId)
      .then(r => setSessionDocs(r.documents || []))
      .catch(() => setSessionDocs([]))
  }, [sessionId])

  useEffect(() => {
    if (status === 'awaiting_human' || status === 'awaiting_validation') onReviewNeeded()
    if (status === 'done')           onDone()
  }, [status, onReviewNeeded, onDone])

  const hasScores = Object.keys(validationScores).length > 0
  const hasGap    = Object.keys(gapAnalysis).length > 0
  const stageIdx  = hasScores ? (retryCount > 0 ? 4 : 5) : (hasGap ? 3 : 1)
  const avgScore  = hasScores
    ? Object.values(validationScores).reduce((a,b)=>a+b,0) / Object.values(validationScores).length
    : null

  // Source counts for the summary
  const sourceCounts = Object.values(gapAnalysis).reduce((acc, g) => {
    acc[g.source] = (acc[g.source] || 0) + 1
    return acc
  }, {} as Record<string, number>)

  return (
    <Layout currentStep="processing">
      <div style={{ maxWidth: 720, margin:'0 auto', padding:'24px 24px', fontFamily:'system-ui' }}>

        <div style={{ marginBottom:18 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:4 }}>
            {status === 'running' && (
              <div style={{ width:7, height:7, borderRadius:'50%', background:T.accent,
                animation:'pulse 2s ease-in-out infinite' }}/>
            )}
            <h1 style={{ fontSize:18, fontWeight:700, color:T.text }}>
              {status === 'running' ? 'Pipeline running'
              : status === 'awaiting_human' || status === 'awaiting_validation' ? 'Awaiting review'
              : status === 'done' ? 'Extraction complete' : 'Processing'}
            </h1>
          </div>
          <p style={{ fontSize:12, color:T.muted }}>
            Session <code style={{ color:T.faint, fontSize:11 }}>{sessionId?.slice(0,8)}</code>
            {retryCount > 0 && (
              <span style={{
                marginLeft:8, padding:'2px 7px', borderRadius:20, fontSize:10, fontWeight:600,
                background:T.amberBg, color:T.amber,
              }}>Retry {retryCount}</span>
            )}
          </p>
          {sessionDocs.length > 1 && (
            <p style={{ fontSize:11, color:T.muted, marginTop:6, lineHeight:1.45 }}>
              <strong style={{ color:T.text }}>{sessionDocs.length} PDFs</strong> in this batch — use the
              document tabs on Tagging and Validate to switch previews per file.
            </p>
          )}
        </div>
        <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}@keyframes spin{to{transform:rotate(360deg)}}`}</style>

        {/* Pipeline stages */}
        <div style={{
          background:T.surface, border:`1px solid ${T.border}`,
          borderRadius:10, padding:14, marginBottom:14,
        }}>
          <p style={{
            fontSize:10, color:T.faint, textTransform:'uppercase',
            letterSpacing:'0.06em', marginBottom:10,
          }}>Pipeline</p>
          {STAGES.map((label, i) => {
            const past = i < stageIdx
            const curr = i === stageIdx && status === 'running'
            return (
              <div key={label} style={{
                display:'flex', alignItems:'center', gap:10, padding:'5px 0',
              }}>
                <div style={{
                  width:18, height:18, borderRadius:'50%', flexShrink:0,
                  display:'flex', alignItems:'center', justifyContent:'center',
                  background: past ? T.accent : 'transparent',
                  border: curr ? `2px solid ${T.accent}` : past ? 'none' : `1px solid ${T.border}`,
                }}>
                  {past && (
                    <svg width="9" height="9" viewBox="0 0 12 12">
                      <path d="M2 6l3 3 5-5" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round"/>
                    </svg>
                  )}
                  {curr && <div style={{ width:5, height:5, borderRadius:'50%', background:T.accent,
                    animation:'pulse 1.5s ease-in-out infinite' }}/>}
                </div>
                <span style={{
                  fontSize:12, color: past ? T.muted : curr ? T.text : T.faint,
                  fontWeight: curr ? 600 : 400,
                }}>{label}</span>
                {curr && (
                  <svg style={{ marginLeft:'auto', animation:'spin 2s linear infinite' }}
                    width="12" height="12" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="10" stroke={T.border} strokeWidth="2.5"/>
                    <path d="M12 2a10 10 0 0 1 10 10" stroke={T.accent} strokeWidth="2.5" strokeLinecap="round"/>
                  </svg>
                )}
              </div>
            )
          })}
        </div>

        {/* Gap analysis */}
        {hasGap && (
          <div style={{
            background:T.surface, border:`1px solid ${T.border}`,
            borderRadius:10, padding:14, marginBottom:14,
          }}>
            <div style={{
              display:'flex', alignItems:'center', justifyContent:'space-between',
              marginBottom:12,
            }}>
              <p style={{ fontSize:10, color:T.faint, textTransform:'uppercase', letterSpacing:'0.06em' }}>
                Gap analysis · pattern sources
              </p>
              <div style={{ display:'flex', gap:6, fontSize:11 }}>
                {sourceCounts.kb > 0 && (
                  <span style={{
                    padding:'2px 7px', borderRadius:20, background:T.purpleBg, color:T.purple, fontWeight:600,
                  }}>{sourceCounts.kb} from KB</span>
                )}
                {sourceCounts.generated > 0 && (
                  <span style={{
                    padding:'2px 7px', borderRadius:20, background:T.accentBg, color:T.accent, fontWeight:600,
                  }}>{sourceCounts.generated} generated</span>
                )}
                {sourceCounts.hybrid > 0 && (
                  <span style={{
                    padding:'2px 7px', borderRadius:20, background:T.amberBg, color:T.amber, fontWeight:600,
                  }}>{sourceCounts.hybrid} hybrid</span>
                )}
              </div>
            </div>
            {Object.entries(gapAnalysis).map(([entity, gap]) => (
              <GapRow key={entity} entity={entity} gap={gap}
                score={validationScores[entity]} />
            ))}
          </div>
        )}

        {/* Validation scores summary */}
        {hasScores && avgScore !== null && (
          <div style={{
            background:T.surface, border:`1px solid ${T.border}`,
            borderRadius:10, padding:14,
          }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <p style={{ fontSize:10, color:T.faint, textTransform:'uppercase', letterSpacing:'0.06em' }}>
                Average validation score
              </p>
              <span style={{ fontSize:14, fontWeight:700, color: scoreColor(avgScore) }}>
                {Math.round(avgScore * 100)}%
              </span>
            </div>
          </div>
        )}

        {error && (
          <div style={{
            background:T.dangerBg, border:`1px solid ${T.danger}30`,
            borderRadius:10, padding:12, marginTop:14,
          }}>
            <p style={{ fontSize:11, fontWeight:600, color:T.danger, marginBottom:4 }}>
              Pipeline error
            </p>
            <p style={{ fontFamily:'monospace', fontSize:11, color:T.muted }}>{error}</p>
          </div>
        )}
      </div>
    </Layout>
  )
}

import { useState, useEffect, useRef, useCallback } from 'react'
import { Layout } from '../layout/Layout'
import { useStore } from '../../hooks/useStore'
import {
  getValidationDetail, setRuleAction, runFullTemplate,
  setEntityApproval, finalizeSession, previewRule, getPageImageUrl,
  getPageCount, listSessionDocuments,
  uploadCalibrationDoc, previewTemplateExtract, saveSessionTemplateJson,
  type PreviewRuleResponse,
} from '../../api/client'
import toast from 'react-hot-toast'
import type {
  ValidationDetailResponse, ValidationRule, RuleAction, AnnotationsResponse, Template,
} from '../../types'
import { ChevronDown, ChevronRight, Check, X, Edit2, Eye, Star, Tag } from 'lucide-react'

const T = {
  bg:'#f9fafb', surface:'#fff', border:'#e5e7eb', border2:'#d1d5db',
  text:'#111827', muted:'#6b7280', faint:'#9ca3af',
  accent:'#2563eb', accentBg:'#eff6ff',
  green:'#16a34a', greenBg:'#f0fdf4',
  amber:'#d97706', amberBg:'#fffbeb',
  danger:'#dc2626', dangerBg:'#fef2f2',
  purple:'#7c3aed', purpleBg:'#f3e8ff',
  cyan:'#0891b2', cyanBg:'#ecfeff',
}

const RULE_PALETTE = [
  '#2563eb','#16a34a','#d97706','#dc2626','#7c3aed',
  '#0891b2','#be185d','#65a30d','#0284c7','#9333ea',
]

const SOURCE_META: Record<string, {color:string;bg:string;label:string}> = {
  kb:              {color:T.purple, bg:T.purpleBg, label:'KB'},
  generated:       {color:T.accent, bg:T.accentBg, label:'GEN'},
  user_annotation: {color:T.green,  bg:T.greenBg,  label:'TAG'},
  user_override:   {color:T.amber,  bg:T.amberBg,  label:'OVR'},
  data_field:      {color:T.muted,  bg:T.bg,       label:'DATA'},
}

const RULE_TYPE_META: Record<string, {color:string;bg:string}> = {
  key_value:       {color:T.cyan,   bg:T.cyanBg},
  key_value_pair:  {color:T.cyan,   bg:T.cyanBg},
  value_only:      {color:T.green,  bg:T.greenBg},
  key_only:        {color:T.amber,  bg:T.amberBg},
  value:           {color:T.green,  bg:T.greenBg},
}

interface ActiveOverlay {
  id: string   // rule::entity::ruleId
  kind: 'rule'
  label: string
  color: string
  preview: PreviewRuleResponse | null
}

// ─── Score pill ───────────────────────────────────────────────────────────────
function ScorePill({score}: {score: number}) {
  const pct = Math.round(score * 100)
  const col = score >= 0.7 ? T.green : score >= 0.4 ? T.amber : T.danger
  const bg  = score >= 0.7 ? T.greenBg : score >= 0.4 ? T.amberBg : T.dangerBg
  return (
    <span style={{
      padding:'1px 6px', borderRadius:4, fontSize:9, fontWeight:700,
      color:col, background:bg,
    }}>{pct}%</span>
  )
}

// ─── Source badge ─────────────────────────────────────────────────────────────
function SrcBadge({source}: {source: string}) {
  const m = SOURCE_META[source] || SOURCE_META.kb
  return (
    <span style={{
      padding:'1px 4px', borderRadius:3, fontSize:8, fontWeight:700,
      color:m.color, background:m.bg, textTransform:'uppercase',
      letterSpacing:'0.04em',
    }}>{m.label}</span>
  )
}

// ─── Single rule card ─────────────────────────────────────────────────────────
function RuleCard({
  rule, entityName, sessionId, isBest,
  activeOverlays, onToggleOverlay, paletteOffset,
  onAction,
}: {
  rule: ValidationRule; entityName: string; sessionId: string; isBest: boolean
  activeOverlays: ActiveOverlay[]; onToggleOverlay: (o: ActiveOverlay) => void
  paletteOffset: number; onAction: (a: RuleAction, r?: string) => void
}) {
  const [expanded, setExpanded]       = useState(isBest)
  const [showOverride, setShowOverride] = useState(false)
  const [override, setOverride]       = useState(rule.overrideRegex || '')

  const overlayId = `rule::${entityName}::${rule.id}`
  const active    = activeOverlays.find(o => o.id === overlayId)
  const color     = active?.color || RULE_PALETTE[paletteOffset % RULE_PALETTE.length]
  const typeMeta  = RULE_TYPE_META[rule.ruleType] || RULE_TYPE_META.value_only

  const isApproved = rule.action === 'approve'
  const isRejected = rule.action === 'reject'
  const isOverride = rule.action === 'override'

  return (
    <div style={{
      border:`1px solid ${active ? color : isBest ? T.amber : T.border}`,
      borderLeft:`3px solid ${isBest ? T.amber : active ? color : T.border}`,
      borderRadius:7, marginBottom:5,
      background: isRejected ? '#fef2f2' : T.surface,
      opacity: isRejected ? 0.55 : 1,
    }}>
      {/* Rule header row */}
      <div style={{padding:'7px 9px', display:'flex', alignItems:'center', gap:5}}>
        {/* Rule eye toggle */}
        <button
          onClick={() => onToggleOverlay({
            id:overlayId, kind:'rule', label:rule.name||rule.id.slice(0,14), color, preview:null,
          })}
          title={active ? 'Hide rule preview' : 'Preview rule (key+value) on PDF'}
          style={{
            width:20, height:20, borderRadius:4, flexShrink:0,
            border:`1px solid ${active ? color : T.border}`,
            background: active ? color : T.surface,
            color: active ? 'white' : T.muted,
            cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center',
          }}
        ><Eye size={10}/></button>

        {isBest && <Star size={9} fill={T.amber} color={T.amber} style={{flexShrink:0}}/>}

        <span style={{
          padding:'1px 5px', borderRadius:3, fontSize:8, fontWeight:700,
          color:typeMeta.color, background:typeMeta.bg, textTransform:'uppercase', flexShrink:0,
        }}>{rule.ruleType.replace('_',' ')}</span>

        <SrcBadge source={rule.source}/>

        {rule.llmScreened && rule.llmVerdict && (
          <span
            title={rule.llmReason || ''}
            style={{
              padding:'1px 5px', borderRadius:3, fontSize:7, fontWeight:800,
              textTransform:'uppercase', letterSpacing:'0.04em', flexShrink:0,
              color:
                rule.llmVerdict === 'correct' ? T.green :
                rule.llmVerdict === 'incorrect' ? T.danger : T.amber,
              background:
                rule.llmVerdict === 'correct' ? T.greenBg :
                rule.llmVerdict === 'incorrect' ? T.dangerBg : T.amberBg,
            }}
          >LLM {rule.llmVerdict}</span>
        )}

        <span style={{
          fontFamily:'monospace', fontSize:10, fontWeight:600, color:T.text,
          flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
        }} title={rule.name}>{rule.name || rule.id.slice(0,20)}</span>

        <ScorePill score={rule.score}/>

        <span style={{fontSize:9, color: rule.hitCount > 0 ? T.green : T.faint, flexShrink:0}}>
          {rule.hitCount}v
        </span>
        {rule.ruleType !== 'value_only' && rule.ruleType !== 'value' && (
          <span style={{fontSize:9, color: rule.keyHitCount > 0 ? T.amber : T.faint, flexShrink:0}}>
            {rule.keyHitCount}k
          </span>
        )}

        <button
          onClick={() => setExpanded(e => !e)}
          style={{background:'none', border:'none', cursor:'pointer', padding:2, color:T.faint, flexShrink:0}}
        >
          {expanded ? <ChevronDown size={11}/> : <ChevronRight size={11}/>}
        </button>
      </div>

      {/* Expanded: value patterns + key patterns */}
      {expanded && (
        <div style={{borderTop:`1px solid ${T.border}`, padding:'7px 9px', background:T.bg}}>
          {/* Value patterns */}
          {rule.valuePatterns.length > 0 && (
            <div style={{marginBottom:6}}>
              <div style={{
                fontSize:8, fontWeight:700, color:T.green, textTransform:'uppercase',
                letterSpacing:'0.05em', marginBottom:3, display:'flex', alignItems:'center', gap:3,
              }}>
                <span style={{width:6,height:6,borderRadius:'50%',background:T.green,display:'inline-block'}}/>
                Value patterns ({rule.valuePatterns.length})
              </div>
              {rule.valuePatterns.slice(0, 5).map((p, i) => {
                const txt = p.regex || p.string || '(empty)'
                return (
                  <div key={i} style={{
                    fontFamily:'monospace', fontSize:9, color:T.text,
                    padding:'2px 6px', marginBottom:2, borderRadius:4,
                    background:T.surface, border:`1px solid ${T.border}`,
                    display:'flex', alignItems:'center', gap:4,
                  }}>
                    <SrcBadge source={p.source}/>
                    <span style={{
                      flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                    }} title={txt}>{txt.length > 50 ? txt.slice(0,48)+'…' : txt}</span>
                  </div>
                )
              })}
              {rule.valuePatterns.length > 5 && (
                <span style={{fontSize:9, color:T.faint}}>+{rule.valuePatterns.length-5} more</span>
              )}
            </div>
          )}

          {/* Key patterns */}
          {rule.keyPatterns.length > 0 && (
            <div style={{marginBottom:6}}>
              <div style={{
                fontSize:8, fontWeight:700, color:T.amber, textTransform:'uppercase',
                letterSpacing:'0.05em', marginBottom:3, display:'flex', alignItems:'center', gap:3,
              }}>
                <span style={{width:6,height:6,borderRadius:'50%',background:T.amber,display:'inline-block'}}/>
                Key patterns ({rule.keyPatterns.length})
              </div>
              {rule.keyPatterns.slice(0, 3).map((p, i) => {
                const txt = p.regex || p.string || '(empty)'
                return (
                  <div key={i} style={{
                    fontFamily:'monospace', fontSize:9, color:T.text,
                    padding:'2px 6px', marginBottom:2, borderRadius:4,
                    background:T.surface, border:`1px solid ${T.border}`,
                    display:'flex', alignItems:'center', gap:4,
                  }}>
                    <SrcBadge source={p.source}/>
                    <span style={{
                      flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                    }} title={txt}>{txt.length > 50 ? txt.slice(0,48)+'…' : txt}</span>
                  </div>
                )
              })}
            </div>
          )}

          {/* No patterns message */}
          {rule.valuePatterns.length === 0 && rule.keyPatterns.length === 0 && (
            <div style={{fontSize:9, color:T.faint, fontStyle:'italic', marginBottom:6}}>
              No linked patterns — rule uses data-field lookup
            </div>
          )}

          {/* Action buttons */}
          <div style={{display:'flex', gap:3}}>
            <button onClick={() => onAction('approve')} style={{
              flex:1, padding:'4px', borderRadius:4, fontSize:9, fontWeight:600, cursor:'pointer',
              border: isApproved ? `1.5px solid ${T.green}` : `1px solid ${T.border}`,
              background: isApproved ? T.greenBg : T.surface,
              color: isApproved ? T.green : T.muted,
            }}>Approve</button>
            <button onClick={() => onAction('reject')} style={{
              flex:1, padding:'4px', borderRadius:4, fontSize:9, fontWeight:600, cursor:'pointer',
              border: isRejected ? `1.5px solid ${T.danger}` : `1px solid ${T.border}`,
              background: isRejected ? T.dangerBg : T.surface,
              color: isRejected ? T.danger : T.muted,
            }}>Reject</button>
            <button onClick={() => setShowOverride(s => !s)} style={{
              flex:1, padding:'4px', borderRadius:4, fontSize:9, fontWeight:600, cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center', gap:2,
              border: isOverride ? `1.5px solid ${T.amber}` : `1px solid ${T.border}`,
              background: isOverride ? T.amberBg : T.surface,
              color: isOverride ? T.amber : T.muted,
            }}><Edit2 size={8}/>Override</button>
          </div>

          {showOverride && (
            <div style={{display:'flex', gap:3, marginTop:4}}>
              <input
                value={override} onChange={e => setOverride(e.target.value)}
                placeholder="new regex"
                style={{
                  flex:1, padding:'4px 6px', borderRadius:4,
                  border:`1px solid ${T.border2}`, fontFamily:'monospace',
                  fontSize:9, outline:'none',
                }}
              />
              <button
                onClick={() => override.trim() && onAction('override', override)}
                disabled={!override.trim()}
                style={{
                  padding:'0 8px', borderRadius:4, border:'none',
                  background: override.trim() ? T.amber : '#cbd5e1',
                  color:'white', fontSize:9, fontWeight:600,
                  cursor: override.trim() ? 'pointer' : 'not-allowed',
                }}
              >Save</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Rules section ────────────────────────────────────────────────────────────
function RulesSection({
  rules, entityName, sessionId,
  activeOverlays, onToggleOverlay, paletteOffset, onRuleAction,
}: {
  rules: ValidationRule[]; entityName: string; sessionId: string
  activeOverlays: ActiveOverlay[]; onToggleOverlay: (o: ActiveOverlay) => void
  paletteOffset: number; onRuleAction: (ruleId: string, a: RuleAction, r?: string) => void
}) {
  const [showAll, setShowAll] = useState(false)
  const [showModelApproved, setShowModelApproved] = useState(false)

  const sorted = [...rules].sort((a, b) => {
    if (a.isBest && !b.isBest) return -1
    if (!a.isBest && b.isBest) return 1
    return b.score - a.score
  })

  const modelApprovedCount = rules.filter(r => r.needsHumanReview === false).length
  const filtered = showModelApproved
    ? sorted
    : sorted.filter(r => r.needsHumanReview !== false)

  const top3    = filtered.slice(0, 3)
  const rest    = filtered.slice(3)
  const visible = showAll ? filtered : top3

  return (
    <div>
      <div style={{
        fontSize:9, fontWeight:700, color:T.muted, textTransform:'uppercase',
        letterSpacing:'0.06em', marginBottom:4, display:'flex', alignItems:'center', gap:4,
        flexWrap:'wrap',
      }}>
        <span>Rules</span>
        <span style={{color:T.faint}}>({filtered.length}{filtered.length !== rules.length ? ` / ${rules.length}` : ''})</span>
        <span style={{color:T.faint, fontWeight:400}}>· ★ = best · 👁 = PDF · LLM = pre-screen</span>
      </div>
      {modelApprovedCount > 0 && (
        <label style={{
          display:'flex', alignItems:'center', gap:6, fontSize:10, color:T.muted,
          marginBottom:6, cursor:'pointer', userSelect:'none',
        }}>
          <input
            type="checkbox"
            checked={showModelApproved}
            onChange={e => setShowModelApproved(e.target.checked)}
          />
          Show model-approved rules ({modelApprovedCount})
        </label>
      )}
      {filtered.length === 0 && (
        <div style={{ fontSize:10, color:T.muted, padding:'6px 0' }}>
          No rules need review — all screened rules were marked correct by the model.
          {modelApprovedCount > 0 && ' Enable “Show model-approved rules” above.'}
        </div>
      )}
      {visible.map((rule, i) => (
        <RuleCard
          key={rule.id} rule={rule}
          entityName={entityName} sessionId={sessionId}
          isBest={rule.isBest}
          activeOverlays={activeOverlays}
          onToggleOverlay={onToggleOverlay}
          paletteOffset={paletteOffset + i}
          onAction={(a, r) => onRuleAction(rule.id, a, r)}
        />
      ))}
      {rest.length > 0 && (
        <button type="button" onClick={() => setShowAll(s => !s)} style={{
          background:'none', border:'none', fontSize:9, color:T.accent,
          cursor:'pointer', padding:'2px 0', marginTop:2,
        }}>
          {showAll ? '▲ Show top 3 only' : `▼ Show all ${filtered.length} rules`}
        </button>
      )}
    </div>
  )
}

// ─── Entity row ───────────────────────────────────────────────────────────────
function EntityRow({
  entity, data, expanded, onExpand,
  activeOverlays, onToggleOverlay, onRuleAction, onEntityApprove, paletteOffset, sessionId,
}: {
  entity: string; data: import('../../types').ValidationEntity
  expanded: boolean; onExpand: () => void
  activeOverlays: ActiveOverlay[]
  onToggleOverlay: (o: ActiveOverlay) => void
  onRuleAction: (ruleId: string, a: RuleAction, r?: string) => void
  onEntityApprove: (d: 'approved'|'rejected'|'pending') => void
  paletteOffset: number
  sessionId: string
}) {
  const srcMeta = SOURCE_META[data.source] || SOURCE_META.kb
  const isApproved = data.approval === 'approved'
  const isRejected = data.approval === 'rejected'

  const matchedRules = data.rules.filter(r => (r.hitCount ?? 0) > 0).length
  const totalRules   = data.rules.length

  return (
    <div style={{
      border:`1px solid ${T.border}`, borderRadius:9, marginBottom:6,
      background:T.surface, opacity: isRejected ? 0.55 : 1,
    }}>
      {/* Entity header */}
      <div onClick={onExpand} style={{
        padding:'10px 12px', cursor:'pointer',
        display:'flex', alignItems:'center', gap:8,
      }}>
        {expanded ? <ChevronDown size={13} color={T.muted}/> : <ChevronRight size={13} color={T.muted}/>}
        <span style={{
          fontFamily:'monospace', fontSize:12, fontWeight:700, color:T.text,
          flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
        }}>{entity}</span>
        <span style={{
          padding:'1px 5px', borderRadius:3, fontSize:9, fontWeight:600,
          color:srcMeta.color, background:srcMeta.bg,
        }}>{srcMeta.label}</span>
        <span style={{fontSize:10, color:T.muted}}>
          {matchedRules}/{totalRules} rules matched
        </span>
        <div style={{display:'flex', gap:3}} onClick={e => e.stopPropagation()}>
          <button title="Approve entity"
            onClick={() => onEntityApprove(isApproved ? 'pending' : 'approved')}
            style={{
              width:24, height:24, borderRadius:5,
              border: isApproved ? `1.5px solid ${T.green}` : `1px solid ${T.border}`,
              background: isApproved ? T.greenBg : T.surface,
              color: isApproved ? T.green : T.muted,
              cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center',
            }}><Check size={11}/></button>
          <button title="Reject entity"
            onClick={() => onEntityApprove(isRejected ? 'pending' : 'rejected')}
            style={{
              width:24, height:24, borderRadius:5,
              border: isRejected ? `1.5px solid ${T.danger}` : `1px solid ${T.border}`,
              background: isRejected ? T.dangerBg : T.surface,
              color: isRejected ? T.danger : T.muted,
              cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center',
            }}><X size={11}/></button>
        </div>
      </div>

      {/* Expanded body */}
      {expanded && (
        <div style={{borderTop:`1px solid ${T.border}`, padding:'10px 12px', background:T.bg}}>
          <RulesSection
            rules={data.rules}
            entityName={entity}
            sessionId={sessionId}
            activeOverlays={activeOverlays}
            onToggleOverlay={onToggleOverlay}
            paletteOffset={paletteOffset}
            onRuleAction={onRuleAction}
          />
        </div>
      )}
    </div>
  )
}

// ─── PDF viewer ───────────────────────────────────────────────────────────────
function PdfViewer({sessionId, activeOverlays, pageCount, docId}: {
  sessionId: string; activeOverlays: ActiveOverlay[]; pageCount: number; docId: string
}) {
  const [currentPage, setCurrentPage] = useState(0)
  const [imgSize, setImgSize]   = useState<{w:number;h:number}|null>(null)
  const [naturalSize, setNatural] = useState<{w:number;h:number}|null>(null)
  const imgRef = useRef<HTMLImageElement>(null)

  useEffect(() => { setCurrentPage(0) }, [docId])

  const onImgLoad = () => {
    const i = imgRef.current; if (!i) return
    setNatural({w:i.naturalWidth, h:i.naturalHeight})
    setImgSize({w:i.clientWidth,  h:i.clientHeight})
  }

  const allOverlays = activeOverlays.flatMap(ao => {
    const valAnns = (ao.preview?.value_annotations || {})[String(currentPage)] || []
    const keyAnns = (ao.preview?.key_annotations  || {})[String(currentPage)] || []
    return [
      ...valAnns.map(a => ({...a, color:ao.color})),
      ...keyAnns.map(a => ({...a, color:ao.color})),
    ]
  })

  return (
    <div style={{
      border:`1px solid ${T.border}`, borderRadius:10, background:T.surface,
      overflow:'hidden', height:'72vh', display:'flex', flexDirection:'column',
    }}>
      <div style={{
        padding:'8px 12px', borderBottom:`1px solid ${T.border}`,
        background:T.bg, display:'flex', alignItems:'center', gap:8, flexWrap:'wrap',
      }}>
        <button onClick={() => setCurrentPage(p => Math.max(0,p-1))} disabled={currentPage===0}
          style={{width:24,height:24,borderRadius:5,border:`1px solid ${T.border}`,
            background:T.surface,cursor:'pointer',opacity:currentPage===0?0.4:1}}>‹</button>
        <span style={{fontSize:11, color:T.muted}}>Page {currentPage+1} / {pageCount}</span>
        <button onClick={() => setCurrentPage(p => Math.min(pageCount-1,p+1))} disabled={currentPage>=pageCount-1}
          style={{width:24,height:24,borderRadius:5,border:`1px solid ${T.border}`,
            background:T.surface,cursor:'pointer',opacity:currentPage>=pageCount-1?0.4:1}}>›</button>

        <div style={{marginLeft:'auto', display:'flex', gap:5, flexWrap:'wrap'}}>
          {activeOverlays.map(ao => {
            const vCount = Object.values(ao.preview?.value_annotations||{}).flat().length
            const kCount = Object.values(ao.preview?.key_annotations ||{}).flat().length
            return (
              <span key={ao.id} style={{
                display:'inline-flex', alignItems:'center', gap:3,
                padding:'2px 6px', borderRadius:3, fontSize:9, fontFamily:'monospace',
                border:`1px solid ${ao.color}`, background:`${ao.color}15`, color:ao.color,
                fontWeight:600,
              }}>
                <span style={{
                  padding:'0 3px', borderRadius:2, fontSize:7,
                  background:ao.color, color:'white', fontWeight:700,
                }}>RULE</span>
                {ao.label.slice(0,12)}{ao.label.length>12?'…':''}
                {vCount>0&&<span style={{color:T.green}}>{vCount}v</span>}
                {kCount>0&&<span style={{color:T.amber}}>{kCount}k</span>}
              </span>
            )
          })}
        </div>
      </div>

      <div style={{flex:1, overflow:'auto', padding:14, background:'#e5e7eb'}}>
        <div style={{position:'relative', display:'inline-block', maxWidth:'100%'}}>
          <img ref={imgRef}
            src={getPageImageUrl(sessionId, currentPage, docId)}
            onLoad={onImgLoad}
            style={{display:'block', maxWidth:'100%', height:'auto'}}
            alt={`Page ${currentPage+1}`}
          />
          {imgSize && naturalSize && (
            <svg viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`} preserveAspectRatio="none"
              style={{position:'absolute',top:0,left:0,width:'100%',height:'100%'}}>
              {allOverlays.map((o, i) => {
                const isKey = o.side === 'key'
                return (
                  <g key={i}>
                    <polygon
                      points={o.rect.points}
                      fill={`${o.color}${isKey?'18':'30'}`}
                      stroke={o.color}
                      strokeWidth={isKey ? 1.2 : 1.8}
                      strokeDasharray={isKey ? '4 2' : undefined}
                    />
                    <rect x={o.rect.x} y={Math.max(0,o.rect.y-12)}
                      width={isKey?22:24} height={11} fill={o.color} rx={2} opacity={0.9}/>
                    <text x={o.rect.x+3} y={Math.max(0,o.rect.y-12)+8}
                      fontSize={7} fill="white" fontFamily="monospace" fontWeight={700}>
                      {isKey?'KEY':'VAL'}
                    </text>
                  </g>
                )
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Calibration: template JSON applied to extra PDF + OCR (bbox QA) ───────────
function CalibrationTemplatePreview({
  sessionId, docId, pageCount, annotations,
}: {
  sessionId: string
  docId: string | null
  pageCount: number
  annotations: AnnotationsResponse | null
}) {
  const [currentPage, setCurrentPage] = useState(0)
  const [imgSize, setImgSize]   = useState<{w:number;h:number}|null>(null)
  const [naturalSize, setNatural] = useState<{w:number;h:number}|null>(null)
  const imgRef = useRef<HTMLImageElement>(null)

  useEffect(() => { setCurrentPage(0) }, [docId, annotations])

  const onImgLoad = () => {
    const i = imgRef.current
    if (!i) return
    setNatural({ w: i.naturalWidth, h: i.naturalHeight })
    setImgSize({ w: i.clientWidth, h: i.clientHeight })
  }

  if (!docId || pageCount < 1) {
    return (
      <div style={{
        border:`1px solid ${T.border}`, borderRadius:10, padding:24, color:T.muted, fontSize:12,
        background:T.surface, minHeight:180,
      }}>
        Upload a test PDF + OCR (same format as pipeline inputs), then run preview to overlay extractions.
      </div>
    )
  }

  const pageAnns = annotations?.pages[String(currentPage)] || []

  return (
    <div style={{
      border:`1px solid ${T.border}`, borderRadius:10, background:T.surface,
      overflow:'hidden', display:'flex', flexDirection:'column', height:'64vh',
    }}>
      <div style={{
        padding:'8px 12px', borderBottom:`1px solid ${T.border}`,
        background:T.bg, display:'flex', alignItems:'center', gap:8, flexWrap:'wrap',
      }}>
        <button type="button" onClick={() => setCurrentPage(p => Math.max(0, p - 1))} disabled={currentPage === 0}
          style={{ width:24, height:24, borderRadius:5, border:`1px solid ${T.border}`, background:T.surface,
            cursor:'pointer', opacity: currentPage === 0 ? 0.4 : 1 }}>‹</button>
        <span style={{ fontSize:11, color:T.muted }}>Page {currentPage + 1} / {pageCount}</span>
        <button type="button" onClick={() => setCurrentPage(p => Math.min(pageCount - 1, p + 1))}
          disabled={currentPage >= pageCount - 1}
          style={{ width:24, height:24, borderRadius:5, border:`1px solid ${T.border}`, background:T.surface,
            cursor:'pointer', opacity: currentPage >= pageCount - 1 ? 0.4 : 1 }}>›</button>
        <span style={{ fontSize:10, color:T.muted, marginLeft:'auto' }}>
          {pageAnns.length} match{pageAnns.length !== 1 ? 'es' : ''} on page
        </span>
      </div>
      <div style={{ flex:1, overflow:'auto', padding:14, background:'#e5e7eb' }}>
        <div style={{ position:'relative', display:'inline-block', maxWidth:'100%' }}>
          <img
            ref={imgRef}
            src={getPageImageUrl(sessionId, currentPage, docId)}
            onLoad={onImgLoad}
            style={{ display:'block', maxWidth:'100%', height:'auto' }}
            alt={`Calibration page ${currentPage + 1}`}
          />
          {imgSize && naturalSize && annotations && (
            <svg
              viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
              preserveAspectRatio="none"
              style={{ position:'absolute', top:0, left:0, width:'100%', height:'100%' }}
            >
              {pageAnns.map((a, i) => {
                const isKey = a.side === 'key'
                const c = a.color.stroke
                return (
                  <g key={i}>
                    <polygon
                      points={a.rect.points}
                      fill={`${c}${isKey ? '18' : '28'}`}
                      stroke={c}
                      strokeWidth={isKey ? 1.1 : 1.6}
                      strokeDasharray={isKey ? '4 2' : undefined}
                    />
                    <rect
                      x={a.rect.x}
                      y={Math.max(0, a.rect.y - 12)}
                      width={Math.min(a.rect.w, 120)}
                      height={11}
                      fill={c}
                      rx={2}
                      opacity={0.92}
                    />
                    <text
                      x={a.rect.x + 3}
                      y={Math.max(0, a.rect.y - 12) + 8}
                      fontSize={6}
                      fill="white"
                      fontFamily="monospace"
                      fontWeight={700}
                    >
                      {(a.entity.length > 14 ? `${a.entity.slice(0, 13)}…` : a.entity)} · {a.side}
                    </text>
                  </g>
                )
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────
export function ValidatePage({onApproved}: {onApproved: () => void}) {
  const { sessionId, setTemplate } = useStore()
  const [activeTab, setActiveTab]   = useState<'rules'|'template'>('rules')
  const [detail, setDetail]         = useState<ValidationDetailResponse|null>(null)
  const [expandedEntity, setExpanded] = useState<string|null>(null)
  const [activeOverlays, setActiveOverlays] = useState<ActiveOverlay[]>([])
  const [pageCount, setPageCount]   = useState(0)
  const [previewDocId, setPreviewDocId] = useState('doc_0')
  const [docList, setDocList]       = useState<{ doc_id: string; page_count: number }[]>([])
  const [running, setRunning]       = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [templateJson, setTemplateJson] = useState<string|null>(null)
  const [editedJson,   setEditedJson]   = useState<string|null>(null)
  const [jsonError,    setJsonError]    = useState<string|null>(null)

  type CalRow = {
    id: string
    doc_id: string | null
    page_count: number
    annotations: AnnotationsResponse | null
    uploading: boolean
    previewing: boolean
  }
  const [calRows, setCalRows]       = useState<CalRow[]>([])
  const [calPdf, setCalPdf]         = useState<File | null>(null)
  const [calOcr, setCalOcr]         = useState<File | null>(null)
  const [activeCalDocId, setActiveCalDocId] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionId) return
    getValidationDetail(sessionId).then(d => {
      setDetail(d)
      const first = d.selected_entities[0]
      if (first) setExpanded(first)
    }).catch(err => toast.error(err instanceof Error ? err.message : 'Failed to load'))
    listSessionDocuments(sessionId).then(r => {
      setDocList(r.documents)
      if (r.documents[0]) setPreviewDocId(r.documents[0].doc_id)
    }).catch(() => setDocList([{ doc_id: 'doc_0', page_count: 1 }]))
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    getPageCount(sessionId, previewDocId).then(r => setPageCount(r.page_count))
  }, [sessionId, previewDocId])

  const refreshDetail = useCallback(async () => {
    if (!sessionId) return
    const d = await getValidationDetail(sessionId)
    setDetail(d)
  }, [sessionId])

  const handleToggleOverlay = useCallback(async (ao: ActiveOverlay) => {
    if (!sessionId) return
    const existing = activeOverlays.find(o => o.id === ao.id)
    if (existing) {
      setActiveOverlays(prev => prev.filter(o => o.id !== ao.id))
      return
    }
    const color = RULE_PALETTE[activeOverlays.length % RULE_PALETTE.length]
    const withColor = {...ao, color}
    setActiveOverlays(prev => [...prev, withColor])

    try {
      const parts = ao.id.split('::')
      const entity = parts[1]
      const itemId = parts[2]

      const rule = detail?.entities[entity]?.rules.find(r => r.id === itemId)
      const preview = await previewRule(sessionId, entity, itemId, rule?.overrideRegex, previewDocId)

      setActiveOverlays(prev => prev.map(o =>
        o.id === ao.id ? {...o, color, preview} : o
      ))
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Preview failed')
      setActiveOverlays(prev => prev.filter(o => o.id !== ao.id))
    }
  }, [sessionId, activeOverlays, detail, previewDocId])

  const handleRuleAction = async (entity: string, ruleId: string, action: RuleAction, regex?: string) => {
    if (!sessionId) return
    try {
      await setRuleAction(sessionId, entity, ruleId, action, regex)
      await refreshDetail()
      if (action === 'override' && regex) {
        const overlayId = `rule::${entity}::${ruleId}`
        if (activeOverlays.find(o => o.id === overlayId)) {
          const preview = await previewRule(sessionId, entity, ruleId, regex, previewDocId)
          setActiveOverlays(prev => prev.map(o => o.id === overlayId ? {...o, preview} : o))
        }
      }
      toast.success(`Rule ${action}${action==='override'?'den':'d'}`)
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed') }
  }

  const handleEntityApprove = async (entity: string, decision: 'approved'|'rejected'|'pending') => {
    if (!sessionId || !detail) return
    try {
      await setEntityApproval(sessionId, entity, decision)
      if (decision === 'approved') {
        const e = detail.entities[entity]
        await Promise.all(e.rules.map(r =>
          setRuleAction(sessionId, entity, r.id, (r.hitCount??0) === 0 ? 'reject' : 'approve')
        ))
      }
      await refreshDetail()
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed') }
  }

  const handleRunTemplate = async () => {
    if (!sessionId) return; setRunning(true)
    try {
      await runFullTemplate(sessionId); await refreshDetail()
      toast.success('Template extraction complete')
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed') }
    finally { setRunning(false) }
  }

  const parseEditedTemplate = (): Record<string, unknown> | null => {
    const raw = editedJson || templateJson
    if (!raw) return null
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      setJsonError('Invalid JSON')
      return null
    }
  }

  const handleDownloadJsonOnly = () => {
    const raw = editedJson || templateJson
    if (!raw) return
    try {
      JSON.parse(raw)
      const blob = new Blob([raw], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = `template_${sessionId?.slice(0, 8)}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Downloaded JSON')
    } catch { setJsonError('Invalid JSON') }
  }

  const handleApproveSaveDownload = async () => {
    if (!sessionId) return
    const obj = parseEditedTemplate()
    if (!obj) {
      toast.error('Fix JSON errors before approving')
      return
    }
    try {
      await saveSessionTemplateJson(sessionId, obj)
      const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = `template_${sessionId.slice(0, 8)}.json`
      a.click()
      URL.revokeObjectURL(url)
      setTemplate(obj as unknown as Template)
      toast.success('Template saved to session and downloaded')
      onApproved()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    }
  }

  const handleUploadCalibration = async () => {
    if (!sessionId || !calPdf || !calOcr) {
      toast.error('Choose a PDF and OCR JSON file')
      return
    }
    const rowId = crypto.randomUUID()
    setCalRows(r => [...r, {
      id: rowId, doc_id: null, page_count: 0, annotations: null, uploading: true, previewing: false,
    }])
    try {
      const res = await uploadCalibrationDoc(sessionId, calPdf, calOcr)
      setCalRows(r => r.map(x => x.id === rowId
        ? { ...x, doc_id: res.doc_id, page_count: res.page_count, uploading: false }
        : x))
      setActiveCalDocId(res.doc_id)
      setCalPdf(null)
      setCalOcr(null)
      toast.success('Test document uploaded — select it and run preview')
    } catch (err: unknown) {
      setCalRows(r => r.filter(x => x.id !== rowId))
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    }
  }

  const handleRunCalibrationPreview = async (row: CalRow) => {
    if (!sessionId || !row.doc_id) return
    const tmpl = parseEditedTemplate()
    if (!tmpl) return
    setCalRows(r => r.map(x => x.id === row.id ? { ...x, previewing: true } : x))
    try {
      const res = await previewTemplateExtract(sessionId, row.doc_id, tmpl)
      setCalRows(r => r.map(x => x.id === row.id ? {
        ...x,
        previewing: false,
        annotations: res.annotations,
        page_count: res.page_count || x.page_count,
      } : x))
      setActiveCalDocId(row.doc_id)
      toast.success('Preview updated')
    } catch (err: unknown) {
      setCalRows(r => r.map(x => x.id === row.id ? { ...x, previewing: false } : x))
      toast.error(err instanceof Error ? err.message : 'Preview failed')
    }
  }

  const handleDownload = async () => {
    if (!sessionId) return; setSubmitting(true)
    setTemplateJson(null); setEditedJson(null); setJsonError(null)
    try {
      await finalizeSession(sessionId); toast.success('Building template…')
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 1000))
        const r = await fetch(`/api/sessions/${sessionId}/status`).then(x => x.json())
        if (r.status === 'done') {
          const tmpl = await fetch(`/api/sessions/${sessionId}/template`).then(x => x.json())
          const pretty = JSON.stringify(tmpl, null, 2)
          setTemplateJson(pretty); setEditedJson(pretty)
          toast.success('Template ready — review and download below')
          return
        }
        if (r.status === 'failed') throw new Error('Pipeline failed')
      }
      throw new Error('Timeout')
    } catch (err: unknown) { toast.error(err instanceof Error ? err.message : 'Failed') }
    finally { setSubmitting(false) }
  }

  if (!sessionId) return <Layout currentStep="validate"><div style={{padding:32}}>Session expired</div></Layout>
  if (!detail)    return <Layout currentStep="validate"><div style={{padding:48,textAlign:'center',color:T.muted}}>Loading…</div></Layout>

  const entities      = Object.entries(detail.entities)
  const approvedCount = entities.filter(([,e]) => e.approval==='approved').length
  const totalCount    = entities.length
  const allApproved   = approvedCount===totalCount && totalCount>0
  const hasTemplateRun = entities.some(([,e]) => e.template_run?.status)
  let paletteOffset = 0

  return (
    <Layout currentStep="validate">
      <div style={{background:T.bg, minHeight:'100%', fontFamily:'system-ui'}}>
        <div style={{padding:'14px 24px', background:T.surface, borderBottom:`1px solid ${T.border}`}}>
          <h1 style={{fontSize:18, fontWeight:700, color:T.text}}>Validate &amp; finalize</h1>
          <p style={{fontSize:12, color:T.muted, marginTop:2}}>
            The LLM pre-screens the top matcher-ranked rules (extracted value/key strings vs entity type) before this screen.
            By default only rules that still need human review are listed; use “Show model-approved” to see the rest.
            Expand a rule for patterns; 👁 previews on the PDF.
          </p>
          {detail.llm_screening_status && (
            <p style={{fontSize:11, color:T.muted, marginTop:6}}>
              <span style={{ fontWeight:600, color:T.text }}>LLM pre-screen: </span>
              {detail.llm_screening_status === 'complete' && 'finished — verdicts shown on each rule.'}
              {detail.llm_screening_status === 'partial' && 'finished with some errors — uncertain rules may need extra review.'}
              {detail.llm_screening_status === 'skipped' && 'disabled in server config.'}
            </p>
          )}
        </div>

        <div style={{display:'flex', borderBottom:`1px solid ${T.border}`, background:T.surface, padding:'0 24px'}}>
          {([
            {id:'rules' as const, label:'Validate rules', sub:'optional'},
            {id:'template' as const, label:'Validate template', sub:'required to download'},
          ]).map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id)} style={{
              padding:'10px 16px', fontSize:13, fontWeight:500,
              background:'none', border:'none', cursor:'pointer',
              color:activeTab===tab.id?T.accent:T.muted,
              borderBottom:`2px solid ${activeTab===tab.id?T.accent:'transparent'}`,
              display:'flex', alignItems:'center', gap:6,
            }}>
              {tab.label}
              <span style={{
                fontSize:9,padding:'1px 5px',borderRadius:3,
                background:'#f3f4f6',color:T.faint,fontWeight:600,textTransform:'uppercase',
              }}>{tab.sub}</span>
            </button>
          ))}
        </div>

        <div style={{padding:'18px 24px'}}>
          {activeTab === 'rules' && (
            <div style={{display:'grid', gridTemplateColumns:'440px 1fr', gap:16}}>
              <div style={{overflow:'auto', maxHeight:'72vh', paddingRight:4}}>
                {detail.selected_entities.map(entity => {
                  const data = detail.entities[entity]
                  if (!data) return null
                  const offset = paletteOffset
                  paletteOffset += data.rules.length + 5
                  return (
                    <EntityRow
                      key={entity} entity={entity} data={data}
                      expanded={expandedEntity===entity}
                      onExpand={() => setExpanded(p => p===entity?null:entity)}
                      activeOverlays={activeOverlays}
                      onToggleOverlay={handleToggleOverlay}
                      onRuleAction={(ruleId,a,r) => handleRuleAction(entity,ruleId,a,r)}
                      onEntityApprove={d => handleEntityApprove(entity,d)}
                      paletteOffset={offset}
                      sessionId={sessionId}
                    />
                  )
                })}
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                {docList.length > 0 && (
                  <div style={{
                    display:'flex', alignItems:'center', gap:8, flexWrap:'wrap',
                    padding:'6px 10px', background:T.bg, borderRadius:8,
                    border:`1px solid ${T.border}`,
                  }}>
                    <span style={{ fontSize:10, fontWeight:600, color:T.muted, textTransform:'uppercase' }}>
                      PDF
                    </span>
                    {docList.map((d, i) => (
                      <button
                        key={d.doc_id}
                        type="button"
                        onClick={() => setPreviewDocId(d.doc_id)}
                        style={{
                          padding:'6px 12px', borderRadius:6, fontSize:11, cursor:'pointer',
                          border:`1px solid ${previewDocId === d.doc_id ? T.accent : T.border}`,
                          background: previewDocId === d.doc_id ? T.accentBg : T.surface,
                          color: previewDocId === d.doc_id ? T.accent : T.muted,
                          fontWeight: previewDocId === d.doc_id ? 600 : 400,
                          display:'inline-flex', alignItems:'center', gap:6,
                        }}
                      >
                        <Tag size={11} style={{ opacity: 0.7 }} />
                        Document {i + 1}
                        <span style={{ fontSize:9, color:T.faint, fontWeight:400 }}>({d.page_count} pg)</span>
                      </button>
                    ))}
                  </div>
                )}
                <PdfViewer sessionId={sessionId} activeOverlays={activeOverlays} pageCount={pageCount} docId={previewDocId}/>
              </div>
            </div>
          )}

          {activeTab === 'template' && (
            <div style={{ maxWidth: 1320, margin: '0 auto' }}>
              <div style={{
                background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10,
                padding: 14, marginBottom: 14,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
              }}>
                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 600, color: T.text }}>Run template extraction</h3>
                  <p style={{ fontSize: 11, color: T.muted, marginTop: 2 }}>
                    Uses approved rules on session PDFs. Then build the combined <code style={{ fontSize: 10 }}>template.json</code> (Neo4j schema).
                  </p>
                </div>
                <button type="button" onClick={handleRunTemplate} disabled={running} style={{
                  padding: '8px 14px', borderRadius: 7, border: 'none',
                  background: running ? '#cbd5e1' : T.accent, color: 'white',
                  fontSize: 12, fontWeight: 600, cursor: running ? 'not-allowed' : 'pointer',
                }}>
                  {running ? 'Running…' : hasTemplateRun ? 'Re-run extraction' : 'Run template extraction'}
                </button>
              </div>

              {hasTemplateRun && (
                <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden', marginBottom: 14 }}>
                  <div style={{
                    display: 'flex', justifyContent: 'space-between',
                    padding: '10px 14px', borderBottom: `1px solid ${T.border}`,
                    background: T.bg, fontSize: 11, fontWeight: 600,
                  }}>
                    <span style={{ color: T.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Session PDFs — extracted entities</span>
                    <span style={{ color: T.text }}>{approvedCount} / {totalCount} approved</span>
                  </div>
                  {entities.map(([entity, e]) => {
                    const tr = e.template_run || {}
                    const values = (tr.extracted_values as string[]) || []
                    return (
                      <div key={entity} style={{ padding: '10px 14px', borderBottom: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                            <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600, color: T.text }}>{entity}</span>
                            {tr.status === 'no_rules' && <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, background: T.dangerBg, color: T.danger, fontWeight: 600 }}>NO RULES</span>}
                            {tr.status === 'no_match' && <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, background: T.amberBg, color: T.amber, fontWeight: 600 }}>NO MATCH</span>}
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {values.length === 0
                              ? <span style={{ fontSize: 11, color: T.faint, fontStyle: 'italic' }}>No values extracted</span>
                              : values.slice(0, 8).map((v, i) => (
                                <span key={i} style={{ padding: '2px 7px', borderRadius: 4, background: T.bg, border: `1px solid ${T.border}`, fontFamily: 'monospace', fontSize: 10, color: T.text }}>
                                  {v.length > 30 ? `${v.slice(0, 28)}…` : v}
                                </span>
                              ))}
                            {values.length > 8 && <span style={{ fontSize: 10, color: T.faint }}>+{values.length - 8} more</span>}
                          </div>
                        </div>
                        <button type="button" onClick={() => handleEntityApprove(entity, e.approval === 'approved' ? 'pending' : 'approved')}
                          style={{
                            width: 30, height: 30, borderRadius: 6, cursor: 'pointer',
                            border: e.approval === 'approved' ? `1.5px solid ${T.green}` : `1px solid ${T.border}`,
                            background: e.approval === 'approved' ? T.greenBg : T.surface,
                            color: e.approval === 'approved' ? T.green : T.muted, fontSize: 14, fontWeight: 700,
                          }}>✓</button>
                        <button type="button" onClick={() => handleEntityApprove(entity, e.approval === 'rejected' ? 'pending' : 'rejected')}
                          style={{
                            width: 30, height: 30, borderRadius: 6, cursor: 'pointer',
                            border: e.approval === 'rejected' ? `1.5px solid ${T.danger}` : `1px solid ${T.border}`,
                            background: e.approval === 'rejected' ? T.dangerBg : T.surface,
                            color: e.approval === 'rejected' ? T.danger : T.muted, fontSize: 14, fontWeight: 700,
                          }}>✗</button>
                      </div>
                    )
                  })}
                  <div style={{ padding: 14, display: 'flex', justifyContent: 'flex-end', background: T.bg }}>
                    <button type="button" onClick={handleDownload} disabled={!allApproved || submitting} style={{
                      padding: '10px 18px', borderRadius: 8, border: 'none',
                      background: allApproved && !submitting ? T.accent : '#cbd5e1',
                      color: 'white', fontSize: 13, fontWeight: 600,
                      cursor: allApproved && !submitting ? 'pointer' : 'not-allowed',
                    }}>
                      {submitting ? 'Building template…' : allApproved ? 'Build template.json (finalize pipeline)' : `Approve all entities (${approvedCount}/${totalCount})`}
                    </button>
                  </div>
                </div>
              )}

              {templateJson && (() => {
                const activeCal = calRows.find(r => r.doc_id === activeCalDocId) || [...calRows].reverse().find(r => r.doc_id) || null
                return (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(320px, 1fr) minmax(320px, 1fr)',
                    gap: 16,
                    alignItems: 'start',
                  }}>
                    <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, overflow: 'hidden' }}>
                      <div style={{ padding: '10px 14px', borderBottom: `1px solid ${T.border}`, background: T.bg, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <div>
                          <span style={{ fontSize: 13, fontWeight: 600, color: T.text }}>Template JSON</span>
                          <span style={{ marginLeft: 8, fontSize: 10, color: T.muted }}>Combined approved rules — edit before QA / download</span>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button type="button" onClick={() => setEditedJson(templateJson)} style={{ padding: '5px 10px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, color: T.muted, fontSize: 11, cursor: 'pointer' }}>Reset</button>
                          <button type="button" onClick={handleDownloadJsonOnly} style={{ padding: '5px 10px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, color: T.muted, fontSize: 11, cursor: 'pointer' }}>Download only</button>
                          <button type="button" onClick={handleApproveSaveDownload} disabled={!!jsonError} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', background: jsonError ? '#cbd5e1' : T.green, color: 'white', fontSize: 11, fontWeight: 600, cursor: jsonError ? 'not-allowed' : 'pointer' }}>{'Approve, save & finish'}</button>
                        </div>
                      </div>
                      {jsonError && <div style={{ padding: '8px 14px', background: T.dangerBg, color: T.danger, fontSize: 11 }}>{jsonError}</div>}
                      <textarea
                        value={editedJson || ''}
                        onChange={e => {
                          setEditedJson(e.target.value)
                          setJsonError(null)
                          try { JSON.parse(e.target.value) } catch { setJsonError('Invalid JSON') }
                        }}
                        spellCheck={false}
                        style={{
                          width: '100%', minHeight: 360, height: 440, padding: '12px 14px', fontFamily: 'monospace', fontSize: 11, lineHeight: 1.5,
                          border: 'none', outline: 'none', resize: 'vertical', background: '#1e1e1e', color: '#d4d4d4', boxSizing: 'border-box',
                        }}
                      />
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10, padding: 12 }}>
                        <p style={{ fontSize: 12, fontWeight: 600, color: T.text, marginBottom: 6 }}>Test on extra PDF + OCR</p>
                        <p style={{ fontSize: 10, color: T.muted, marginBottom: 10, lineHeight: 1.45 }}>
                          Same format as upload step. The current JSON (left) is applied; overlays show matches in real time for production QA.
                        </p>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                          <label style={{ fontSize: 10, color: T.muted }}>PDF</label>
                          <input type="file" accept=".pdf,application/pdf" onChange={e => setCalPdf(e.target.files?.[0] || null)} style={{ fontSize: 11, maxWidth: 200 }} />
                          <label style={{ fontSize: 10, color: T.muted }}>OCR JSON</label>
                          <input type="file" accept=".json,application/json" onChange={e => setCalOcr(e.target.files?.[0] || null)} style={{ fontSize: 11, maxWidth: 200 }} />
                          <button type="button" onClick={handleUploadCalibration} disabled={!calPdf || !calOcr} style={{
                            padding: '6px 12px', borderRadius: 6, border: 'none', background: calPdf && calOcr ? T.accent : '#cbd5e1',
                            color: 'white', fontSize: 11, fontWeight: 600, cursor: calPdf && calOcr ? 'pointer' : 'not-allowed',
                          }}>Upload test doc</button>
                        </div>
                        {calRows.length > 0 && (
                          <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: 8, marginTop: 4 }}>
                            <p style={{ fontSize: 9, fontWeight: 600, color: T.muted, textTransform: 'uppercase', marginBottom: 6 }}>Uploaded tests</p>
                            {calRows.map(row => (
                              <div key={row.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                                <button type="button" onClick={() => setActiveCalDocId(row.doc_id)}
                                  style={{
                                    padding: '4px 8px', borderRadius: 5, fontSize: 10, cursor: 'pointer',
                                    border: `1px solid ${activeCalDocId === row.doc_id ? T.accent : T.border}`,
                                    background: activeCalDocId === row.doc_id ? T.accentBg : T.surface, fontFamily: 'monospace',
                                  }}
                                >
                                  {row.doc_id || '…'}{row.uploading ? ' (uploading)' : ''}
                                </button>
                                <button type="button" disabled={!row.doc_id || row.previewing || !!jsonError} onClick={() => handleRunCalibrationPreview(row)}
                                  style={{
                                    padding: '4px 10px', borderRadius: 5, fontSize: 10, border: 'none',
                                    background: row.doc_id && !row.previewing && !jsonError ? T.green : '#cbd5e1',
                                    color: 'white', cursor: row.doc_id && !row.previewing && !jsonError ? 'pointer' : 'not-allowed',
                                  }}
                                >{row.previewing ? 'Running…' : 'Run preview'}</button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <CalibrationTemplatePreview
                        sessionId={sessionId}
                        docId={activeCal?.doc_id ?? null}
                        pageCount={activeCal?.page_count || 0}
                        annotations={activeCal?.annotations ?? null}
                      />
                    </div>
                  </div>
                )
              })()}
            </div>
          )}
        </div>
      </div>
    </Layout>
  )
}

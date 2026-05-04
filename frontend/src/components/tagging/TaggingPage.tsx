import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { ArrowLeft, ArrowRight, Tag, Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { Layout } from '../layout/Layout'
import { useStore } from '../../hooks/useStore'
import { startSession, getPageImageUrl } from '../../api/client'
import type { OcrWord, EntityAnnotation, TaggedToken, TagSide } from '../../types'

const T = {
  bg:'#f3f4f6', surface:'#fff', border:'#e5e7eb', border2:'#d1d5db',
  text:'#111827', muted:'#6b7280', faint:'#9ca3af',
  accent:'#2563eb', accentBg:'#eff6ff',
  green:'#16a34a', greenBg:'#dcfce7',
  amber:'#d97706', amberBg:'#fef3c7',
}

// Entity colors — one per entity index
const ENTITY_COLORS = [
  { stroke:'#2563eb', fill:'rgba(37,99,235,0.15)'  },
  { stroke:'#16a34a', fill:'rgba(22,163,74,0.15)'  },
  { stroke:'#d97706', fill:'rgba(217,119,6,0.15)'  },
  { stroke:'#dc2626', fill:'rgba(220,38,38,0.15)'  },
  { stroke:'#7c3aed', fill:'rgba(124,58,237,0.15)' },
  { stroke:'#0891b2', fill:'rgba(8,145,178,0.15)'  },
  { stroke:'#be185d', fill:'rgba(190,24,93,0.15)'  },
  { stroke:'#065f46', fill:'rgba(6,95,70,0.15)'    },
]

// ── Helpers ──────────────────────────────────────────────────────────────────
function getEntityColor(idx: number) { return ENTITY_COLORS[idx % ENTITY_COLORS.length] }

// Returns matching tag info if word is already tagged, otherwise null
function findTag(annotations: Record<string, EntityAnnotation>, page: number, rect: { x: number; y: number }) {
  for (const [entity, ann] of Object.entries(annotations)) {
    for (const side of ['key', 'value'] as TagSide[]) {
      const found = ann[side].find(t =>
        t.page === page && Math.abs(t.rect.x - rect.x) < 0.5 && Math.abs(t.rect.y - rect.y) < 0.5
      )
      if (found) return { entity, side }
    }
  }
  return null
}

function normalizeEntityId(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
}

// ── Main page ────────────────────────────────────────────────────────────────
export function TaggingPage({ onBack, onProceed }: {
  onBack: () => void; onProceed: () => void
}) {
  const {
    sessionId, preselect, selectedEntities, documentTypeId,
    annotationsByDoc, setAnnotationsByDoc, setSelectedEntities,
  } = useStore()

  const documents = useMemo(() => {
    if (!preselect) return [] as { doc_id: string; page_count: number; pages_words: Record<string, OcrWord[]> }[]
    if (preselect.documents?.length)
      return preselect.documents
    return [{
      doc_id: 'doc_0',
      page_count: preselect.page_count,
      pages_words: preselect.pages_words,
    }]
  }, [preselect])

  const [activeDocId, setActiveDocId] = useState(documents[0]?.doc_id ?? 'doc_0')

  useEffect(() => {
    if (documents[0]?.doc_id) setActiveDocId(documents[0].doc_id)
  }, [documents])

  /** Per-document entity ids (subset/superset of upload selection — editable per PDF). */
  const [entitiesByDoc, setEntitiesByDoc] = useState<Record<string, string[]>>({})
  const [newEntityInput, setNewEntityInput] = useState('')

  const docIdsKey = useMemo(() => documents.map(d => d.doc_id).join('|'), [documents])
  const seedKey = useMemo(() => selectedEntities.join('|'), [selectedEntities])

  useEffect(() => {
    if (!documents.length) return
    setEntitiesByDoc(() => {
      const init: Record<string, string[]> = {}
      for (const d of documents) {
        init[d.doc_id] = selectedEntities.length ? [...selectedEntities] : []
      }
      return init
    })
  }, [sessionId, docIdsKey, seedKey])

  const docEntities = entitiesByDoc[activeDocId] ?? selectedEntities

  const [activeEntity, setActiveEntity] = useState(selectedEntities[0] || '')
  const [activeSide,   setActiveSide]   = useState<TagSide>('value')
  const [currentPage,  setCurrentPage]  = useState(0)
  const [imgSize, setImgSize]           = useState<{w:number;h:number}|null>(null)
  const [naturalSize, setNatural]       = useState<{w:number;h:number}|null>(null)
  const [showAllTags, setShowAllTags]   = useState(true)
  const [submitting,   setSubmitting]   = useState(false)

  const imgRef = useRef<HTMLImageElement>(null)

  const activeDoc = documents.find(d => d.doc_id === activeDocId) ?? documents[0]
  const annotations = annotationsByDoc[activeDocId] ?? {}

  useEffect(() => {
    if (!documents.length || !Object.keys(entitiesByDoc).length) return
    setAnnotationsByDoc(prev => {
      const next = { ...prev }
      for (const d of documents) {
        const ents = entitiesByDoc[d.doc_id]
        if (!ents) continue
        if (!next[d.doc_id]) next[d.doc_id] = {}
        for (const e of ents) {
          if (!next[d.doc_id][e]) next[d.doc_id][e] = { key: [], value: [] }
        }
        for (const key of Object.keys(next[d.doc_id])) {
          if (!ents.includes(key)) delete next[d.doc_id][key]
        }
      }
      return next
    })
  }, [entitiesByDoc, documents, setAnnotationsByDoc])

  useEffect(() => {
    if (!docEntities.length) {
      setActiveEntity('')
      return
    }
    if (!docEntities.includes(activeEntity)) setActiveEntity(docEntities[0])
  }, [activeDocId, docEntities, activeEntity])

  useEffect(() => {
    setCurrentPage(0)
  }, [activeDocId])

  const removeEntityFromDoc = useCallback((docId: string, entityId: string) => {
    setEntitiesByDoc(prev => {
      const list = prev[docId] || []
      if (!list.includes(entityId)) return prev
      return { ...prev, [docId]: list.filter(x => x !== entityId) }
    })
  }, [])

  const addEntityToDoc = useCallback(() => {
    const id = normalizeEntityId(newEntityInput)
    if (!id) {
      toast.error('Enter an entity id (letters, numbers, underscores)')
      return
    }
    if (id.length > 64) {
      toast.error('Entity id is too long (max 64)')
      return
    }
    const cur = entitiesByDoc[activeDocId] || []
    if (cur.includes(id)) {
      toast.error('That entity is already in the list for this document')
      return
    }
    setEntitiesByDoc(prev => ({
      ...prev,
      [activeDocId]: [...(prev[activeDocId] || []), id],
    }))
    setNewEntityInput('')
    setActiveEntity(id)
    toast.success(`Added “${id}” for this document`)
  }, [newEntityInput, activeDocId, entitiesByDoc])

  const unionEntityIds = useMemo(
    () => [...new Set(documents.flatMap(d => entitiesByDoc[d.doc_id] || []))],
    [documents, entitiesByDoc],
  )

  const completionStats = useMemo(() => {
    const taggedEntities = docEntities.filter(e => annotations[e]?.value.length > 0)
    return {
      tagged: taggedEntities.length,
      total: docEntities.length,
      keyValuePairs: docEntities.filter(e =>
        annotations[e]?.value.length > 0 && annotations[e]?.key.length > 0
      ).length,
    }
  }, [docEntities, annotations])

  if (!sessionId || !preselect) {
    return <Layout currentStep="tagging"><div style={{padding:32}}>Session expired</div></Layout>
  }

  const pageCount = activeDoc?.page_count ?? 1
  const pageWords: OcrWord[] = activeDoc?.pages_words[String(currentPage)] || []

  const onImgLoad = () => {
    const i = imgRef.current
    if (!i) return
    setNatural({ w: i.naturalWidth,  h: i.naturalHeight })
    setImgSize({ w: i.clientWidth,    h: i.clientHeight })
  }

  const toggleWord = (word: OcrWord) => {
    if (!activeEntity) { toast.error('Select an entity first'); return }

    const curDoc = { ...(annotationsByDoc[activeDocId] || {}) }
    const annForFind: Record<string, EntityAnnotation> = {}
    for (const e of docEntities) {
      annForFind[e] = curDoc[e] || { key: [], value: [] }
    }
    const existing = findTag(annForFind, currentPage, word.rect)

    if (existing && existing.entity === activeEntity && existing.side === activeSide) {
      curDoc[activeEntity] = {
        ...(curDoc[activeEntity] || { key: [], value: [] }),
        [activeSide]: (curDoc[activeEntity]?.[activeSide] || []).filter(t =>
          !(t.page === currentPage
            && Math.abs(t.rect.x - word.rect.x) < 0.5
            && Math.abs(t.rect.y - word.rect.y) < 0.5)
        ),
      }
      setAnnotationsByDoc({ ...annotationsByDoc, [activeDocId]: curDoc })
      return
    }

    if (existing) {
      toast.error(`Already tagged as ${existing.entity}/${existing.side}`)
      return
    }

    const newToken: TaggedToken = {
      page: currentPage,
      text: word.text,
      rect: word.rect,
    }
    curDoc[activeEntity] = {
      ...(curDoc[activeEntity] || { key: [], value: [] }),
      [activeSide]: [...(curDoc[activeEntity]?.[activeSide] || []), newToken],
    }
    setAnnotationsByDoc({ ...annotationsByDoc, [activeDocId]: curDoc })
  }

  const runPipeline = async (payload: Record<string, Record<string, EntityAnnotation>>, entityUnion: string[]) => {
    setSubmitting(true)
    try {
      await startSession(sessionId, entityUnion, payload, documentTypeId ?? undefined)
      toast.success('Pipeline started')
      onProceed()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to start')
    } finally {
      setSubmitting(false)
    }
  }

  const handleProceed = () => {
    if (!unionEntityIds.length) {
      toast.error('Add at least one entity for this session (per document or upload defaults).')
      return
    }
    const payload: Record<string, Record<string, EntityAnnotation>> = { ...annotationsByDoc }
    for (const d of documents) {
      if (!payload[d.doc_id]) payload[d.doc_id] = {}
      for (const e of entitiesByDoc[d.doc_id] || []) {
        if (!payload[d.doc_id][e]) payload[d.doc_id][e] = { key: [], value: [] }
      }
    }
    setSelectedEntities(unionEntityIds)
    runPipeline(payload, unionEntityIds)
  }

  const handleSkipTagging = () => {
    if (!unionEntityIds.length) {
      toast.error('Add at least one entity before continuing.')
      return
    }
    const empty: Record<string, Record<string, EntityAnnotation>> = {}
    for (const d of documents) {
      empty[d.doc_id] = {}
      for (const e of entitiesByDoc[d.doc_id] || []) {
        empty[d.doc_id][e] = { key: [], value: [] }
      }
    }
    setSelectedEntities(unionEntityIds)
    runPipeline(empty, unionEntityIds)
  }

  // Scale factor for SVG overlay
  const scaleX = imgSize && naturalSize ? naturalSize.w / imgSize.w : 1
  const scaleY = imgSize && naturalSize ? naturalSize.h / imgSize.h : 1

  return (
    <Layout currentStep="tagging">
      <div style={{ display:'flex', flexDirection:'column', height:'100%', fontFamily:'system-ui' }}>

        {/* Header */}
        <div style={{
          padding:'14px 24px', background:T.surface, borderBottom:`1px solid ${T.border}`,
          display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0,
        }}>
          <div>
            <h1 style={{ fontSize:18, fontWeight:700, color:T.text, marginBottom:2 }}>
              Tag entities (optional)
            </h1>
            <p style={{ fontSize:12, color:T.muted }}>
              Switch PDFs with the tabs below. Entity list is per document — remove or add ids so each layout matches that file. Run uses the union of all entities across documents.
            </p>
          </div>
          <div style={{ display:'flex', gap:8, alignItems:'center' }}>
            <span style={{
              padding:'4px 10px', borderRadius:20, fontSize:11, fontWeight:600,
              background: completionStats.tagged === completionStats.total ? T.greenBg : T.amberBg,
              color:    completionStats.tagged === completionStats.total ? T.green   : T.amber,
            }}>
              {completionStats.tagged} / {completionStats.total} tagged
            </span>
            <span style={{
              padding:'4px 10px', borderRadius:20, fontSize:11, fontWeight:600,
              background:T.accentBg, color:T.accent,
            }}>
              {completionStats.keyValuePairs} key+value
            </span>
          </div>
        </div>

        {documents.length > 0 && (
          <div style={{
            padding:'8px 24px', background:'#f9fafb', borderBottom:`1px solid ${T.border}`,
            display:'flex', alignItems:'center', gap:8, flexWrap:'wrap',
          }}>
            <span style={{ fontSize:10, fontWeight:600, color:T.muted, textTransform:'uppercase' }}>PDF</span>
            {documents.map((d, i) => (
              <button
                key={d.doc_id}
                type="button"
                onClick={() => setActiveDocId(d.doc_id)}
                style={{
                  padding:'6px 12px', borderRadius:6, fontSize:11, cursor:'pointer',
                  border:`1px solid ${activeDocId === d.doc_id ? T.accent : T.border}`,
                  background: activeDocId === d.doc_id ? T.accentBg : T.surface,
                  color: activeDocId === d.doc_id ? T.accent : T.muted,
                  fontWeight: activeDocId === d.doc_id ? 600 : 400,
                  display:'inline-flex', alignItems:'center', gap:6,
                }}
              >
                <Tag size={11} style={{ opacity: 0.7 }} />
                Document {i + 1}
                <span style={{ fontSize:9, color:T.faint, fontWeight:400 }}>({d.page_count} pg)</span>
              </button>
            ))}
            <span style={{ fontSize:10, color:T.faint, marginLeft:4 }}>
              Session entities: {unionEntityIds.length ? unionEntityIds.join(', ') : '—'}
            </span>
          </div>
        )}

        {/* Body */}
        <div style={{ display:'flex', flex:1, overflow:'hidden' }}>

          {/* Left: entity picker */}
          <div style={{
            width:240, borderRight:`1px solid ${T.border}`, background:T.surface,
            display:'flex', flexDirection:'column', overflow:'hidden',
          }}>
            <div style={{ padding:12, borderBottom:`1px solid ${T.border}` }}>
              <p style={{
                fontSize:10, fontWeight:600, color:T.muted,
                textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:4,
              }}>Entities (this PDF)</p>
              <p style={{ fontSize:9, color:T.faint, marginBottom:8, lineHeight:1.35 }}>
                Edit the list for <strong style={{ color:T.text }}>Document {documents.findIndex(d => d.doc_id === activeDocId) + 1}</strong> only. Other PDFs keep their own lists.
              </p>
              <div style={{ overflow:'auto', maxHeight:'36vh' }}>
                {docEntities.map((e, i) => {
                  const c = getEntityColor(i)
                  const ann = annotations[e]
                  const valueCount = ann?.value.length || 0
                  const keyCount = ann?.key.length || 0
                  const isActive = e === activeEntity
                  return (
                    <div key={e} style={{ display:'flex', gap:4, marginBottom:3, alignItems:'stretch' }}>
                      <button
                        type="button"
                        onClick={() => setActiveEntity(e)}
                        style={{
                          flex:1, textAlign:'left',
                          padding:'8px 10px', borderRadius:7,
                          border: isActive ? `1.5px solid ${c.stroke}` : `1px solid ${T.border}`,
                          background: isActive ? c.fill : T.surface,
                          cursor:'pointer', transition:'all 0.15s',
                        }}
                      >
                        <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
                          <span style={{
                            width:8, height:8, borderRadius:'50%', background:c.stroke,
                          }} />
                          <span style={{
                            fontFamily:'monospace', fontSize:12,
                            color: isActive ? c.stroke : T.text, fontWeight: isActive?600:500,
                          }}>{e}</span>
                        </div>
                        <div style={{ display:'flex', gap:8, fontSize:10, color:T.muted, paddingLeft:14 }}>
                          <span>val: <strong style={{ color: valueCount > 0 ? T.green : T.faint }}>{valueCount}</strong></span>
                          <span>key: <strong style={{ color: keyCount > 0 ? T.amber : T.faint }}>{keyCount}</strong></span>
                        </div>
                      </button>
                      <button
                        type="button"
                        title="Remove entity for this document"
                        onClick={() => removeEntityFromDoc(activeDocId, e)}
                        style={{
                          width:32, flexShrink:0, borderRadius:7,
                          border:`1px solid ${T.border}`, background:T.surface,
                          color:T.muted, cursor:'pointer', display:'flex',
                          alignItems:'center', justifyContent:'center',
                        }}
                      ><Trash2 size={12}/></button>
                    </div>
                  )
                })}
                {docEntities.length === 0 && (
                  <p style={{ fontSize:11, color:T.amber, marginBottom:6 }}>No entities for this PDF — add one below.</p>
                )}
              </div>
              <div style={{ display:'flex', gap:6, marginTop:8 }}>
                <input
                  value={newEntityInput}
                  onChange={e => setNewEntityInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addEntityToDoc() } }}
                  placeholder="e.g. payment_date"
                  style={{
                    flex:1, padding:'6px 8px', borderRadius:6,
                    border:`1px solid ${T.border2}`, fontFamily:'monospace', fontSize:11,
                    outline:'none',
                  }}
                />
                <button
                  type="button"
                  onClick={addEntityToDoc}
                  style={{
                    padding:'6px 10px', borderRadius:6, border:'none', background:T.accent,
                    color:'white', fontSize:11, fontWeight:600, cursor:'pointer',
                    display:'flex', alignItems:'center', gap:4, flexShrink:0,
                  }}
                ><Plus size={12}/> Add</button>
              </div>
            </div>

            {/* Tag side picker */}
            <div style={{ padding:12, borderBottom:`1px solid ${T.border}` }}>
              <p style={{
                fontSize:10, fontWeight:600, color:T.muted,
                textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8,
              }}>Tag as</p>
              <div style={{ display:'flex', gap:6 }}>
                {(['value','key'] as TagSide[]).map(side => (
                  <button key={side}
                    onClick={() => setActiveSide(side)}
                    style={{
                      flex:1, padding:'7px', borderRadius:7,
                      border: activeSide === side
                        ? `1.5px solid ${side === 'value' ? T.green : T.amber}`
                        : `1px solid ${T.border}`,
                      background: activeSide === side
                        ? (side === 'value' ? T.greenBg : T.amberBg)
                        : T.surface,
                      color: activeSide === side
                        ? (side === 'value' ? T.green : T.amber)
                        : T.muted,
                      fontSize:12, fontWeight:600, cursor:'pointer',
                      textTransform:'uppercase', letterSpacing:'0.05em',
                    }}
                  >{side}</button>
                ))}
              </div>
              <p style={{ fontSize:10, color:T.faint, marginTop:6, lineHeight:1.4 }}>
                {activeSide === 'value'
                  ? 'The actual data to extract (e.g. "15/03/2024")'
                  : 'The label that precedes the value (e.g. "Invoice Date:")'}
              </p>
            </div>

            {/* Tagged preview */}
            {activeEntity && annotations[activeEntity] && (
              <div style={{ padding:12, flex:1, overflow:'auto' }}>
                <p style={{
                  fontSize:10, fontWeight:600, color:T.muted,
                  textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6,
                }}>Tagged for <span style={{ fontFamily:'monospace' }}>{activeEntity}</span></p>
                {(['value','key'] as TagSide[]).map(side => {
                  const tokens = annotations[activeEntity][side]
                  if (tokens.length === 0) return null
                  const sideColor = side === 'value' ? T.green : T.amber
                  return (
                    <div key={side} style={{ marginBottom:8 }}>
                      <p style={{
                        fontSize:9, fontWeight:600, color:sideColor,
                        textTransform:'uppercase', marginBottom:3,
                      }}>{side}</p>
                      {tokens.map((tok, i) => (
                        <div key={i} style={{
                          padding:'3px 7px', borderRadius:5,
                          background: side === 'value' ? T.greenBg : T.amberBg,
                          border: `1px solid ${sideColor}30`,
                          fontFamily:'monospace', fontSize:11, color:sideColor,
                          marginBottom:2, wordBreak:'break-all',
                        }}>{tok.text} <span style={{ color:T.faint, fontSize:9 }}>p.{tok.page+1}</span></div>
                      ))}
                    </div>
                  )
                })}
                {annotations[activeEntity].value.length === 0
                 && annotations[activeEntity].key.length === 0 && (
                  <p style={{ fontSize:11, color:T.faint, fontStyle:'italic' }}>
                    No tags yet. Click words on the document.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Center: PDF viewer with bboxes */}
          <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }}>
            {/* Toolbar */}
            <div style={{
              padding:'8px 14px', background:T.surface, borderBottom:`1px solid ${T.border}`,
              display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0,
            }}>
              <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                <button
                  onClick={() => setCurrentPage(p => Math.max(0, p-1))}
                  disabled={currentPage === 0}
                  style={{
                    width:26, height:26, borderRadius:6,
                    border:`1px solid ${T.border}`, background:T.surface, cursor:'pointer',
                    opacity: currentPage === 0 ? 0.4 : 1,
                  }}
                >‹</button>
                <span style={{ fontSize:12, color:T.muted, padding:'0 4px' }}>
                  Page {currentPage+1} / {pageCount}
                </span>
                <button
                  onClick={() => setCurrentPage(p => Math.min(pageCount - 1, p + 1))}
                  disabled={currentPage >= pageCount - 1}
                  style={{
                    width:26, height:26, borderRadius:6,
                    border:`1px solid ${T.border}`, background:T.surface, cursor:'pointer',
                    opacity: currentPage >= pageCount - 1 ? 0.4 : 1,
                  }}
                >›</button>
              </div>
              <button
                onClick={() => setShowAllTags(s => !s)}
                style={{
                  padding:'4px 9px', borderRadius:7,
                  border:`1px solid ${T.border}`, background:T.surface,
                  color:T.muted, fontSize:11, cursor:'pointer',
                  display:'flex', alignItems:'center', gap:4,
                }}
              >
                {showAllTags ? <Eye size={11}/> : <EyeOff size={11}/>}
                {showAllTags ? 'All tags' : 'Active only'}
              </button>
            </div>

            {/* Page canvas */}
            <div style={{ flex:1, overflow:'auto', background:'#e5e7eb', padding:16 }}>
              <div style={{ position:'relative', display:'inline-block', maxWidth:'100%' }}>
                <img
                  ref={imgRef}
                  src={getPageImageUrl(sessionId, currentPage, activeDocId)}
                  alt={`Page ${currentPage+1}`}
                  onLoad={onImgLoad}
                  style={{
                    display:'block', maxWidth:'100%', height:'auto',
                    boxShadow:'0 1px 3px rgba(0,0,0,0.1)',
                  }}
                />

                {imgSize && naturalSize && (
                  <svg
                    viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
                    preserveAspectRatio="none"
                    style={{
                      position:'absolute', top:0, left:0,
                      width:'100%', height:'100%',
                    }}
                  >
                    {pageWords.map(word => {
                      const tag = findTag(annotations, currentPage, word.rect)
                      const isTaggedActive = tag && tag.entity === activeEntity
                      const isHidden = !showAllTags && tag && tag.entity !== activeEntity

                      let stroke = '#94a3b8'
                      let fill = 'transparent'
                      let strokeWidth = 0.6
                      let opacity = 0.4

                      if (tag) {
                        const idx = docEntities.indexOf(tag.entity)
                        const c = getEntityColor(idx >= 0 ? idx : 0)
                        stroke = c.stroke
                        fill   = tag.side === 'value' ? c.fill : 'rgba(217,119,6,0.18)'
                        strokeWidth = isTaggedActive ? 2.5 : 1.5
                        opacity = 1
                      }

                      if (isHidden) { opacity = 0.05; strokeWidth = 0.3 }

                      return (
                        <g
                          key={word.id}
                          style={{ cursor:'pointer' }}
                          onClick={() => toggleWord(word)}
                        >
                          <polygon
                            points={word.rect.points}
                            fill={fill}
                            stroke={stroke}
                            strokeWidth={strokeWidth}
                            opacity={opacity}
                          />
                          {tag && (
                            <>
                              <rect
                                x={word.rect.x}
                                y={Math.max(0, word.rect.y - 12)}
                                width={Math.min(word.rect.w, 80)}
                                height={11}
                                fill={stroke} rx={2}
                              />
                              <text
                                x={word.rect.x + 3}
                                y={Math.max(0, word.rect.y - 12) + 8}
                                fontSize={7}
                                fill="white"
                                fontFamily="monospace"
                                fontWeight={600}
                              >
                                {tag.entity.length > 12 ? tag.entity.slice(0,11)+'…' : tag.entity} · {tag.side}
                              </text>
                            </>
                          )}
                        </g>
                      )
                    })}
                  </svg>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{
          padding:'12px 24px', background:T.surface, borderTop:`1px solid ${T.border}`,
          display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0,
        }}>
          <button
            onClick={onBack}
            style={{
              padding:'8px 14px', borderRadius:8,
              border:`1px solid ${T.border}`, background:T.surface,
              color:T.muted, fontSize:13, cursor:'pointer',
              display:'flex', alignItems:'center', gap:5,
            }}
          ><ArrowLeft size={13}/> Back</button>

          <button
            type="button"
            onClick={handleSkipTagging}
            disabled={submitting || !unionEntityIds.length}
            style={{
              padding:'8px 12px', borderRadius:8,
              border:`1px solid ${T.border}`, background:T.surface,
              color:T.muted, fontSize:12,
              cursor: submitting || !unionEntityIds.length ? 'not-allowed' : 'pointer',
              opacity: submitting || !unionEntityIds.length ? 0.5 : 1,
            }}
          >Skip tagging</button>

          <p style={{ fontSize:12, color:T.muted }}>
            {!unionEntityIds.length
              ? 'Add at least one entity on this or another PDF to run extraction.'
              : completionStats.total === 0
              ? 'No entities listed for this PDF — switch tab or add entities.'
              : completionStats.tagged === 0
              ? 'Tag at least one value (or skip) — untagged entities are inferred from OCR.'
              : completionStats.tagged < completionStats.total
              ? `${completionStats.total - completionStats.tagged} entities still untagged on this PDF — LLM will infer for them`
              : 'All entities on this PDF have value tags · ready for extraction'}
          </p>

          <button
            onClick={handleProceed}
            disabled={submitting || !unionEntityIds.length}
            style={{
              padding:'8px 16px', borderRadius:8, border:'none',
              background: submitting || !unionEntityIds.length ? '#cbd5e1' : T.accent,
              color:'white', fontSize:13, fontWeight:600,
              cursor: submitting || !unionEntityIds.length ? 'not-allowed' : 'pointer',
              display:'flex', alignItems:'center', gap:5,
            }}
          >
            {submitting ? 'Starting…' : 'Run extraction'} <ArrowRight size={13}/>
          </button>
        </div>
      </div>
    </Layout>
  )
}

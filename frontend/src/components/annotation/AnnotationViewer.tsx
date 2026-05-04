import { useState, useEffect, useRef, useCallback } from 'react'
import { Tag } from 'lucide-react'
import { renderPages, getPageCount, getPageImageUrl, getAnnotations, listSessionDocuments } from '../../api/client'
import type { Annotation, AnnotationsResponse } from '../../types'

interface Props {
  sessionId: string
  /** Which entity names are currently selected/highlighted (empty = all) */
  focusedEntities: string[]
  onEntityClick: (entity: string) => void
}

// ── Legend pill ───────────────────────────────────────────────────────────────
function EntityLegend({
  annotations,
  focused,
  onToggle,
}: {
  annotations: AnnotationsResponse | null
  focused: string[]
  onToggle: (e: string) => void
}) {
  if (!annotations) return null

  // Collect unique entities + their colors from all pages
  const entityMap = new Map<string, string>()
  Object.values(annotations.pages).forEach(pageAnns => {
    pageAnns.forEach(a => {
      if (!entityMap.has(a.entity)) entityMap.set(a.entity, a.color.stroke)
    })
  })

  if (entityMap.size === 0) return null

  return (
    <div style={{
      display: 'flex', flexWrap: 'wrap', gap: 6, padding: '8px 12px',
      borderBottom: '1px solid #e5e7eb', background: '#f9fafb',
    }}>
      <span style={{ fontSize: 11, color: '#6b7280', alignSelf: 'center', marginRight: 2 }}>
        Filter:
      </span>
      {Array.from(entityMap.entries()).map(([entity, stroke]) => {
        const active = focused.length === 0 || focused.includes(entity)
        return (
          <button
            key={entity}
            onClick={() => onToggle(entity)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '3px 8px', borderRadius: 20,
              border: `1.5px solid ${stroke}`,
              background: active ? `${stroke}18` : 'transparent',
              color: active ? stroke : '#9ca3af',
              fontFamily: 'monospace', fontSize: 11, cursor: 'pointer',
              transition: 'all 0.15s', fontWeight: 500,
            }}
          >
            <span style={{
              width: 7, height: 7, borderRadius: '50%',
              background: active ? stroke : '#d1d5db', flexShrink: 0,
            }} />
            {entity}
          </button>
        )
      })}
      {focused.length > 0 && (
        <button
          onClick={() => focused.forEach(e => onToggle(e))}
          style={{
            padding: '3px 8px', borderRadius: 20, border: '1px solid #e5e7eb',
            background: 'white', color: '#6b7280', fontSize: 11, cursor: 'pointer',
          }}
        >
          Show all
        </button>
      )}
    </div>
  )
}

// ── Match chip list (right sidebar) ──────────────────────────────────────────
function MatchList({
  annotations,
  focused,
  currentPage,
  onMatchClick,
}: {
  annotations: AnnotationsResponse | null
  focused: string[]
  currentPage: number
  onMatchClick: (rect: { x: number; y: number }) => void
}) {
  if (!annotations) return null

  const pageAnns = annotations.pages[String(currentPage)] || []
  const visible  = focused.length > 0
    ? pageAnns.filter(a => focused.includes(a.entity))
    : pageAnns

  // Group by entity
  const grouped = new Map<string, Annotation[]>()
  visible.forEach(a => {
    if (!grouped.has(a.entity)) grouped.set(a.entity, [])
    grouped.get(a.entity)!.push(a)
  })

  if (grouped.size === 0) {
    return (
      <div style={{ padding: 16, color: '#9ca3af', fontSize: 12, textAlign: 'center' }}>
        No matches on this page
      </div>
    )
  }

  return (
    <div style={{ padding: 10, overflowY: 'auto', flex: 1 }}>
      {Array.from(grouped.entries()).map(([entity, anns]) => {
        const color = anns[0].color
        return (
          <div key={entity} style={{ marginBottom: 14 }}>
            <div style={{
              fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
              letterSpacing: '0.06em', color: color.stroke, marginBottom: 5,
              fontFamily: 'monospace',
            }}>
              {entity}
            </div>
            {anns.map((a, i) => (
              <button
                key={i}
                onClick={() => onMatchClick(a.rect)}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  padding: '4px 8px', marginBottom: 3, borderRadius: 6,
                  border: `1px solid ${color.stroke}40`,
                  background: color.fill, cursor: 'pointer',
                  transition: 'filter 0.1s',
                }}
                onMouseEnter={e => (e.currentTarget.style.filter = 'brightness(0.95)')}
                onMouseLeave={e => (e.currentTarget.style.filter = 'none')}
              >
                <div style={{
                  fontSize: 10, color: '#6b7280', marginBottom: 1,
                  textTransform: 'uppercase', letterSpacing: '0.05em',
                }}>
                  {a.side}
                </div>
                <div style={{
                  fontFamily: 'monospace', fontSize: 11,
                  color: '#111827', wordBreak: 'break-all',
                }}>
                  {a.word_text}
                </div>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

// ── Page canvas with SVG overlay ──────────────────────────────────────────────
function PageCanvas({
  sessionId,
  docId,
  pageIndex,
  annotations,
  focused,
  scrollToRef,
}: {
  sessionId: string
  docId: string
  pageIndex: number
  annotations: AnnotationsResponse | null
  focused: string[]
  scrollToRef: React.MutableRefObject<((y: number) => void) | null>
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef       = useRef<HTMLImageElement>(null)
  const [imgSize, setImgSize]     = useState<{ w: number; h: number } | null>(null)
  const [naturalSize, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [hoveredIdx, setHovered]  = useState<number | null>(null)
  const [tooltip, setTooltip]     = useState<{ x: number; y: number; text: string } | null>(null)

  const imgUrl = getPageImageUrl(sessionId, pageIndex, docId)
  const pageAnns = annotations ? (annotations.pages[String(pageIndex)] || []) : []
  const visibleAnns = focused.length > 0
    ? pageAnns.filter(a => focused.includes(a.entity))
    : pageAnns

  const onImgLoad = () => {
    const img = imgRef.current
    if (!img) return
    setNatural({ w: img.naturalWidth, h: img.naturalHeight })
    setImgSize({ w: img.clientWidth, h: img.clientHeight })
  }

  // Scale factor: rendered image pixels → displayed CSS pixels
  const scaleX = imgSize && naturalSize ? imgSize.w / naturalSize.w : 1
  const scaleY = imgSize && naturalSize ? imgSize.h / naturalSize.h : 1

  // Wire up scroll-to callback
  useEffect(() => {
    scrollToRef.current = (annotationY: number) => {
      if (!containerRef.current) return
      const scaledY = annotationY * scaleY
      containerRef.current.scrollTo({ top: scaledY - 80, behavior: 'smooth' })
    }
  }, [scaleY, scrollToRef])

  return (
    <div ref={containerRef} style={{ overflowY: 'auto', position: 'relative', flex: 1 }}>
      <div style={{ position: 'relative', display: 'inline-block', width: '100%' }}>
        <img
          ref={imgRef}
          src={imgUrl}
          alt={`Page ${pageIndex + 1}`}
          onLoad={onImgLoad}
          style={{ display: 'block', width: '100%', userSelect: 'none' }}
        />

        {/* SVG overlay — same dimensions as rendered image */}
        {imgSize && naturalSize && (
          <svg
            style={{
              position: 'absolute', top: 0, left: 0,
              width: '100%', height: '100%',
              pointerEvents: 'none', overflow: 'visible',
            }}
            viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
            preserveAspectRatio="none"
          >
            {visibleAnns.map((a, i) => {
              const { points, x, y, w, h } = a.rect
              const isHovered = hoveredIdx === i
              return (
                <g
                  key={i}
                  style={{ pointerEvents: 'all', cursor: 'pointer' }}
                  onMouseEnter={() => {
                    setHovered(i)
                    setTooltip({ x: x + w / 2, y: y - 6, text: `${a.entity}: ${a.word_text}` })
                  }}
                  onMouseLeave={() => { setHovered(null); setTooltip(null) }}
                >
                  <polygon
                    points={points}
                    fill={a.color.fill}
                    stroke={a.color.stroke}
                    strokeWidth={isHovered ? 2 : 1.2}
                    strokeLinejoin="round"
                    opacity={isHovered ? 1 : 0.85}
                  />
                  {/* Entity label above bbox */}
                  <rect
                    x={x} y={Math.max(0, y - 14)}
                    width={Math.min(w, 120)} height={13}
                    fill={a.color.stroke} rx={2}
                  />
                  <text
                    x={x + 3}
                    y={Math.max(0, y - 14) + 9}
                    fontSize={8}
                    fill="white"
                    fontFamily="monospace"
                    fontWeight={600}
                  >
                    {a.entity.length > 16 ? a.entity.slice(0, 14) + '…' : a.entity}
                  </text>
                  {/* Side badge */}
                  <rect
                    x={x + w - 24} y={y + 1}
                    width={22} height={10}
                    fill={a.side === 'value' ? a.color.stroke : '#6b7280'}
                    rx={2} opacity={0.85}
                  />
                  <text
                    x={x + w - 13} y={y + 9}
                    fontSize={6} fill="white"
                    fontFamily="monospace" textAnchor="middle"
                  >
                    {a.side === 'value' ? 'val' : 'key'}
                  </text>
                </g>
              )
            })}

            {/* Tooltip */}
            {tooltip && (
              <g>
                <rect
                  x={tooltip.x - 60} y={tooltip.y - 16}
                  width={120} height={14}
                  fill="#1f2937" rx={3}
                />
                <text
                  x={tooltip.x} y={tooltip.y - 6}
                  fontSize={8} fill="white"
                  fontFamily="monospace" textAnchor="middle"
                >
                  {tooltip.text.length > 22 ? tooltip.text.slice(0, 20) + '…' : tooltip.text}
                </text>
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export function AnnotationViewer({ sessionId, focusedEntities, onEntityClick }: Props) {
  const [docList, setDocList]         = useState<{ doc_id: string; page_count: number }[]>([
    { doc_id: 'doc_0', page_count: 0 },
  ])
  const [activeDocId, setActiveDocId] = useState('doc_0')
  const [pageCount, setPageCount]     = useState(0)
  const [currentPage, setCurrentPage] = useState(0)
  const [annotations, setAnnotations] = useState<AnnotationsResponse | null>(null)
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState<string | null>(null)
  const [focused, setFocused]         = useState<string[]>(focusedEntities)
  const scrollRef = useRef<((y: number) => void) | null>(null)

  // Sync prop → local state
  useEffect(() => setFocused(focusedEntities), [focusedEntities])

  const toggleEntity = useCallback((entity: string) => {
    setFocused(prev =>
      prev.includes(entity)
        ? prev.filter(e => e !== entity)
        : [...prev, entity]
    )
    onEntityClick(entity)
  }, [onEntityClick])

  useEffect(() => {
    let cancelled = false
    listSessionDocuments(sessionId)
      .then(r => {
        if (cancelled) return
        if (r.documents?.length) {
          setDocList(r.documents)
          setActiveDocId(r.documents[0].doc_id)
        } else {
          setDocList([{ doc_id: 'doc_0', page_count: 0 }])
          setActiveDocId('doc_0')
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDocList([{ doc_id: 'doc_0', page_count: 0 }])
          setActiveDocId('doc_0')
        }
      })
    return () => { cancelled = true }
  }, [sessionId])

  useEffect(() => {
    setCurrentPage(0)
  }, [activeDocId])

  // Per-document: render kickoff, poll page PNGs, then load annotations for active PDF
  useEffect(() => {
    let cancelled = false

    async function init() {
      try {
        setLoading(true)
        setError(null)
        setAnnotations(null)

        await renderPages(sessionId).catch(() => {})

        let count = 0
        let attempts = 0
        while (count === 0 && !cancelled && attempts < 90) {
          await new Promise(r => setTimeout(r, 1200))
          const res = await getPageCount(sessionId, activeDocId)
          count = res.page_count
          attempts += 1
        }
        if (cancelled) return
        setPageCount(count)

        const anns = await getAnnotations(sessionId, activeDocId)
        if (!cancelled) setAnnotations(anns)
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load annotations')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    init()
    return () => { cancelled = true }
  }, [sessionId, activeDocId])

  const handleMatchClick = useCallback((rect: { x: number; y: number }) => {
    scrollRef.current?.(rect.y)
  }, [])

  if (error) {
    return (
      <div style={{
        padding: 16, background: '#fef2f2', border: '1px solid #fecaca',
        borderRadius: 10, color: '#991b1b', fontSize: 13,
      }}>
        {error}
      </div>
    )
  }

  return (
    <div style={{
      border: '1px solid #e5e7eb', borderRadius: 10,
      overflow: 'hidden', background: 'white',
      display: 'flex', flexDirection: 'column',
      height: 620,
    }}>
      {docList.length > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          padding: '6px 12px', borderBottom: '1px solid #e5e7eb', background: '#f3f4f6',
        }}>
          <span style={{
            fontSize: 10, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase',
          }}>PDF</span>
          {docList.map((d, i) => (
            <button
              key={d.doc_id}
              type="button"
              onClick={() => setActiveDocId(d.doc_id)}
              style={{
                padding: '5px 11px', borderRadius: 6, fontSize: 11, cursor: 'pointer',
                border: `1px solid ${activeDocId === d.doc_id ? '#2563eb' : '#e5e7eb'}`,
                background: activeDocId === d.doc_id ? '#eff6ff' : '#fff',
                color: activeDocId === d.doc_id ? '#2563eb' : '#6b7280',
                fontWeight: activeDocId === d.doc_id ? 600 : 400,
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Tag size={11} style={{ opacity: 0.75 }} />
              Document {i + 1}
              <span style={{ fontSize: 9, color: '#9ca3af', fontWeight: 400 }}>
                ({d.page_count} pg)
              </span>
            </button>
          ))}
        </div>
      )}
      {loading ? (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', padding: 48, gap: 12, color: '#6b7280', flex: 1,
        }}>
          <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
          <svg style={{ animation: 'spin 1.5s linear infinite' }} width="24" height="24"
            viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="#e5e7eb" strokeWidth="2.5"/>
            <path d="M12 2a10 10 0 0 1 10 10" stroke="#2563eb" strokeWidth="2.5" strokeLinecap="round"/>
          </svg>
          <span style={{ fontSize: 13 }}>Loading document {activeDocId}…</span>
        </div>
      ) : (
        <>
          {/* Top bar: entity legend + page nav */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '8px 12px', borderBottom: '1px solid #e5e7eb', background: '#f9fafb',
            flexShrink: 0,
          }}>
            <EntityLegend annotations={annotations} focused={focused} onToggle={toggleEntity} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 12, flexShrink: 0 }}>
              <span style={{ fontSize: 12, color: '#6b7280' }}>
                Page {currentPage + 1} / {Math.max(pageCount, 1)}
              </span>
              <button
                disabled={currentPage === 0}
                onClick={() => setCurrentPage(p => p - 1)}
                style={{
                  width: 26, height: 26, borderRadius: 6, border: '1px solid #e5e7eb',
                  background: 'white', cursor: currentPage === 0 ? 'default' : 'pointer',
                  opacity: currentPage === 0 ? 0.4 : 1, display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2">
                  <path d="m15 18-6-6 6-6"/>
                </svg>
              </button>
              <button
                disabled={pageCount === 0 || currentPage >= pageCount - 1}
                onClick={() => setCurrentPage(p => p + 1)}
                style={{
                  width: 26, height: 26, borderRadius: 6, border: '1px solid #e5e7eb',
                  background: 'white', cursor: pageCount === 0 || currentPage >= pageCount - 1 ? 'default' : 'pointer',
                  opacity: pageCount === 0 || currentPage >= pageCount - 1 ? 0.4 : 1, display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2">
                  <path d="m9 18 6-6-6-6"/>
                </svg>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
            <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <PageCanvas
                sessionId={sessionId}
                docId={activeDocId}
                pageIndex={currentPage}
                annotations={annotations}
                focused={focused}
                scrollToRef={scrollRef}
              />
            </div>

            <div style={{
              width: 200, borderLeft: '1px solid #e5e7eb',
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
              background: '#f9fafb',
            }}>
              <div style={{
                padding: '8px 12px', borderBottom: '1px solid #e5e7eb',
                fontSize: 10, fontWeight: 600, color: '#6b7280',
                textTransform: 'uppercase', letterSpacing: '0.06em',
              }}>
                Matches on page {currentPage + 1}
              </div>
              <MatchList
                annotations={annotations}
                focused={focused}
                currentPage={currentPage}
                onMatchClick={handleMatchClick}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

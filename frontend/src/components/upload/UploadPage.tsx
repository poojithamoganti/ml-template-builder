import { useState, useCallback, useEffect } from 'react'
import { useDropzone } from 'react-dropzone'
import { Plus, X, FileText, FileJson, Trash2, Play,
         Check, AlertCircle, Clock, ChevronDown, ChevronUp } from 'lucide-react'
import toast from 'react-hot-toast'
import { preselectSession } from '../../api/client'
import { useStore } from '../../hooks/useStore'
import { Layout } from '../layout/Layout'
import {
  getAllDocumentTypes, saveCustomDocumentType, deleteCustomDocumentType,
  DATA_TYPE_COLORS,
  type DocumentType, type DocumentEntity,
} from '../../config/documentTypes'

const T = {
  bg:'#f3f4f6', surface:'#fff', border:'#e5e7eb', border2:'#d1d5db',
  text:'#111827', muted:'#6b7280', faint:'#9ca3af',
  accent:'#2563eb', accentBg:'#eff6ff', accentBorder:'rgba(37,99,235,0.3)',
  green:'#16a34a', greenBg:'#f0fdf4',
  amber:'#d97706', amberBg:'#fffbeb',
  danger:'#dc2626', dangerBg:'#fef2f2',
}

// ── File pair ─────────────────────────────────────────────────────────────────
interface FilePair {
  id: string
  pdfFile:  File | null
  ocrFile:  File | null
  status:   'pending' | 'uploading' | 'done' | 'error'
  error?:   string
  sessionId?: string
}

function newPair(): FilePair {
  return { id: crypto.randomUUID(), pdfFile: null, ocrFile: null, status: 'pending' }
}

// ── File pair row ─────────────────────────────────────────────────────────────
function FilePairRow({ pair, index, onPdf, onOcr, onRemove, disabled }: {
  pair: FilePair; index: number
  onPdf: (f: File) => void; onOcr: (f: File) => void
  onRemove: () => void; disabled: boolean
}) {
  const onDropPdf = useCallback((fs: File[]) => { if (fs[0]) onPdf(fs[0]) }, [onPdf])
  const onDropOcr = useCallback((fs: File[]) => { if (fs[0]) onOcr(fs[0]) }, [onOcr])

  const { getRootProps: getPdfProps, getInputProps: getPdfIn, isDragActive: pdfDrag }
    = useDropzone({ onDrop: onDropPdf, accept: { 'application/pdf': ['.pdf'] }, maxFiles: 1, disabled })
  const { getRootProps: getOcrProps, getInputProps: getOcrIn, isDragActive: ocrDrag }
    = useDropzone({ onDrop: onDropOcr, accept: { 'application/json': ['.json'] }, maxFiles: 1, disabled })

  const borderColor = pair.status === 'error' ? T.danger
    : pair.status === 'done' ? T.green : T.border
  const bgColor = pair.status === 'error' ? T.dangerBg
    : pair.status === 'done' ? T.greenBg : T.surface

  return (
    <div style={{
      border:`1px solid ${borderColor}`, borderRadius:8, padding:'10px 12px',
      marginBottom:6, background:bgColor,
    }}>
      {/* Row header */}
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
        <div style={{
          width:20, height:20, borderRadius:'50%',
          background: pair.status === 'done' ? T.green
            : pair.status === 'error' ? T.danger
            : pair.status === 'uploading' ? T.accent : T.border,
          display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
        }}>
          {pair.status === 'done'     && <Check size={11} color="white"/>}
          {pair.status === 'error'    && <AlertCircle size={11} color="white"/>}
          {pair.status === 'pending'  && <Clock size={11} color={T.muted}/>}
          {pair.status === 'uploading' && (
            <div style={{ width:10, height:10, borderRadius:'50%',
              border:'2px solid white', borderTopColor:'transparent',
              animation:'spin 1s linear infinite' }}/>
          )}
        </div>
        <span style={{ fontSize:12, fontWeight:600, color:T.text }}>
          Document {index + 1}
        </span>
        {pair.error && (
          <span style={{ fontSize:10, color:T.danger, flex:1, marginLeft:4 }}>
            {pair.error}
          </span>
        )}
        {pair.sessionId && (
          <span style={{ fontSize:9, color:T.green, fontFamily:'monospace',
            marginLeft:'auto', padding:'1px 5px', background:T.greenBg, borderRadius:3 }}>
            {pair.sessionId.slice(0, 8)}
          </span>
        )}
        <button onClick={onRemove} disabled={disabled} style={{
          marginLeft: pair.sessionId ? 4 : 'auto',
          background:'none', border:'none', cursor: disabled ? 'not-allowed' : 'pointer',
          color:T.faint, padding:2, opacity: disabled ? 0.4 : 1,
        }}><Trash2 size={12}/></button>
      </div>

      {/* Drop zones */}
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:6 }}>
        <div {...getPdfProps()} style={{
          border:`1px dashed ${pair.pdfFile ? T.accent : pdfDrag ? T.accent : T.border2}`,
          borderRadius:6, padding:'8px 10px', cursor: disabled ? 'not-allowed' : 'pointer',
          background: pair.pdfFile ? T.accentBg : pdfDrag ? T.accentBg : T.bg,
          display:'flex', alignItems:'center', gap:8, minHeight:38,
        }}>
          <input {...getPdfIn()}/>
          <FileText size={14} color={pair.pdfFile ? T.accent : T.faint} style={{ flexShrink:0 }}/>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:11, color: pair.pdfFile ? T.text : T.faint,
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {pair.pdfFile ? pair.pdfFile.name : 'PDF file'}
            </div>
            {pair.pdfFile && (
              <div style={{ fontSize:9, color:T.muted }}>
                {(pair.pdfFile.size / 1024).toFixed(0)} KB
              </div>
            )}
          </div>
        </div>

        <div {...getOcrProps()} style={{
          border:`1px dashed ${pair.ocrFile ? T.accent : ocrDrag ? T.accent : T.border2}`,
          borderRadius:6, padding:'8px 10px', cursor: disabled ? 'not-allowed' : 'pointer',
          background: pair.ocrFile ? T.accentBg : ocrDrag ? T.accentBg : T.bg,
          display:'flex', alignItems:'center', gap:8, minHeight:38,
        }}>
          <input {...getOcrIn()}/>
          <FileJson size={14} color={pair.ocrFile ? T.accent : T.faint} style={{ flexShrink:0 }}/>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:11, color: pair.ocrFile ? T.text : T.faint,
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {pair.ocrFile ? pair.ocrFile.name : 'OCR JSON'}
            </div>
            {pair.ocrFile && (
              <div style={{ fontSize:9, color:T.muted }}>
                {(pair.ocrFile.size / 1024).toFixed(0)} KB
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Create custom document type modal ─────────────────────────────────────────
const COMMON_ENTITIES: DocumentEntity[] = [
  { id:'consumer_name',          name:'Consumer Name',          dataType:'String'   },
  { id:'consumer_first_name',    name:'Consumer First Name',    dataType:'String'   },
  { id:'consumer_last_name',     name:'Consumer Last Name',     dataType:'String'   },
  { id:'account_number',         name:'Account Number',         dataType:'String'   },
  { id:'account_number_last4',   name:'Account Number Last 4',  dataType:'String'   },
  { id:'payment_date',           name:'Payment Date',           dataType:'Date'     },
  { id:'payment_amount',         name:'Payment Amount',         dataType:'Currency' },
  { id:'statement_closing_date', name:'Statement Closing Date', dataType:'Date'     },
  { id:'balance',                name:'Balance',                dataType:'Currency' },
  { id:'credit_score',           name:'Credit Score',           dataType:'Integer'  },
]

const DATA_TYPES = ['String','Currency','Date','Integer','Person']

function CreateModal({ onSave, onClose }: {
  onSave: (dt: DocumentType) => void; onClose: () => void
}) {
  const [name, setName]         = useState('')
  const [entities, setEntities] = useState<DocumentEntity[]>([])
  const [customName, setCustomName] = useState('')
  const [customType, setCustomType] = useState('String')
  const [tab, setTab]           = useState<'common'|'custom'>('common')

  const toggleCommon = (e: DocumentEntity) =>
    setEntities(prev =>
      prev.find(x => x.id === e.id)
        ? prev.filter(x => x.id !== e.id)
        : [...prev, e]
    )

  const addCustom = () => {
    if (!customName.trim()) return
    const id = customName.toLowerCase().replace(/\s+/g,'_').replace(/[^a-z0-9_]/g,'')
    if (entities.find(e => e.id === id)) {
      toast.error('Entity already added')
      return
    }
    setEntities(prev => [...prev, { id, name: customName.trim(), dataType: customType }])
    setCustomName('')
  }

  const handleSave = () => {
    if (!name.trim()) { toast.error('Name required'); return }
    if (entities.length === 0) { toast.error('Add at least one entity'); return }
    const dt: DocumentType = {
      id:          name.toLowerCase().replace(/\s+/g,'_').replace(/[^a-z0-9_]/g,''),
      name:        name.trim(),
      mediaTypeIds:[],
      entities,
      custom:      true,
    }
    onSave(dt)
  }

  return (
    <div style={{
      position:'fixed', inset:0, background:'rgba(0,0,0,0.35)',
      display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000,
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background:T.surface, borderRadius:10, padding:24, width:520,
        maxHeight:'80vh', overflow:'auto',
        boxShadow:'0 4px 24px rgba(0,0,0,0.12)',
      }}>
        {/* Header */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
          <h2 style={{ fontSize:15, fontWeight:700, color:T.text, margin:0 }}>
            New document type
          </h2>
          <button onClick={onClose} style={{
            background:'none', border:'none', cursor:'pointer', color:T.muted, padding:2,
          }}><X size={16}/></button>
        </div>

        {/* Name */}
        <div style={{ marginBottom:14 }}>
          <label style={{ fontSize:11, fontWeight:600, color:T.muted,
            display:'block', marginBottom:4, textTransform:'uppercase', letterSpacing:'0.05em' }}>
            Name *
          </label>
          <input
            value={name} onChange={e => setName(e.target.value)}
            placeholder="e.g. Mortgage Statement"
            style={{ width:'100%', padding:'8px 10px', borderRadius:7,
              border:`1px solid ${T.border2}`, fontSize:13, color:T.text,
              outline:'none', boxSizing:'border-box' }}
          />
        </div>

        {/* Entities */}
        <div style={{ marginBottom:14 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8 }}>
            <label style={{ fontSize:11, fontWeight:600, color:T.muted,
              textTransform:'uppercase', letterSpacing:'0.05em' }}>
              Entities
            </label>
            <span style={{ fontSize:10, color:T.muted }}>{entities.length} selected</span>
          </div>

          {/* Tabs */}
          <div style={{ display:'flex', borderBottom:`1px solid ${T.border}`, marginBottom:10 }}>
            {(['common','custom'] as const).map(t => (
              <button key={t} onClick={() => setTab(t)} style={{
                padding:'6px 14px', fontSize:11, fontWeight:500,
                background:'none', border:'none', cursor:'pointer',
                color: tab===t ? T.accent : T.muted,
                borderBottom:`2px solid ${tab===t ? T.accent : 'transparent'}`,
              }}>
                {t === 'common' ? 'Common entities' : 'Custom entity'}
              </button>
            ))}
          </div>

          {tab === 'common' && (
            <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
              {COMMON_ENTITIES.map(e => {
                const sel = !!entities.find(x => x.id === e.id)
                const col = DATA_TYPE_COLORS[e.dataType] || DATA_TYPE_COLORS.String
                return (
                  <button key={e.id} onClick={() => toggleCommon(e)} style={{
                    padding:'4px 10px', borderRadius:5, fontSize:11, cursor:'pointer',
                    border:`1px solid ${sel ? col.color : T.border}`,
                    background: sel ? col.bg : T.surface,
                    color: sel ? col.color : T.muted,
                    fontWeight: sel ? 600 : 400, transition:'all 0.1s',
                  }}>
                    {sel && '✓ '}{e.name}
                  </button>
                )
              })}
            </div>
          )}

          {tab === 'custom' && (
            <div style={{ display:'flex', gap:6 }}>
              <input
                value={customName} onChange={e => setCustomName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addCustom()}
                placeholder="Entity name e.g. Loan ID"
                style={{ flex:1, padding:'7px 10px', borderRadius:6,
                  border:`1px solid ${T.border2}`, fontSize:12, outline:'none' }}
              />
              <select value={customType} onChange={e => setCustomType(e.target.value)}
                style={{ padding:'7px 9px', borderRadius:6,
                  border:`1px solid ${T.border2}`, fontSize:12, outline:'none', background:T.surface }}>
                {DATA_TYPES.map(dt => <option key={dt}>{dt}</option>)}
              </select>
              <button onClick={addCustom} style={{
                padding:'0 12px', borderRadius:6, border:'none',
                background:T.accent, color:'white', fontSize:12, cursor:'pointer', fontWeight:600,
              }}>Add</button>
            </div>
          )}
        </div>

        {/* Selected entity chips */}
        {entities.length > 0 && (
          <div style={{
            display:'flex', flexWrap:'wrap', gap:4, marginBottom:16,
            padding:'8px 10px', borderRadius:7, background:T.bg, border:`1px solid ${T.border}`,
          }}>
            {entities.map(e => {
              const col = DATA_TYPE_COLORS[e.dataType] || DATA_TYPE_COLORS.String
              return (
                <span key={e.id} style={{
                  display:'inline-flex', alignItems:'center', gap:4,
                  padding:'3px 8px', borderRadius:4, fontSize:11,
                  background:col.bg, color:col.color,
                  border:`1px solid ${col.color}30`,
                }}>
                  {e.name}
                  <button onClick={() => setEntities(p => p.filter(x => x.id !== e.id))} style={{
                    background:'none', border:'none', cursor:'pointer',
                    color:col.color, padding:0, lineHeight:1, fontSize:12,
                  }}>×</button>
                </span>
              )
            })}
          </div>
        )}

        {/* Actions */}
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={onClose} style={{
            flex:1, padding:'9px', borderRadius:7,
            border:`1px solid ${T.border}`, background:T.surface,
            color:T.muted, fontSize:13, cursor:'pointer',
          }}>Cancel</button>
          <button onClick={handleSave} style={{
            flex:2, padding:'9px', borderRadius:7, border:'none',
            background:T.accent, color:'white', fontSize:13, fontWeight:600, cursor:'pointer',
          }}>Save</button>
        </div>
      </div>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export function UploadPage({ onNext }: { onNext: () => void }) {
  const { setPreselect, setFiles, setSelectedEntities, setDocumentTypeId } = useStore()

  const [docTypes, setDocTypes]             = useState<DocumentType[]>([])
  const [selectedDocType, setSelectedDocType] = useState<DocumentType | null>(null)
  const [checkedEntities, setCheckedEntities] = useState<Set<string>>(new Set())
  const [pairs, setPairs]                   = useState<FilePair[]>([newPair()])
  const [showCreate, setShowCreate]         = useState(false)
  const [showAll, setShowAll]               = useState(false)
  const [processing, setProcessing]         = useState(false)

  useEffect(() => { setDocTypes(getAllDocumentTypes()) }, [])

  const selectDocType = (dt: DocumentType) => {
    if (selectedDocType?.id === dt.id) {
      setSelectedDocType(null)
      setCheckedEntities(new Set())
      setShowAll(false)
      return
    }
    setSelectedDocType(dt)
    setCheckedEntities(new Set(dt.entities.map(e => e.id)))
    setShowAll(false)
  }

  const toggleEntity = (id: string) =>
    setCheckedEntities(prev => {
      const n = new Set(prev)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })

  const updatePair = (id: string, patch: Partial<FilePair>) =>
    setPairs(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p))

  const handleSaveCustom = (dt: DocumentType) => {
    saveCustomDocumentType(dt)
    setDocTypes(getAllDocumentTypes())
    setShowCreate(false)
    selectDocType(dt)
    toast.success(`"${dt.name}" saved`)
  }

  const handleDeleteCustom = (id: string) => {
    deleteCustomDocumentType(id)
    setDocTypes(getAllDocumentTypes())
    if (selectedDocType?.id === id) {
      setSelectedDocType(null)
      setCheckedEntities(new Set())
    }
    toast.success('Deleted')
  }

  const readyPairs = pairs.filter(p => p.pdfFile && p.ocrFile)
  const canStart   = readyPairs.length > 0 && checkedEntities.size > 0 && !processing

  const handleStart = async () => {
    if (!canStart) return
    setProcessing(true)
    const entityList = Array.from(checkedEntities)

    readyPairs.forEach(p => updatePair(p.id, { status: 'uploading' }))
    try {
      const res = await preselectSession(
        readyPairs.map(p => ({ pdf: p.pdfFile!, ocr: p.ocrFile! })),
      )
      readyPairs.forEach(p => updatePair(p.id, { status: 'done', sessionId: res.session_id }))
      setPreselect(res)
      setDocumentTypeId(selectedDocType?.id ?? null)
      setFiles(
        readyPairs.map(p => p.pdfFile!.name).join(', '),
        readyPairs.map(p => p.ocrFile!.name).join(', '),
      )
      setSelectedEntities(entityList)
      onNext()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload failed'
      readyPairs.forEach(p => updatePair(p.id, { status: 'error', error: msg }))
      toast.error(msg)
    } finally {
      setProcessing(false)
    }
  }

  const allEntities   = selectedDocType?.entities ?? []
  const visibleEntities = showAll ? allEntities : allEntities.slice(0, 14)

  return (
    <Layout currentStep="upload">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <div style={{ fontFamily:'system-ui', padding:'24px 28px', maxWidth:1120, margin:'0 auto' }}>
        {/* Page header */}
        <div style={{ marginBottom:20 }}>
          <h1 style={{ fontSize:18, fontWeight:700, color:T.text, marginBottom:3 }}>
            New extraction session
          </h1>
          <p style={{ fontSize:12, color:T.muted }}>
            Select a document type, configure entities, then upload document files.
          </p>
        </div>

        <div style={{ display:'grid', gridTemplateColumns:'1fr 360px', gap:24, alignItems:'start' }}>

          {/* LEFT — Document type + entities */}
          <div>
            {/* Section label */}
            <div style={{
              display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10,
            }}>
              <span style={{
                fontSize:10, fontWeight:700, color:T.muted,
                textTransform:'uppercase', letterSpacing:'0.06em',
              }}>Document type</span>
              <button onClick={() => setShowCreate(true)} style={{
                display:'flex', alignItems:'center', gap:4, padding:'4px 10px',
                borderRadius:6, border:`1px solid ${T.border}`, background:T.surface,
                color:T.muted, fontSize:11, cursor:'pointer', fontWeight:500,
              }}>
                <Plus size={11}/> New type
              </button>
            </div>

            {/* Document type list — table-style rows */}
            <div style={{
              background:T.surface, border:`1px solid ${T.border}`,
              borderRadius:9, overflow:'hidden', marginBottom:16,
            }}>
              {docTypes.map((dt, i) => {
                const sel = selectedDocType?.id === dt.id
                return (
                  <div
                    key={dt.id}
                    onClick={() => selectDocType(dt)}
                    style={{
                      display:'flex', alignItems:'center', gap:10,
                      padding:'10px 14px', cursor:'pointer',
                      borderBottom: i < docTypes.length - 1 ? `1px solid ${T.border}` : 'none',
                      background: sel ? T.accentBg : 'transparent',
                      transition:'background 0.1s',
                    }}
                  >
                    {/* Checkbox */}
                    <div style={{
                      width:16, height:16, borderRadius:4, flexShrink:0,
                      border:`1.5px solid ${sel ? T.accent : T.border2}`,
                      background: sel ? T.accent : T.surface,
                      display:'flex', alignItems:'center', justifyContent:'center',
                    }}>
                      {sel && <Check size={10} color="white"/>}
                    </div>

                    {/* Name */}
                    <span style={{
                      fontSize:13, fontWeight: sel ? 600 : 400,
                      color: sel ? T.accent : T.text, flex:1,
                    }}>{dt.name}</span>

                    {/* Entity count */}
                    <span style={{
                      fontSize:10, color:T.muted, padding:'1px 6px',
                      borderRadius:3, background:T.bg,
                    }}>{dt.entities.length} entities</span>

                    {/* Custom badge + delete */}
                    {dt.custom && (
                      <>
                        <span style={{
                          fontSize:9, padding:'1px 5px', borderRadius:3,
                          background:T.amberBg, color:T.amber, fontWeight:600,
                        }}>Custom</span>
                        <button
                          onClick={e => { e.stopPropagation(); handleDeleteCustom(dt.id) }}
                          style={{ background:'none', border:'none', cursor:'pointer',
                            color:T.faint, padding:2 }}
                        ><Trash2 size={11}/></button>
                      </>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Entity selection */}
            {selectedDocType ? (
              <div style={{
                background:T.surface, border:`1px solid ${T.border}`,
                borderRadius:9, padding:14,
              }}>
                <div style={{
                  display:'flex', alignItems:'center', justifyContent:'space-between',
                  marginBottom:10,
                }}>
                  <span style={{
                    fontSize:10, fontWeight:700, color:T.muted,
                    textTransform:'uppercase', letterSpacing:'0.06em',
                  }}>
                    Entities to extract
                    <span style={{ marginLeft:6, fontWeight:400, color:T.faint }}>
                      ({checkedEntities.size} / {selectedDocType.entities.length} selected)
                    </span>
                  </span>
                  <div style={{ display:'flex', gap:5 }}>
                    <button
                      onClick={() => setCheckedEntities(new Set(selectedDocType.entities.map(e => e.id)))}
                      style={{
                        padding:'2px 8px', borderRadius:4, fontSize:10,
                        border:`1px solid ${T.border}`, background:T.surface,
                        color:T.muted, cursor:'pointer',
                      }}>Select all</button>
                    <button
                      onClick={() => setCheckedEntities(new Set())}
                      style={{
                        padding:'2px 8px', borderRadius:4, fontSize:10,
                        border:`1px solid ${T.border}`, background:T.surface,
                        color:T.muted, cursor:'pointer',
                      }}>Clear</button>
                  </div>
                </div>

                <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                  {visibleEntities.map(e => {
                    const sel = checkedEntities.has(e.id)
                    const col = DATA_TYPE_COLORS[e.dataType] || DATA_TYPE_COLORS.String
                    return (
                      <button key={e.id} onClick={() => toggleEntity(e.id)} style={{
                        display:'inline-flex', alignItems:'center', gap:4,
                        padding:'4px 10px', borderRadius:5, cursor:'pointer',
                        border:`1px solid ${sel ? col.color : T.border}`,
                        background: sel ? col.bg : T.surface,
                        color: sel ? col.color : T.muted,
                        fontSize:11, fontWeight: sel ? 600 : 400,
                        transition:'all 0.1s',
                      }}>
                        {sel && <Check size={9}/>}
                        {e.name}
                        <span style={{
                          fontSize:8, color: sel ? col.color : T.faint,
                          padding:'0 2px', borderRadius:2,
                          background: sel ? `${col.color}15` : T.bg,
                          fontWeight:700,
                        }}>{e.dataType.slice(0,3).toUpperCase()}</span>
                      </button>
                    )
                  })}
                </div>

                {allEntities.length > 14 && (
                  <button onClick={() => setShowAll(s => !s)} style={{
                    marginTop:8, background:'none', border:'none', cursor:'pointer',
                    color:T.accent, fontSize:10, display:'flex', alignItems:'center', gap:3, padding:0,
                  }}>
                    {showAll
                      ? <><ChevronUp size={11}/> Show less</>
                      : <><ChevronDown size={11}/> Show all {allEntities.length} entities</>}
                  </button>
                )}
              </div>
            ) : (
              <div style={{
                background:T.surface, border:`1px dashed ${T.border2}`,
                borderRadius:9, padding:'20px 14px', textAlign:'center', color:T.faint, fontSize:12,
              }}>
                Select a document type to configure entities
              </div>
            )}
          </div>

          {/* RIGHT — Files + start */}
          <div>
            <div style={{
              display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10,
            }}>
              <span style={{
                fontSize:10, fontWeight:700, color:T.muted,
                textTransform:'uppercase', letterSpacing:'0.06em',
              }}>
                Documents
                {readyPairs.length > 0 && (
                  <span style={{ marginLeft:6, fontWeight:400, color:T.faint }}>
                    ({readyPairs.length} ready)
                  </span>
                )}
              </span>
              <button onClick={() => setPairs(p => [...p, newPair()])}
                disabled={processing}
                style={{
                  display:'flex', alignItems:'center', gap:4, padding:'4px 10px',
                  borderRadius:6, border:`1px solid ${T.border}`, background:T.surface,
                  color:T.muted, fontSize:11, cursor: processing ? 'not-allowed' : 'pointer',
                  opacity: processing ? 0.5 : 1,
                }}>
                <Plus size={11}/> Add document
              </button>
            </div>

            <div style={{ maxHeight:440, overflowY:'auto', paddingRight:2, marginBottom:10 }}>
              {pairs.map((pair, i) => (
                <FilePairRow
                  key={pair.id} pair={pair} index={i}
                  disabled={processing}
                  onPdf={f => updatePair(pair.id, { pdfFile: f })}
                  onOcr={f => updatePair(pair.id, { ocrFile: f })}
                  onRemove={() => {
                    if (pairs.length > 1) setPairs(p => p.filter(x => x.id !== pair.id))
                  }}
                />
              ))}
            </div>

            {/* Progress */}
            {processing && (
              <div style={{
                marginBottom:8, padding:'7px 12px', borderRadius:7,
                background:T.accentBg, border:`1px solid ${T.accentBorder}`,
                fontSize:11, color:T.accent, fontWeight:500,
              }}>
                Uploading {readyPairs.length} document{readyPairs.length === 1 ? '' : 's'}…
              </div>
            )}

            {/* Validation hints */}
            {!selectedDocType && (
              <div style={{
                marginBottom:8, padding:'6px 10px', borderRadius:6,
                background:'#f9fafb', border:`1px solid ${T.border}`,
                fontSize:10, color:T.muted,
              }}>
                ← Select a document type first
              </div>
            )}
            {selectedDocType && checkedEntities.size === 0 && (
              <div style={{
                marginBottom:8, padding:'6px 10px', borderRadius:6,
                background:T.amberBg, fontSize:10, color:T.amber,
              }}>
                Select at least one entity to extract
              </div>
            )}

            {/* Start button */}
            <button
              onClick={handleStart}
              disabled={!canStart}
              style={{
                width:'100%', padding:'11px', borderRadius:8, border:'none',
                background: canStart ? T.accent : '#cbd5e1',
                color:'white', fontSize:13, fontWeight:600,
                cursor: canStart ? 'pointer' : 'not-allowed',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6,
              }}
            >
              <Play size={13}/>
              {processing
                ? 'Uploading…'
                : readyPairs.length > 1
                ? `Upload ${readyPairs.length} documents`
                : 'Upload & continue to tagging'}
            </button>

            <p style={{ textAlign:'center', fontSize:10, color:T.faint, marginTop:6 }}>
              {readyPairs.length > 1
                ? 'One session — optional tagging per document on the next step'
                : 'Next step: optional tagging, then extraction'}
            </p>
          </div>
        </div>
      </div>

      {showCreate && (
        <CreateModal onSave={handleSaveCustom} onClose={() => setShowCreate(false)}/>
      )}
    </Layout>
  )
}

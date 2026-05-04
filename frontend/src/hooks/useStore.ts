import { create } from 'zustand'
import type {
  SessionStatus, Template, SessionStatusResponse,
  PreselectResponse, EntityAnnotation, GapAnalysis,
} from '../types'

interface AppStore {
  // Session
  sessionId: string | null
  status: SessionStatus
  retryCount: number
  validationScores: Record<string, number>
  newEntities: string[]
  gapAnalysis: GapAnalysis
  error: string | null

  // Pre-pipeline data (after /preselect)
  preselect: PreselectResponse | null

  /** Selected document type id from Upload step (optional metadata for backend) */
  documentTypeId: string | null

  // Files
  pdfFileName: string | null
  ocrFileName: string | null

  // Entity selection + tagging (per-document keys = doc_id)
  selectedEntities: string[]
  annotations: Record<string, EntityAnnotation>
  annotationsByDoc: Record<string, Record<string, EntityAnnotation>>

  // Final
  template: Template | null

  // Actions
  setPreselect: (p: PreselectResponse) => void
  setDocumentTypeId: (id: string | null) => void
  setSession:   (id: string) => void
  setStatus:    (s: SessionStatusResponse) => void
  setTemplate:  (t: Template) => void
  setFiles:     (pdf: string, ocr: string) => void
  setSelectedEntities: (e: string[]) => void
  setAnnotations: (a: Record<string, EntityAnnotation>) => void
  setAnnotationsByDoc: (a: Record<string, Record<string, EntityAnnotation>>) => void
  reset: () => void
}

const initial = {
  sessionId:        null,
  status:           'idle' as SessionStatus,
  retryCount:       0,
  validationScores: {},
  newEntities:      [],
  gapAnalysis:      {} as GapAnalysis,
  error:            null,
  preselect:        null,
  documentTypeId:   null as string | null,
  pdfFileName:      null,
  ocrFileName:      null,
  selectedEntities: [],
  annotations:      {},
  annotationsByDoc: {} as Record<string, Record<string, EntityAnnotation>>,
  template:         null,
}

export const useStore = create<AppStore>((set) => ({
  ...initial,

  setPreselect: (p) => set({ preselect: p, sessionId: p.session_id }),
  setDocumentTypeId: (id) => set({ documentTypeId: id }),
  setSession:   (id) => set({ sessionId: id }),
  setStatus: (s) => set({
    status:           s.status,
    retryCount:       s.retry_count,
    validationScores: s.validation_scores,
    newEntities:      s.new_entities,
    gapAnalysis:      s.gap_analysis ?? {},
    error:            s.error,
  }),
  setTemplate:  (t) => set({ template: t }),
  setFiles:     (pdf, ocr) => set({ pdfFileName: pdf, ocrFileName: ocr }),
  setSelectedEntities: (e) => set({ selectedEntities: e }),
  setAnnotations: (a) => set({ annotations: a }),
  setAnnotationsByDoc: (a) => set({ annotationsByDoc: a }),
  reset: () => set(initial),
}))

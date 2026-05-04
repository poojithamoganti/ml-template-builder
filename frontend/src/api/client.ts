import type {
  StartSessionResponse,
  SessionStatusResponse,
  Template,
  ResumePayload,
  ValidationDetailResponse,
  EntityAnnotation,
} from '../types'

const BASE = '/api/sessions'

async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(path, options)
  if (!res.ok) {
    const text = await res.text().catch(() => 'Unknown error')
    throw new Error(`${res.status}: ${text}`)
  }
  return res.json() as Promise<T>
}

// ── Step 1: upload one or more PDF + OCR pairs (same order) ─────────────────
export async function preselectSession(
  pairs: { pdf: File; ocr: File }[],
): Promise<import('../types').PreselectResponse> {
  if (!pairs.length) throw new Error('At least one PDF+OCR pair required')
  const form = new FormData()
  for (const p of pairs) {
    form.append('pdf_files', p.pdf)
    form.append('ocr_files', p.ocr)
  }
  return request(`${BASE}/preselect`, { method: 'POST', body: form })
}

export async function listSessionDocuments(sessionId: string): Promise<{
  session_id: string
  documents: { doc_id: string; page_count: number }[]
}> {
  return request(`${BASE}/${sessionId}/documents`)
}

// ── Step 2: submit per-document annotations + entities, kick off pipeline ─────
export async function startSession(
  sessionId: string,
  selectedEntities: string[],
  annotationsByDoc: Record<string, Record<string, EntityAnnotation>>,
  documentTypeId?: string,
): Promise<StartSessionResponse> {
  const body: Record<string, unknown> = {
    session_id:         sessionId,
    selected_entities:  selectedEntities,
    annotations_by_doc: annotationsByDoc,
  }
  if (documentTypeId) body.document_type_id = documentTypeId
  return request<StartSessionResponse>(`${BASE}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ── Poll session status ───────────────────────────────────────────────────────
export async function getStatus(
  sessionId: string,
): Promise<SessionStatusResponse> {
  return request<SessionStatusResponse>(`${BASE}/${sessionId}/status`)
}

// ── Resume after human review ─────────────────────────────────────────────────
export async function resumeSession(
  sessionId: string,
  payload: ResumePayload,
): Promise<{ session_id: string; status: string }> {
  return request(`${BASE}/${sessionId}/resume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

// ── Download final template ───────────────────────────────────────────────────
export async function getTemplate(sessionId: string): Promise<Template> {
  return request<Template>(`${BASE}/${sessionId}/template`)
}

// ── Annotation endpoints ──────────────────────────────────────────────────────

export async function renderPages(
  sessionId: string,
): Promise<{ status: string }> {
  return request(`${BASE}/${sessionId}/render-pages`, { method: 'POST' })
}

export async function getPageCount(
  sessionId: string,
  docId?: string,
): Promise<{ page_count: number; doc_id?: string | null }> {
  const q = docId ? `?doc_id=${encodeURIComponent(docId)}` : ''
  return request(`${BASE}/${sessionId}/pages/count${q}`)
}

export function getPageImageUrl(
  sessionId: string,
  pageIndex: number,
  docId = 'doc_0',
): string {
  return `${BASE}/${sessionId}/pages/${docId}/${pageIndex}`
}

export async function getAnnotations(
  sessionId: string,
  docId?: string,
): Promise<import('../types').AnnotationsResponse> {
  const q = docId ? `?doc_id=${encodeURIComponent(docId)}` : ''
  return request(`${BASE}/${sessionId}/annotations${q}`)
}

export interface PreviewRuleResponse {
  rule_id: string
  rule_type: string
  patterns_used: { name: string; regex: string | null; source: string; hit_count: number; side: string }[]
  value_matches: string[]
  key_matches: string[]
  value_annotations: Record<string, {
    rect: { x: number; y: number; w: number; h: number; points: string }
    match: string
    side: 'value'
    word_text: string
  }[]>
  key_annotations: Record<string, {
    rect: { x: number; y: number; w: number; h: number; points: string }
    match: string
    side: 'key'
    word_text: string
  }[]>
  score: {
    hit_count: number
    key_hit_count: number
    proximity: number
    specificity: number
    score: number
  }
}

export async function previewRule(
  sessionId: string,
  entity: string,
  ruleId: string,
  overrideRegex?: string,
  docId?: string,
): Promise<PreviewRuleResponse> {
  return request(`${BASE}/${sessionId}/preview-rule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entity,
      rule_id: ruleId,
      override_regex: overrideRegex,
      doc_id: docId,
    }),
  })
}

// ── Validation workflow ───────────────────────────────────────────────────────

export async function getValidationDetail(sessionId: string): Promise<ValidationDetailResponse> {
  return request(`${BASE}/${sessionId}/validation-detail`)
}

export async function setRuleAction(
  sessionId: string,
  entity: string,
  ruleId: string,
  action: 'approve' | 'reject' | 'override',
  regex?: string,
): Promise<{ ok: boolean }> {
  return request(`${BASE}/${sessionId}/rule-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity, rule_id: ruleId, action, regex }),
  })
}

export async function runFullTemplate(sessionId: string): Promise<{ ok: boolean }> {
  return request(`${BASE}/${sessionId}/run-full-template`, { method: 'POST' })
}

export async function setEntityApproval(
  sessionId: string,
  entity: string,
  decision: 'approved' | 'rejected' | 'pending',
): Promise<{ ok: boolean }> {
  return request(`${BASE}/${sessionId}/entity-approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity, decision }),
  })
}

export async function finalizeSession(sessionId: string): Promise<{ ok: boolean }> {
  return request(`${BASE}/${sessionId}/finalize`, { method: 'POST' })
}

/** Upload extra PDF + OCR for template QA (pages under doc_id cal_* — hidden from /documents). */
export async function uploadCalibrationDoc(
  sessionId: string,
  pdf: File,
  ocr: File,
): Promise<{ doc_id: string; page_count: number }> {
  const form = new FormData()
  form.append('pdf', pdf)
  form.append('ocr', ocr)
  return request(`${BASE}/${sessionId}/calibration-doc`, { method: 'POST', body: form })
}

export interface PreviewTemplateExtractResponse {
  doc_id: string
  page_count: number
  extraction_results: Record<string, unknown>
  annotations: import('../types').AnnotationsResponse
}

/** Run exported template JSON against a calibration doc's OCR; returns bbox annotations. */
export async function previewTemplateExtract(
  sessionId: string,
  docId: string,
  templateJson: Record<string, unknown>,
): Promise<PreviewTemplateExtractResponse> {
  return request(`${BASE}/${sessionId}/preview-template-extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc_id: docId, template_json: templateJson }),
  })
}

/** Persist edited template.json on the session checkpoint (optional before download). */
export async function saveSessionTemplateJson(
  sessionId: string,
  templateJson: Record<string, unknown>,
): Promise<{ ok: boolean }> {
  return request(`${BASE}/${sessionId}/template-json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ template_json: templateJson }),
  })
}

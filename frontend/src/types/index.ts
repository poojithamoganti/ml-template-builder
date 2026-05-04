// ── Session / pipeline types ──────────────────────────────────────────────────

export type SessionStatus =
  | 'idle'
  | 'running'
  | 'awaiting_human'
  | 'awaiting_validation'
  | 'done'
  | 'failed'

export interface SessionStatusResponse {
  session_id: string
  status: SessionStatus
  retry_count: number
  validation_scores: Record<string, number>
  new_entities: string[]
  gap_analysis: GapAnalysis
  error: string | null
}

export interface StartSessionResponse {
  session_id: string
  status: SessionStatus
}

// ── Template schema — matches Neo4j Cypher exactly ───────────────────────────

export interface InlinePattern {
  _id: string
  name: string
  pattern: string
  regexPattern: string | null
  type: string
  source: string
}

export interface NerMatchSetting {
  nerMatchSettingId: number
  nerMatchSettingType: string
  dataField: string | null
  matchSide: 'key' | 'value'
  stableId: string
  json: string
  patterns: InlinePattern[]
}

export interface NerRule {
  nerRuleId: number
  nerRuleType: string
  name: string
  connectionType: string
  direction: string
  stableId: string
  nerTemplateEntitySettingId: number
  nerTemplateId: number
  valueMatchSetting: NerMatchSetting | null
  keyMatchSetting: NerMatchSetting | null
  valueMatchSettingJson: string | null
  keyMatchSettingJson: string | null
}

export interface ExtractionResult {
  value_matches: string[]
  key_matches: string[]
}

export interface TemplateEntitySetting {
  nerTemplateEntitySettingId: number
  name: string
  nerTemplateId: number
  stableId: string
  validationScore: number
  nerRules: NerRule[]
  extractionResult: ExtractionResult
}

export interface TemplateMeta {
  session_id: string
  entity_count: number
  new_entities: string[]
  avg_validation_score: number
}

export interface Template {
  nerTemplateId: number
  name: string
  nerTemplateEntitySettings: TemplateEntitySetting[]
  _meta: TemplateMeta
}

// ── Human review types ────────────────────────────────────────────────────────

export interface HumanEdit {
  regexOverride?: string
  notes?: string
}

export interface ResumePayload {
  human_edits: Record<string, HumanEdit>
}

// ── Annotation tagging types (entity selection step) ────────────────────────

export interface OcrWord {
  id: string
  text: string
  rect: AnnotationRect
}

export interface DocumentPreselect {
  doc_id: string
  page_count: number
  pages_words: Record<string, OcrWord[]>
}

export interface PreselectResponse {
  session_id: string
  /** One entry per uploaded PDF+OCR pair */
  documents: DocumentPreselect[]
  /** First document (legacy) */
  page_count: number
  pages_words: Record<string, OcrWord[]>
  render_dpi: number
}

export type TagSide = 'key' | 'value'

export interface TaggedToken {
  page: number
  text: string
  rect: AnnotationRect
}

export interface EntityAnnotation {
  key:   TaggedToken[]
  value: TaggedToken[]
}

// ── Gap analysis (status response) ───────────────────────────────────────────

export interface EntityGap {
  source: 'kb' | 'generated' | 'hybrid'
  kb_pattern_count: number
  generated_pattern_count: number
  annotation_pattern_count: number
  kb_rule_count: number
  generated_rule_count: number
  kb_similar_to: string | null
  annotation_used: boolean
  is_new_entity: boolean
}

export type GapAnalysis = Record<string, EntityGap>

export interface AnnotationColor {
  stroke: string
  fill: string
}

export interface AnnotationRect {
  x: number
  y: number
  w: number
  h: number
  points: string   // SVG polygon points string
}

export interface Annotation {
  entity: string
  match: string
  side: 'value' | 'key'
  color: AnnotationColor
  rect: AnnotationRect
  word_text: string
}

export interface AnnotationsResponse {
  render_dpi: number
  pages: Record<string, Annotation[]>   // key = page index string "0","1",...
}

// ── Validation workflow types ───────────────────────────────────────────────

export type RuleAction = 'approve' | 'reject' | 'override'
export type EntityApproval = 'approved' | 'rejected' | 'pending'

export interface PatternDetail {
  id: string
  name: string
  type: string
  regex: string | null
  string: string | null
  source: string
}

export interface ValidationRule {
  id: string
  name: string
  ruleType: string          // 'key_value' | 'value_only' | 'key_only'
  source: string
  valuePatterns: PatternDetail[]
  keyPatterns: PatternDetail[]
  valuePatternCount: number
  keyPatternCount: number
  action: RuleAction
  overrideRegex?: string
  // Scoring
  hitCount: number
  keyHitCount: number
  score: number
  proximity: number
  specificity: number
  isBest: boolean
  /** Pipeline + LLM pre-screen (top rules only); omitted if not screened */
  llmVerdict?: 'correct' | 'incorrect' | 'uncertain' | null
  llmReason?: string | null
  llmScreened?: boolean
  /** When false, rule is hidden unless “Show model-approved” is on */
  needsHumanReview?: boolean
}

export interface ValidationEntity extends EntityGap {
  kb_patterns: PatternRow[]
  generated_patterns: PatternRow[]
  annotation_patterns: PatternRow[]
  rules: ValidationRule[]
  template_run: {
    extracted_values?: string[]
    key_matches?: string[]
    status?: string
    message?: string
  }
  approval: EntityApproval
}

export interface ValidationDetailResponse {
  entities: Record<string, ValidationEntity>
  selected_entities: string[]
  /** complete | partial | skipped | error — from rule LLM pre-screen node */
  llm_screening_status?: string | null
}

export interface PatternRow {
  id: string
  name: string
  type: string
  regex: string | null
  string: string | null
  source: string
}

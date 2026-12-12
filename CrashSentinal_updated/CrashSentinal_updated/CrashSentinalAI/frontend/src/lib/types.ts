export type RunStatus = "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED";
export type ActionOutcome = "COMPLETED" | "SKIPPED" | "FAILED" | "RETRYING";
export type PlannerMode = "deterministic" | "llm";
export type SelectionSource =
  | "DETERMINISTIC_SEQUENCE"
  | "LLM_STRUCTURED_OUTPUT"
  | "LLM_REPLAN_PREREQUISITE"
  | "DETERMINISTIC_FALLBACK";

export type PartyRole = "DRIVER_A" | "DRIVER_B" | "WITNESS" | "UNKNOWN";
export type KnownParty = "DRIVER_A" | "DRIVER_B";
export type SkidOwner = "VEHICLE_A" | "VEHICLE_B";
export type VehicleLabel = "vehicle_a" | "vehicle_b" | "scene";

export type ZoneName =
  | "front_bumper"
  | "rear_bumper"
  | "left_front"
  | "right_front"
  | "left_door"
  | "right_door"
  | "left_rear"
  | "right_rear"
  | "roof"
  | "unclear";

export type DamageZone = ZoneName | "none_visible";
export type DamageSeverity = "none" | "minor" | "moderate" | "severe" | "unclear";
export type DamageMatch = "FULL" | "PARTIAL" | "MISMATCH";

export type SpeedReference = "BEFORE_BRAKING" | "AT_IMPACT" | "UNSPECIFIED";
export type SpeedUnitStated = "kmh" | "mph" | "unstated";
export type BrakeUnitStated = "m" | "ft" | "unstated";
export type SourceLanguage = "en" | "te" | "hi";
export type ExtractionStatus = "COMPLETED" | "FAILED";

export type RouteDecision =
  | "ROUTE_TO_SIU_ADJUSTER"
  | "STANDARD_ADJUSTER_REVIEW"
  | "RECOMMEND_FAST_TRACK_SETTLEMENT_REVIEW";

export type KnownIndicatorId =
  | "POLICY_NEW"
  | "PRIOR_REAR_END_CLAIMS"
  | "ABRUPT_STOP_NO_HAZARD"
  | "PRE_EXISTING_DAMAGE";

export type ReviewDecision = "CONFIRMED" | "REJECTED" | "UNRESOLVED";

export interface ApiErrorPayload {
  error_code: string;
  message: string;
}

export interface DemoCaseInfo {
  case_id: string;
  title: string;
  has_run: boolean;
  data_origin?: string;
  db_id?: number;
  location_text?: string;
  accident_type?: string;
  road_condition?: string;
  road_type?: string | null;
  weather?: string | null;
  pipeline_stage?: string;
  evidence_count?: number;
  vehicle_a_model?: string;
  vehicle_b_model?: string;
  occurred_at?: string | null;
}

export interface UploadedFileMeta {
  field: string;
  file: string;
  sha256: string;
  mime_type: string;
  size_bytes: number;
}

export interface CreatedDemoCaseResponse {
  case_id: string;
  title: string;
  data_origin: "USER_SUPPLIED";
  road_condition: "dry" | "wet";
  has_run: boolean;
  uploaded_files: UploadedFileMeta[];
}

export interface StartRunResponse {
  run_id: string;
  status: RunStatus;
  planner_mode?: PlannerMode;
  mode_label?: string;
}

export interface ResumeMeasurementRequest {
  skid_length_m: number;
  skid_owner?: SkidOwner;
  planner_mode?: PlannerMode;
}

export interface ReviewRequest {
  party: KnownParty;
  indicator_id: KnownIndicatorId;
  decision: ReviewDecision;
  reason: string;
  reviewer?: string;
}

export interface ExportReportResponse {
  report_id: string;
  download_url: string;
  sha256: string;
  numbers_verified: boolean;
  screenshots_included?: number;
}

export interface CasePhotoRef {
  file: string;
  vehicle_label: VehicleLabel;
  image_id?: string;
  evidence_id?: number;
  sha256?: string;
}

export interface InsurerRecordInput {
  policy_days_before_incident?: number;
  prior_rear_end_claims_24m?: number;
}

export interface DashcamEventInput {
  party: string;
  event: string;
  confirmed_by?: string;
}

export interface CaseInput {
  case_id: string;
  data_origin?: string;
  road_condition?: string;
  measurements?: {
    skid_length_m?: number | null;
    skid_owner?: SkidOwner | string | null;
  };
  evidence?: {
    fir_text_file?: string;
    photos?: CasePhotoRef[];
  };
  insurer_records?: Record<string, InsurerRecordInput>;
  dashcam_events?: DashcamEventInput[];
}

export type EvidenceStatus =
  | "EXTRACTED"
  | "OBSERVED"
  | "MEASURED"
  | "CALCULATED"
  | "HUMAN_VERIFIED"
  | "UNAVAILABLE";

export type EvidenceType =
  | "FIR_STATEMENT"
  | "VEHICLE_PHOTO"
  | "SCENE_MEASUREMENT"
  | "PHYSICS_CALCULATION"
  | "INSURER_RECORD"
  | "DASHCAM_EVENT"
  | "HUMAN_REVIEW_DECISION";

export type FactNature =
  | "DRIVER_ALLEGATION"
  | "AI_OBSERVATION_UNVERIFIED"
  | "PHYSICAL_MEASUREMENT"
  | "DETERMINISTIC_CALCULATION"
  | "EXTERNAL_RECORD"
  | "HUMAN_VERIFIED_FACT"
  | "UNAVAILABLE";

export interface EvidenceSourceLocation {
  page_number?: number | null;
  quotation?: string | null;
  image_id?: string | null;
  observation_summary?: string | null;
  measurement_id?: string | null;
  input_source?: string | null;
  record_id?: string | null;
}

export interface EvidenceRecord {
  evidence_id: string;
  source_file: string;
  evidence_type: EvidenceType;
  attribution: string;
  attribution_role: "PARTY" | "VEHICLE" | "SCENE" | "UNATTRIBUTED";
  fact_nature: FactNature;
  source_location: EvidenceSourceLocation;
  evidence_status: EvidenceStatus;
  verification_status: string;
  timestamp?: string | null;
  record_version?: string | null;
  source_sha256?: string | null;
  summary?: string;
}

export interface PersonStatement {
  party: PartyRole;
  claimed_speed_kmh: number | null;
  speed_unit_stated: SpeedUnitStated;
  speed_reference: SpeedReference;
  brake_point_m: number | null;
  brake_unit_stated: BrakeUnitStated;
  signal_claim: string | null;
  own_vehicle_zone: ZoneName | null;
  other_vehicle_zone: ZoneName | null;
  own_vehicle_zone_text: string | null;
  other_vehicle_zone_text: string | null;
  source_quote: string;
  source_language: SourceLanguage;
  quote_verified: boolean;
  evidence_id?: string | null;
  source_file?: string | null;
  page_number?: number | null;
  fact_nature?: "DRIVER_ALLEGATION";
  evidence_status?: "EXTRACTED";
}

export interface DocumentResult {
  statements: PersonStatement[];
  extraction_status: ExtractionStatus;
  ambiguity_notes: string[];
  cached: boolean;
}

export interface VisionObservation {
  damage_zone: DamageZone;
  additional_zones: ZoneName[];
  severity: DamageSeverity;
  description: string;
  status_label: "OBSERVED";
  verification_status: "UNVERIFIED";
  model_confidence: number | null;
  image_id: string;
  vehicle_label: VehicleLabel;
  evidence_id?: string | null;
  source_file?: string | null;
  evidence_status?: "OBSERVED";
  timestamp?: string | null;
}

export interface FrictionRange {
  low: number;
  nominal: number;
  high: number;
}

export interface SpeedRangeKmh {
  low: number;
  nominal: number;
  high: number;
}

export interface MeasurementMetadata {
  measurement_id: string;
  skid_distance: number | null;
  unit: string;
  vehicle_attribution: string | null;
  measurement_source: string;
  measurement_method: string;
  verification_status: string;
}

export type PhysicsNotRunReason =
  | "MISSING_MEASUREMENT"
  | "SKID_OWNER_UNCONFIRMED"
  | "MISSING_ROAD_CONDITION"
  | "UNSUPPORTED_ROAD_CONDITION"
  | "INVALID_MEASUREMENT";

export interface SkidToSpeedResult {
  check_type: "SKID_TO_SPEED";
  status: "COMPLETED" | "NOT_RUN";
  reason: PhysicsNotRunReason | null;
  formula?: string;
  input_values?: Record<string, unknown>;
  measurement_metadata?: MeasurementMetadata | null;
  unit_conversions?: string[];
  vehicle_attributed: string | null;
  skid_distance_m: number | null;
  road_condition?: string | null;
  friction_range: FrictionRange | null;
  friction_source?: "MEASURED" | "ASSUMED" | "UNAVAILABLE";
  friction_is_assumed?: boolean;
  speed_range_kmh: SpeedRangeKmh | null;
  speed_reference: "START_OF_MEASURED_SKID";
  status_label: "CALCULATED" | "NOT_RUN";
  assumptions: string[];
  limitations: string[];
  human_verification_required: boolean;
  evidence_ids?: string[];
}

export interface RoutingResult {
  route: RouteDecision;
  reason_codes: string[];
  human_review_required: true;
  final_claim_decision: null;
}

export interface Finding {
  finding_id: string;
  party: string;
  kind: "SPEED_CONFLICT" | "SPEED_CONSISTENT" | "UNKNOWN";
  verdict: "BELOW_RANGE" | "WITHIN_RANGE" | "ABOVE_RANGE" | "UNKNOWN";
  is_conflict: boolean;
  reason: string | null;
  claimed_speed_kmh: number | null;
  calculated_range_kmh: SpeedRangeKmh | null;
  source_references: string[];
  evidence_ids?: string[];
  summary: string;
}

export interface DamageMatchRecord {
  vehicle_label: VehicleLabel;
  party: string;
  fir_zone: string | null;
  vision_zone: string | null;
  match: DamageMatch | "UNKNOWN";
  status: "COMPLETED" | "UNKNOWN";
  reason: string | null;
  review_flag: string | null;
  evidence_ids?: string[];
}

export interface EvaluatedIndicator {
  id: string;
  weight: number;
  source: string;
  reason: string;
  evidence_ids?: string[];
}

export interface RiskScoreResult {
  party: string;
  score: number;
  score_type: "RISK_INDICATOR_NOT_PROBABILITY";
  included: EvaluatedIndicator[];
  excluded: EvaluatedIndicator[];
  rule_version: string;
}

export interface EvidenceGap {
  gap_id: string;
  category: string;
  description: string;
  party_or_vehicle: string | null;
  evidence_ids?: string[];
}

export interface DraftedRequest {
  gap_id: string;
  recipient: string;
  text: string;
}

export interface TraceEntry {
  step: number;
  node: string;
  action: string;
  reason: string;
  planner_note: string | null;
  status: string;
  outcome?: ActionOutcome | null;
  attempt?: number;
  execution_mode?: PlannerMode | null;
  mode_label?: string | null;
  selection_source?: SelectionSource | null;
  state_summary?: Record<string, unknown> | null;
  planner_explanation?: string | null;
  proposed_action?: string | null;
  validation_passed?: boolean | null;
  rejected_action?: string | null;
  rejection_reason?: string | null;
  replan_reason?: string | null;
  retry_reason?: string | null;
  tool_ok?: boolean | null;
  tool_status_label?: string | null;
  tool_error?: string | null;
  tool_result_summary?: string | null;
  next_action?: string | null;
  next_action_reason?: string | null;
  timestamp: string;
}

export interface MeasurementAuditEntry {
  actor: string;
  action: "ADD_MEASUREMENT";
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  timestamp: string;
}

export interface ReviewAuditEntry {
  actor: string;
  role: "reviewer";
  action: "REVIEW_INDICATOR";
  party: KnownParty;
  indicator_id: string;
  before: {
    status?: string;
    score?: number;
    route?: string | null;
  };
  after: {
    status?: string;
    score?: number;
    route?: string | null;
  };
  reason: string;
  rule_version: string;
  timestamp: string;
}

export type AuditEntry = MeasurementAuditEntry | ReviewAuditEntry;

export interface AgentRun {
  run_id: string | null;
  status: RunStatus;
  pipeline_stage?: string;
  error: string | null;
  case_id: string;
  planner_mode?: PlannerMode;
  mode_label?: string;
  case_input?: CaseInput;
  facts?: DocumentResult | null;
  observations: VisionObservation[];
  physics?: SkidToSpeedResult | null;
  route: RoutingResult | null;
  findings: Finding[];
  damage_matches: DamageMatchRecord[];
  review_flags: string[];
  risk: Record<string, RiskScoreResult>;
  scores?: Record<string, RiskScoreResult>;
  gaps: EvidenceGap[];
  drafted_requests: DraftedRequest[];
  evidence_records?: EvidenceRecord[];
  completed_actions: string[];
  skipped_actions?: string[];
  failed_actions: string[];
  action_outcomes?: Record<string, ActionOutcome>;
  critic_issues?: string[];
  trace: TraceEntry[];
  narration?: NarrationRecord | null;
  review_history?: AuditEntry[];
  needs_human_attention: boolean;
  human_review_required: boolean;
  final_claim_decision: null;
}

export function getRunRisks(run: AgentRun | null | undefined): Record<string, RiskScoreResult> {
  if (!run) return {};
  if (run.scores && Object.keys(run.scores).length > 0) {
    return run.scores;
  }
  return run.risk ?? {};
}

export type EvaluationCategoryName =
  | "DOCUMENT_EXTRACTION"
  | "VISION_ANALYSIS"
  | "PHYSICS"
  | "EVIDENCE_ENGINE"
  | "AGENT"
  | "RISK_AND_ROUTING"
  | "REPORT";

export type MeasurementType = "MODEL_ACCURACY" | "DETERMINISTIC_CHECK";

export interface CaseCheckOutcome {
  case_id: string;
  passed: boolean;
  check_kind: "MODEL_BENCHMARK" | "DETERMINISTIC_CHECK";
  expected: string;
  actual: string;
  error_category?: string | null;
  details?: string;
}

export interface MetricAccuracy {
  name: string;
  hits: number;
  total: number;
  rate_pct: number;
  kind: "MODEL_ACCURACY" | "DETERMINISTIC_PASS_RATE";
}

export interface CategoryEvaluationResult {
  category: EvaluationCategoryName;
  title: string;
  measurement_type: MeasurementType;
  total_cases: number;
  passed_cases: number;
  failed_cases: number;
  primary_rate_pct: number | null;
  sub_metrics: MetricAccuracy[];
  error_categories: Record<string, number>;
  cases: CaseCheckOutcome[];
  notes: string[];
}

export interface ErrorCategorySummary {
  code: string;
  category: string;
  count: number;
  description: string;
}

export interface DatasetComposition {
  fir_sample_count: number;
  fir_languages: Record<string, number>;
  vision_sample_count: number;
  vision_unclear_count: number;
  case_fixtures: string[];
  ground_truth_files: string[];
}

export type NarrationStatus = "PENDING" | "COMPLETED" | "FAILED" | "SKIPPED";

export interface NarrationRecord {
  case_id: string;
  run_id?: string | null;
  status: NarrationStatus;
  voice: string;
  rate: string;
  script: string;
  script_sha256?: string | null;
  audio_file?: string | null;
  audio_url?: string | null;
  mime_type?: string;
  duration_seconds?: number | null;
  size_bytes?: number | null;
  generated_at?: string | null;
  error?: string | null;
  attempts: number;
}

export interface EvaluationReport {
  generated_at: string;
  evaluation_mode: string;
  total_cases: number;
  passed_cases: number;
  failed_cases: number;
  model_benchmark_cases: number;
  model_benchmark_passed: number;
  deterministic_check_cases: number;
  deterministic_check_passed: number;
  dataset_composition: DatasetComposition;
  categories: CategoryEvaluationResult[];
  error_categories: ErrorCategorySummary[];
  known_limitations: string[];
  separation_notice: string;
}

export type VehicleModelChoice = "toyota_fortuner" | "mercedes_gls_580";

export interface DbEvidenceFile {
  id: number;
  case_id: number;
  kind: "image" | "document" | string;
  label: "vehicle_a" | "vehicle_b" | "scene" | "document" | string;
  storage_key: string;
  sha256: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
}

export interface DbCaseDetail {
  id: number;
  case_number: string;
  accident_type: string;
  location_text: string;
  road_condition: string;
  status: string;
  data_origin: string;
  accident_description?: string | null;
  occurred_at?: string | null;
  road_type?: string | null;
  weather?: string | null;
  vehicle_a_model: string;
  vehicle_b_model: string;
  skid_length_m?: number | null;
  skid_owner?: string | null;
  pipeline_stage: string;
  created_at: string;
  evidence_files: DbEvidenceFile[];
}

export interface DbCaseCreatePayload {
  accident_type: string;
  location_text: string;
  road_condition: string;
  status?: string;
  data_origin?: "SYNTHETIC" | "USER_UPLOADED" | "USER_SUPPLIED";
  accident_description?: string | null;
  occurred_at?: string | null;
  road_type?: string | null;
  weather?: string | null;
  vehicle_a_model: VehicleModelChoice;
  vehicle_b_model: VehicleModelChoice;
  skid_length_m?: number | null;
  skid_owner?: "VEHICLE_A" | "VEHICLE_B" | null;
}

export interface DbCaseUpdatePayload {
  accident_type?: string;
  location_text?: string;
  road_condition?: string;
  status?: string;
  accident_description?: string | null;
  occurred_at?: string | null;
  road_type?: string | null;
  weather?: string | null;
  vehicle_a_model?: VehicleModelChoice;
  vehicle_b_model?: VehicleModelChoice;
  skid_length_m?: number | null;
  skid_owner?: "VEHICLE_A" | "VEHICLE_B" | null;
}

export interface ReportSummaryItem {
  report_id: string;
  case_id: string;
  download_url: string;
  size_bytes: number;
  created_at_iso: string;
}

export interface ReconstructionSummaryPayload {
  schema_version: string;
  reconstruction_id?: string;
  case_id: string;
  run_id: string | null;
  pipeline_stage: string;
  reconstruction_status: "READY" | "ILLUSTRATIVE_ONLY" | "INSUFFICIENT_DATA";
  is_illustrative_only: boolean;
  default_duration_s?: number;
  road_scene: {
    road_id: { value: string | null; provenance: string };
    road_type: { value: string | null; provenance: string };
    surface_condition: { value: string | null; provenance: string };
    weather: { value: string | null; provenance: string };
    location_label: { value: string | null; provenance: string };
  };
  collision: {
    impact_type: { value: string | null; provenance: string };
    impact_angle_deg: { value: number | null; provenance: string };
    skid_length_m: { value: number | null; provenance: string };
  };
  vehicles: Array<{
    vehicle_id: string;
    model: string;
    display_name: string;
    damage_observations: Array<{
      image_id: string;
      damage_zone: string;
      additional_zones: string[];
      severity: string;
      description: string;
      vehicle_view: string;
      provenance: string;
    }>;
  }>;
  scenario_candidates?: Array<{
    scenario_id: string;
    scenario_type: string;
    title: string;
    summary: string;
    support_level: string;
  }>;
  quality_assessment?: {
    support_level: string;
    image_quality_summary: string;
    vehicle_identification_status: string;
    cross_image_consistency: string;
    description_consistency: string;
    measurement_availability: string;
    evidence_supported_findings: string[];
    uncertain_findings: string[];
    missing_information: string[];
    conflicts: string[];
    limitations: string[];
  } | null;
  conflicts?: string[];
  assumptions: string[];
  limitations: string[];
}

export type ProvenanceCategory =
  | 'USER_PROVIDED'
  | 'MEASURED'
  | 'AI_OBSERVED'
  | 'CALCULATED'
  | 'ASSUMED'
  | 'UNKNOWN';

export type ReconstructionStatus = 'READY' | 'ILLUSTRATIVE_ONLY' | 'INSUFFICIENT_DATA';

export type EvidenceSupportLevel =
  | 'HIGH EVIDENCE SUPPORT'
  | 'MODERATE EVIDENCE SUPPORT'
  | 'LIMITED EVIDENCE SUPPORT'
  | 'INSUFFICIENT EVIDENCE';

export type PipelineStage =
  | 'CREATED'
  | 'UPLOADING'
  | 'EVIDENCE_READY'
  | 'ANALYZING'
  | 'INVESTIGATING'
  | 'RECONSTRUCTION_READY'
  | 'NEEDS_REVIEW'
  | 'COMPLETED'
  | 'FAILED';

export type VehicleModelChoice = 'toyota_fortuner' | 'mercedes_gls_580';

export interface ProvenanceValue<T> {
  value: T | null;
  unit: string | null;
  provenance: ProvenanceCategory;
  source: string;
  confidence: number | null;
  explanation: string;
  evidence_ref: string | null;
  eligible_for_physics: boolean;
}

export interface DamageAttachmentSpec {
  zone: string;
  center_m: [number, number, number];
  normal_m: [number, number, number];
  extents_m: [number, number, number];
  crush_depth_m: number;
  target_meshes: string[];
  provenance: ProvenanceCategory;
}

export interface StructuredEvidenceObservation {
  observation_id: string;
  case_id: string;
  vehicle_id: 'vehicle_a' | 'vehicle_b' | 'scene';
  source_image_id: string;
  supporting_image_ids: string[];
  vehicle_component: string;
  damage_region: string;
  damage_type: string;
  damage_direction: string;
  estimated_severity: 'MINOR' | 'MODERATE' | 'SEVERE' | 'NONE' | 'UNKNOWN';
  confidence_level: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNCERTAIN' | 'UNKNOWN';
  provenance: ProvenanceCategory;
  uncertainty: string;
  supporting_description: string;
}

export interface DamageObservationRef {
  observation_id?: string | null;
  image_id: string;
  supporting_image_ids?: string[];
  evidence_url: string | null;
  damage_zone: string;
  additional_zones: string[];
  severity: string;
  description: string;
  vehicle_view?: string;
  observed_vehicle_type?: string;
  observed_make_model?: string | null;
  observed_color?: string | null;
  image_quality?: string;
  damage_direction?: string;
  damage_types?: string[];
  damaged_components?: string[];
  visibility_limitations?: string[];
  evidence_limitations?: string[];
  has_glass_damage?: boolean;
  has_light_damage?: boolean;
  paint_transfer_color?: string | null;
  attachments?: DamageAttachmentSpec[];
  confidence: number | null;
  provenance: ProvenanceCategory;
  verification_status: string;
  fir_match_status: string | null;
}

export interface LaneMotionAnchor {
  road_id: string;
  lane_index: number;
  t_initial: number;
  t_collision: number;
  t_final: number;
  lateral_offset_m: number;
  yaw_offset_rad: number;
  start_dist_m?: number;
  collision_dist_m?: number;
  final_dist_m?: number;
  approach_mode?: 'along_lane' | 'crossing_road' | 'lane_change' | 'stationary';
  initial_speed_mps?: number;
  impact_speed_mps?: number;
  post_impact_speed_mps?: number;
  post_yaw_drift_rad?: number;
  post_lateral_drift_m?: number;
  speed_provenance?: ProvenanceCategory;
  provenance: ProvenanceCategory;
}

export interface VehicleTransformSpec {
  position_m: number[];
  rotation_rad: number[];
  provenance: ProvenanceCategory;
}

export interface VehicleReconstructionSpec {
  vehicle_id: 'vehicle_a' | 'vehicle_b';
  party: 'DRIVER_A' | 'DRIVER_B';
  model: VehicleModelChoice;
  asset_reference?: string;
  display_name: string;
  dimensions_m: Record<string, ProvenanceValue<number>>;
  mass_kg: ProvenanceValue<number>;
  travel_direction: ProvenanceValue<string>;
  speed_pre_braking_kmh: ProvenanceValue<Record<string, number>>;
  speed_claimed_kmh: ProvenanceValue<number>;
  speed_at_impact_kmh: ProvenanceValue<number>;
  initial_transform?: VehicleTransformSpec;
  final_transform?: VehicleTransformSpec;
  motion_anchor: LaneMotionAnchor;
  damage_observations: DamageObservationRef[];
  evidence_references?: string[];
}

export interface CollisionPhysicsSummary {
  timestep_s: number;
  restitution: number;
  friction_mu_used: number;
  delta_v_a_mps: number;
  delta_v_b_mps: number;
  impact_point_local_offset_m: number[];
  is_illustrative: boolean;
  provenance: ProvenanceCategory;
}

export interface CollisionSpec {
  impact_type: ProvenanceValue<string>;
  road_id: string;
  collision_t: number;
  impact_angle_deg: ProvenanceValue<number>;
  relative_direction: ProvenanceValue<string>;
  skid_length_m: ProvenanceValue<number>;
  skid_owner: ProvenanceValue<string>;
  friction_mu: ProvenanceValue<Record<string, number>>;
  physics_simulation?: CollisionPhysicsSummary;
}

export type TimelinePhaseName =
  | 'INITIAL_SCENE'
  | 'PRE_IMPACT'
  | 'COLLISION'
  | 'POST_IMPACT'
  | 'FINAL_POSITIONS'
  | 'DAMAGE_INSPECTION';

export interface TimelineStageSpec {
  stage_number: number;
  phase: TimelinePhaseName;
  label: string;
  t_start_s: number;
  t_end_s: number;
  description: string;
  provenance: ProvenanceCategory;
}

export interface EvidenceReferenceSpec {
  evidence_id: string;
  kind: string;
  label: string;
  url: string | null;
  sha256: string | null;
}

export interface CrossImageFinding {
  finding_id: string;
  vehicle_id: 'vehicle_a' | 'vehicle_b' | 'both' | 'scene';
  severity: 'INFO' | 'WARNING' | 'CONFLICT';
  summary: string;
  image_ids: string[];
}

export interface AccidentDescriptionAnalysis {
  raw_description: string | null;
  inferred_scenarios: string[];
  striker_vehicle: 'vehicle_a' | 'vehicle_b' | 'unknown';
  stationary_vehicle: 'vehicle_a' | 'vehicle_b' | 'none' | 'unknown';
  described_zones_a: string[];
  described_zones_b: string[];
  road_cues: string[];
  provenance: ProvenanceCategory;
}

export interface ScenarioCandidateSpec {
  scenario_id: string;
  scenario_type: string;
  title: string;
  summary: string;
  support_rank: number;
  support_level: 'PRIMARY' | 'ALTERNATIVE' | 'LIMITED';
  is_illustrative: boolean;
  supporting_observations: string[];
  conflicting_observations: string[];
  assumptions: string[];
  unknown_parameters: string[];
  evidence_references: string[];
  vehicles: VehicleReconstructionSpec[];
  collision: CollisionSpec;
}

export interface ReconstructionQualitySpec {
  support_level: EvidenceSupportLevel;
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
}

export interface ReconstructionPayload {
  schema_version: string;
  reconstruction_id?: string;
  reconstruction_version?: string;
  case_id: string;
  run_id: string | null;
  pipeline_stage: string;
  reconstruction_status: ReconstructionStatus;
  is_illustrative_only: boolean;
  coordinate_system: {
    unit: 'meters';
    up_axis: 'Y';
    forward_axis: 'Z';
  };
  coordinate_convention?: {
    position_unit: 'meters';
    rotation_unit: 'radians';
    up_axis: 'Y';
    forward_axis: 'Z';
    handedness: 'right_handed';
  };
  accident_description: ProvenanceValue<string>;
  occurred_at: ProvenanceValue<string>;
  road_scene: {
    road_id: ProvenanceValue<string>;
    road_type: ProvenanceValue<string>;
    lane_count: ProvenanceValue<number>;
    surface_condition: ProvenanceValue<string>;
    weather: ProvenanceValue<string>;
    location_label: ProvenanceValue<string>;
  };
  vehicles: VehicleReconstructionSpec[];
  collision: CollisionSpec;
  timeline: TimelineStageSpec[];
  default_duration_s?: number;
  supported_durations_s?: number[];
  evidence: EvidenceReferenceSpec[];
  evidence_observations?: StructuredEvidenceObservation[];
  cross_image_findings?: CrossImageFinding[];
  accident_description_analysis?: AccidentDescriptionAnalysis;
  scenario_candidates?: ScenarioCandidateSpec[];
  selected_scenario_id?: string;
  quality_assessment?: ReconstructionQualitySpec | null;
  conflicts?: string[];
  unknown_parameters?: string[];
  findings_summary: Array<Record<string, unknown>>;
  assumptions: string[];
  limitations: string[];
}

export type EvidenceLabel = 'vehicle_a' | 'vehicle_b' | 'scene' | 'document';

export interface CaseCreateInput {
  accident_type: string;
  location_text: string;
  road_condition: string;
  accident_description?: string | null;
  occurred_at?: string | null;
  road_type?: string | null;
  weather?: string | null;
  vehicle_a_model: VehicleModelChoice;
  vehicle_b_model: VehicleModelChoice;
  skid_length_m?: number | null;
  skid_owner?: 'VEHICLE_A' | 'VEHICLE_B' | null;
}

export interface EvidenceResponse {
  id: number;
  case_id: number;
  kind: 'image' | 'document' | string;
  label: EvidenceLabel;
  storage_key: string;
  sha256: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
}

export interface CaseDetail {
  id: number;
  case_number: string;
  accident_type: string;
  location_text: string;
  road_condition: string;
  status: string;
  data_origin: string;
  accident_description: string | null;
  occurred_at: string | null;
  road_type: string | null;
  weather: string | null;
  vehicle_a_model: string;
  vehicle_b_model: string;
  skid_length_m: number | null;
  skid_owner: string | null;
  pipeline_stage: string;
  created_at: string;
  evidence_files: EvidenceResponse[];
}

export interface DemoCaseInfo {
  case_id: string;
  title?: string;
  has_run?: boolean;
  has_existing_run?: boolean;
  existing_run_status?: string | null;
}

export interface AgentRunState {
  case_id: string;
  run_id: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | string;
  pipeline_stage: string;
  current_step?: string | null;
  trace?: Array<Record<string, unknown>>;
  errors?: string[];
}

export interface ScreenshotCapture {
  view_name: string;
  caption: string;
  data_url: string;
}

export interface ExportPdfResponse {
  case_id: string;
  run_id: string;
  pdf_filename: string;
  download_url: string;
  size_bytes: number;
  screenshots_included: number;
  numbers_verified: boolean;
}

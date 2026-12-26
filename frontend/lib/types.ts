export type Role = "admin" | "viewer";
export type DeviceKind =
  | "hypervisor"
  | "linux_server"
  | "windows_server"
  | "router"
  | "switch"
  | "access_point"
  | "cctv"
  | "hub"
  | "website"
  | "other";
export type NetworkRole = "gateway" | "distribution" | "access" | "endpoint";
export type HypervisorHost = "" | "esxi" | "proxmox";
export type UplinkType = "" | "isp" | "device";
export type UplinkMedia = "lan" | "fiber";
export type HypervisorFilter = "all" | "esxi" | "proxmox" | "other";
export type ServiceLoadLevel =
  | "normal"
  | "busy"
  | "full"
  | "down"
  | "maintenance"
  | "unknown";
export type ServiceDiagnosisScope =
  | "healthy"
  | "vm_down"
  | "web_down_vm_ok"
  | "both_down"
  | "vm_resource"
  | "web_slow"
  | "ssl_expiring"
  | "external_down"
  | "maintenance"
  | "unknown";

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  created_at?: string | null;
}

export interface PortOccupancySlot {
  port_number: number;
  snmp_port_id: number | null;
  if_index: number | null;
  if_name: string;
  if_alias: string;
  oper_status: string;
  state: "isp" | "mapped" | "snmp_active" | "empty";
  occupant_device_id: number | null;
  occupant_device_name: string;
  track_ip_changes: boolean;
}

export interface Device {
  id: number;
  name: string;
  kind: DeviceKind;
  model_name?: string;
  address: string;
  location: string;
  prometheus_job: string;
  prometheus_target: string;
  notes: string;
  is_active: boolean;
  room_id: number | null;
  credential_profile_id: number | null;
  librenms_device_id: number | null;
  capabilities: Record<string, unknown>;
  monitoring_level: string;
  stream_url: string;
  floorplan_x: number | null;
  floorplan_y: number | null;
  asset_tag: string | null;
  physical_group: string;
  physical_position: string;
  network_role: NetworkRole;
  isp_name: string;
  wan_if_name: string;
  wan_if_index: number | null;
  web_name: string;
  web_url: string;
  hypervisor_host: HypervisorHost;
  parent_device_id: number | null;
  port_count: number | null;
  uplink_type: UplinkType;
  uplink_media?: UplinkMedia;
  uplink_device_id: number | null;
  uplink_port_number: number | null;
  port_occupancy?: PortOccupancySlot[];
  active_port_count?: number;
  last_seen_at: string | null;
  maintenance_until?: string | null;
  maintenance_reason?: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebProbeResponse {
  reachable: boolean;
  status: string;
  reason: string;
  latency_ms: number | null;
  http_status_code: number | null;
  ssl_expiry_days: number | null;
}

export interface CredentialSecret {
  name: string;
  kind: "snmp_v2c" | "snmp_v3" | "onvif_rtsp";
  community?: string;
  username?: string;
  password?: string;
  auth_protocol?: string;
  privacy_protocol?: string;
  privacy_password?: string;
}

export interface DeviceInput {
  name: string;
  kind: DeviceKind;
  model_name?: string;
  address: string;
  location: string;
  prometheus_job: string;
  prometheus_target: string;
  notes: string;
  is_active: boolean;
  room_id: number | null;
  credential_profile_id: number | null;
  stream_url: string;
  floorplan_x: number | null;
  floorplan_y: number | null;
  asset_tag: string | null;
  physical_group: string;
  physical_position: string;
  network_role: NetworkRole;
  isp_name: string;
  wan_if_name: string;
  wan_if_index: number | null;
  web_name: string;
  web_url: string;
  hypervisor_host: HypervisorHost;
  parent_device_id: number | null;
  port_count: number | null;
  uplink_type: UplinkType;
  uplink_media?: UplinkMedia;
  uplink_device_id: number | null;
  uplink_port_number: number | null;
  credential?: CredentialSecret;
  downstream_assignments?: DownstreamPortAssignment[];
}

export interface DownstreamPortAssignment {
  child_device_id: number;
  action: "connect" | "unplug";
  port_number?: number | null;
}

export interface DeviceReplaceRequest {
  replacement_source: "stock" | "new";
  stock_device_id?: number | null;
  new_device?: DeviceInput | null;
  old_device_disposition: "stock" | "archive";
  uplink_type: UplinkType;
  uplink_media: UplinkMedia;
  uplink_device_id?: number | null;
  uplink_port_number?: number | null;
  downstream_assignments: DownstreamPortAssignment[];
}

export interface DeviceReplaceResponse {
  replacement: Device;
  old_device_id: number;
  old_device_disposition: "stock" | "archive";
  reassigned_children: number[];
  unplugged_children: number[];
}

export type LocationKind = "site" | "building" | "floor" | "room";
export type LocationSubtype = "" | "mess" | "guard_post" | "rooftop";

export interface Location {
  id: number;
  name: string;
  kind: LocationKind;
  subtype?: LocationSubtype;
  parent_id: number | null;
  sort_order: number;
  address: string;
  latitude: number | null;
  longitude: number | null;
  map_x: number | null;
  map_y: number | null;
  created_at: string;
  updated_at: string;
}

export type MapElementKind =
  | "room"
  | "corridor"
  | "stairs"
  | "door"
  | "toilet"
  | "rack"
  | "partition"
  | "wall"
  | "label"
  | "building"
  | "mess"
  | "guard_post"
  | "rooftop"
  | "road"
  | "parking"
  | "gate"
  | "green_zone"
  | "custom";

export type MapShapeVariant =
  | "rect"
  | "l_top_left"
  | "l_top_right"
  | "l_bottom_left"
  | "l_bottom_right";

export interface MapElement {
  id: string;
  kind: MapElementKind;
  label: string;
  category: string;
  shape: MapShapeVariant;
  location_id: number | null;
  preset_id?: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  cut_x?: number | null;
  cut_y?: number | null;
}

export interface RoomSplitResult {
  original_room: Location;
  new_room: Location;
  moved_device_count: number;
}

export interface RoomMergeResult {
  merged_room: Location;
  removed_room_id: number;
  moved_device_count: number;
}

export interface MapLayout {
  id: number;
  location_id: number;
  canvas_width: number;
  canvas_height: number;
  grid_size: number;
  elements: MapElement[];
  updated_at: string;
}

export interface MapLayoutInput {
  canvas_width: number;
  canvas_height: number;
  grid_size: number;
  elements: MapElement[];
}

export interface MapElementPreset {
  id: number;
  scope: "site" | "floor";
  label: string;
  color: string;
  width: number;
  height: number;
  image_mime: string | null;
  image_data: string | null;
  created_at: string;
}

export type PortExpectation = "required" | "spare" | "ignored";

export interface NetworkPort {
  id: number;
  device_id: number;
  source_port_id: number;
  if_index: number | null;
  name: string;
  description: string;
  alias: string;
  admin_status: string;
  oper_status: string;
  speed_bps: number | null;
  rx_bps: number | null;
  tx_bps: number | null;
  utilization_percent: number | null;
  errors_in: number | null;
  errors_out: number | null;
  discards_in: number | null;
  discards_out: number | null;
  mac_address: string;
  expectation: PortExpectation;
  expected_device_id: number | null;
  expectation_label: string;
  condition: string;
  last_seen_at: string;
}

export interface DeviceIssue {
  code: string;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  port_id: number | null;
}

export interface DeviceHealth {
  device_id: number;
  status: "healthy" | "warning" | "critical" | "unknown";
  monitoring_level: string;
  network_role: NetworkRole;
  checked_at: string | null;
  last_seen_at: string | null;
  reason: string;
  issues: DeviceIssue[];
  ports: NetworkPort[];
}

export interface DiscoveryResult {
  device_id: number;
  state: "ready" | "partial" | "unavailable" | "failed";
  message: string;
  capabilities: string[];
  ports: NetworkPort[];
  detected_model?: string | null;
  detected_port_count?: number | null;
}

export interface TopologyNode {
  id: number;
  name: string;
  kind: DeviceKind;
  address: string;
  room_id: number | null;
  location: string;
  status: "healthy" | "warning" | "critical" | "unknown";
  monitoring_level: string;
  network_role: NetworkRole;
}

export interface TopologyEdge {
  id: string;
  origin: string;
  source_device_id: number;
  target_device_id: number | null;
  source_port: string;
  target_port: string;
  target_name: string;
  media?: UplinkMedia | string;
  active: boolean;
  utilization_percent: number | null;
}

export interface Topology {
  generated_at: string;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  focus_device_id: number | null;
  path_complete: boolean | null;
}

export interface ProblemLocator {
  device_id: number;
  name: string;
  kind: DeviceKind;
  address: string;
  status: "warning" | "critical";
  issues: DeviceIssue[];
  room_id: number | null;
  location_path: string[];
  asset_tag: string | null;
  physical_group: string;
  physical_position: string;
  floorplan_x: number | null;
  floorplan_y: number | null;
  last_seen_at: string | null;
}

export interface DeviceMetric {
  device_id: number;
  status: "online" | "offline" | "unknown";
  cpu_percent: number | null;
  memory_percent: number | null;
  disk_percent: number | null;
  uptime_seconds: number | null;
  receive_bytes_per_second: number | null;
  transmit_bytes_per_second: number | null;
  vm_online?: boolean | null;
  web_online?: boolean | null;
  diagnosis_scope?: string;
  diagnosis_label?: string;
  in_maintenance?: boolean;
}

export interface MonitoringSummary {
  available: boolean;
  checked_at: string;
  total_devices: number;
  online_devices: number;
  offline_devices: number;
  unknown_devices: number;
  firing_alerts: number;
  devices: DeviceMetric[];
  internet_health: InternetHealth | null;
  message: string | null;
}

export interface InternetHealth {
  status: "healthy" | "warning" | "critical" | "unknown";
  cause: "none" | "lan_or_router" | "wan_link" | "isp_upstream" | "dns" | "https" | "unknown";
  summary: string;
  gateway_device_id: number | null;
  gateway_reachable: boolean | null;
  wan_oper_up: boolean | null;
  internet_ip_reachable: boolean | null;
  dns_reachable: boolean | null;
  https_reachable: boolean | null;
  checked_at: string;
}

export interface SystemCapabilities {
  deployment_profile: "docker_full" | "windows_native";
  librenms: boolean;
  snmp: boolean;
  telemetry: boolean;
  vmware: boolean;
  advanced_topology: boolean;
}

export interface AlertItem {
  name: string;
  alert_code?: string;
  severity: string;
  state: string;
  instance: string;
  summary: string;
  active_since: string | null;
  device_id: number | null;
  device_name?: string | null;
  web_name?: string | null;
  device_kind?: DeviceKind | null;
  requires_human_validation?: boolean;
}

export type AlertValidationAction =
  | "mark_normal"
  | "set_ports_required"
  | "set_ports_spare"
  | "move_to_stock";

export interface AlertValidationItem {
  id: number;
  alert_code: string;
  instance: string;
  device_id: number | null;
  device_name: string;
  match_summary: string;
  action_taken: AlertValidationAction | string;
  reason: string;
  validated_by_username: string;
  validated_at: string;
  is_active: boolean;
}

export type AlertProblemCategory = "network" | "server" | "cctv" | "other";

export interface AlertResolutionOption {
  id: number;
  problem_type_id: number;
  title: string;
  steps: string;
  sort_order: number;
  is_active: boolean;
}

export interface AlertResolutionOptionInput {
  id?: number | null;
  title: string;
  steps: string;
  sort_order: number;
  is_active: boolean;
}

export interface AlertProblemType {
  id: number;
  alert_code: string;
  title: string;
  category: AlertProblemCategory;
  default_severity: "critical" | "warning";
  description: string;
  is_active: boolean;
  sort_order: number;
  options: AlertResolutionOption[];
  created_at: string;
  updated_at: string;
}

export interface AlertProblemTypeInput {
  alert_code: string;
  title: string;
  category: AlertProblemCategory;
  default_severity: "critical" | "warning";
  description: string;
  is_active: boolean;
  sort_order: number;
  options: AlertResolutionOptionInput[];
}

export type TelemetryCategory = "services" | "overview" | "linux" | "windows" | "network";
export type TelemetryRangeKey = "15m" | "1h" | "6h" | "24h" | "7d" | "30d" | "90d" | "custom";
export type MetricUnit = "percent" | "Bps" | "bps" | "seconds" | "ms" | "count" | "state";

export interface TelemetrySeries {
  key: string;
  label: string;
  device_id: number | null;
  unit: MetricUnit;
  last: number | null;
  mean: number | null;
  min?: number | null;
  max: number | null;
  values: Array<number | null>;
}

export interface TelemetryPanel {
  id: string;
  title: string;
  subtitle: string;
  unit: MetricUnit;
  min_value: number | null;
  max_value: number | null;
  timestamps: number[];
  series: TelemetrySeries[];
}

export interface DiskPartitionBar {
  label: string;
  device_name: string;
  mount_or_volume: string;
  used_percent: number;
  used_gb?: number | null;
  total_gb?: number | null;
}

export interface TelemetryServiceCard {
  device_id: number;
  service_name: string;
  load_level: ServiceLoadLevel;
  status_summary: string;
  cpu_percent: number | null;
  memory_percent: number | null;
  storage_used_percent: number | null;
  storage_used_gb: number | null;
  storage_total_gb: number | null;
  vm_online?: boolean | null;
  web_online: boolean | null;
  web_http_status?: number | null;
  web_latency_ms: number | null;
  ssl_expiry_days?: number | null;
  diagnosis_scope?: ServiceDiagnosisScope;
  diagnosis_label?: string;
  maintenance_until?: string | null;
  maintenance_reason?: string;
  vm_name: string | null;
  os_kind: "linux_server" | "windows_server" | "website" | null;
  hypervisor_host: HypervisorHost | null;
  parent_device_id: number | null;
  address: string | null;
  web_url: string | null;
  partitions: DiskPartitionBar[];
}

export type ReportPeriod = "24h" | "7d" | "30d" | "90d" | "custom";

export interface OutageReportRow {
  id: number;
  scope: "isp" | "device";
  device_id: number | null;
  device_name: string;
  interface_name: string;
  cause_code: string;
  summary: string;
  status: "open" | "resolved";
  started_at: string;
  resolved_at: string | null;
  duration_seconds: number | null;
}

export interface ReportDeviceRow {
  device_id: number;
  name: string;
  kind: string;
  address: string;
  location: string;
  status: string;
  uptime_percent: number | null;
  vm_uptime_percent: number | null;
  web_uptime_percent: number | null;
  avg_cpu_percent: number | null;
  max_cpu_percent: number | null;
  avg_memory_percent: number | null;
  disk_percent: number | null;
  avg_web_latency_ms: number | null;
  max_download_bps?: number | null;
  min_download_bps?: number | null;
  avg_download_bps?: number | null;
  max_upload_bps?: number | null;
  min_upload_bps?: number | null;
  avg_upload_bps?: number | null;
  incident_count: number;
  in_maintenance: boolean;
  is_active: boolean;
}

export interface ReportIncidentRow {
  id: number;
  title: string;
  severity: string;
  status: string;
  root_device_name: string;
  location_path: string;
  root_cause_category: string;
  resolution_notes: string;
  started_at: string;
  resolved_at: string | null;
  duration_seconds: number | null;
}

export interface ReportSummary {
  period: ReportPeriod;
  generated_at: string;
  period_start: string;
  period_end?: string;
  resolution_used?: string;
  prometheus_available: boolean;
  total_targets: number;
  healthy_sla_count: number;
  average_uptime_percent: number | null;
  wan_download_max_bps?: number | null;
  wan_download_min_bps?: number | null;
  wan_upload_max_bps?: number | null;
  wan_upload_min_bps?: number | null;
  total_incidents: number;
  open_incidents: number;
  resolved_incidents: number;
  mttr_seconds: number | null;
  devices: ReportDeviceRow[];
  incidents: ReportIncidentRow[];
  isp_outages?: OutageReportRow[];
  device_outages?: OutageReportRow[];
  message: string | null;
}

export interface ConnectionReportRow {
  device_id: number;
  device_name: string;
  kind: string;
  model_name: string;
  address: string;
  location_path: string;
  connection_type: string;
  parent_device_name: string;
  port_number: number | null;
  snmp_port_name: string;
  media: string;
  link_status: string;
  is_active: boolean;
}

export interface ConnectionReportResponse {
  generated_at: string;
  total_devices: number;
  connected_count: number;
  unplugged_count: number;
  rows: ConnectionReportRow[];
}

export interface DiscoveredIpEndpoint {
  id: number;
  gateway_device_id: number;
  gateway_device_name: string;
  port_id: number | null;
  if_name: string;
  downstream_device_name: string;
  matched_device_name: string;
  ip_address: string;
  mac_address: string;
  mac_vendor: string;
  status: string;
  first_seen_at: string;
  last_seen_at: string;
  last_disconnected_at: string | null;
}

export interface IpActivityEvent {
  id: number;
  gateway_device_id: number | null;
  gateway_device_name: string;
  port_name: string;
  downstream_device_name: string;
  ip_address: string;
  mac_address: string;
  mac_vendor: string;
  matched_device_name: string;
  event_type: string;
  occurred_at: string;
  offline_duration_seconds: number | null;
  detail: string;
}

export interface IpActivityReportResponse {
  period: ReportPeriod;
  generated_at: string;
  period_start: string;
  period_end: string;
  total_endpoints: number;
  online_endpoints: number;
  disconnected_endpoints: number;
  appeared_count: number;
  disappeared_count: number;
  reconnected_count: number;
  endpoints: DiscoveredIpEndpoint[];
  events: IpActivityEvent[];
}

export interface IpScanTriggerResponse {
  appeared: number;
  disappeared: number;
  reconnected: number;
  message: string;
}

export interface DiskUsageInfo {
  total_gb: number;
  used_gb: number;
  free_gb: number;
  used_percent: number;
}

export interface RetentionEstimateInfo {
  active_series: number;
  estimated_raw_mb: number | null;
  estimated_5m_mb: number | null;
  estimated_1h_mb_per_year: number;
  estimated_total_3y_mb: number;
}

export interface RetentionImpactNotice {
  level: "info" | "warning" | "danger";
  title: string;
  detail: string;
  requires_destructive_confirm: boolean;
}

export interface RuntimeFlagCheck {
  component: string;
  setting_label: string;
  expected: string;
  actual: string;
  matched: boolean;
  reachable: boolean;
  detail: string;
}

export interface RuntimeVerification {
  verified: boolean;
  checked_at: string;
  summary: string;
  checks: RuntimeFlagCheck[];
  manual_validation_steps: string[];
}

export interface SystemSettings {
  scrape_interval_seconds: 15 | 30 | 60 | 120 | 300;
  retention_raw: string;
  retention_5m: string;
  retention_1h: string;
  db_event_retention_days: number;
  telegram_enabled: boolean;
  telegram_token_configured: boolean;
  telegram_token_source: "database" | "env" | "none";
  telegram_chat_id: string;
  telegram_cooldown_minutes: number;
  telegram_notify_isp: boolean;
  telegram_notify_incidents: boolean;
  telegram_notify_ip_changes: boolean;
  updated_by_username: string;
  updated_at: string | null;
  disk: DiskUsageInfo;
  estimate: RetentionEstimateInfo;
  verification: RuntimeVerification | null;
  reload_message: string;
}

export interface RetentionPreviewResponse {
  direction: "unchanged" | "extended" | "shortened" | "mixed";
  requires_destructive_confirm: boolean;
  estimate: RetentionEstimateInfo;
  disk: DiskUsageInfo;
  notices: RetentionImpactNotice[];
  recommendation: string;
}

export interface IpTrackingPortItem {
  port_id: number;
  device_id: number;
  device_name: string;
  if_index: number | null;
  port_name: string;
  alias: string;
  oper_status: string;
  is_wan_isp: boolean;
  downstream_device_name: string;
  track_ip_changes: boolean;
  recommended_track: boolean;
  recommendation_reason: string;
}

export type NasBackendType = "smb" | "s3" | "local";
export type ArchiveKind = "range_archive" | "full_snapshot";
export type ArchiveTarget = "nas" | "local_download";
export type ArchiveStatus = "queued" | "running" | "stored" | "mounted" | "failed";

export interface NasConfig {
  enabled: boolean;
  backend_type: NasBackendType;
  host: string;
  port: number;
  share_or_bucket: string;
  base_path: string;
  username: string;
  password_configured: boolean;
  use_tls: boolean;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_message: string;
  updated_by_username: string;
  updated_at: string | null;
}

export interface NasTestResponse {
  ok: boolean;
  message: string;
  free_gb: number | null;
  tested_at: string;
}

export interface ArchivePreviewNotice {
  level: "info" | "warning" | "danger";
  title: string;
  detail: string;
}

export interface ArchivePreviewResponse {
  range_start: string;
  range_end: string;
  minio_reachable: boolean;
  export_block_count: number;
  prunable_block_count: number;
  straddling_block_count: number;
  estimated_export_mb: number;
  estimated_freed_mb: number;
  outage_count: number;
  ip_event_count: number;
  incident_count: number;
  nas_configured: boolean;
  nas_backend_type: string;
  notices: ArchivePreviewNotice[];
}

export interface DataArchiveItem {
  id: number;
  archive_uid: string;
  kind: ArchiveKind;
  label: string;
  range_start: string | null;
  range_end: string | null;
  include_thanos: boolean;
  include_postgres: boolean;
  include_librenms: boolean;
  prune_requested: boolean;
  pruned_at: string | null;
  storage_location: string;
  remote_filename: string;
  size_bytes: number;
  sha256: string;
  thanos_block_count: number;
  pruned_block_count: number;
  postgres_counts: {
    outages: number;
    ip_events: number;
    incidents: number;
  };
  warnings: string[];
  status: ArchiveStatus;
  progress_percent: number;
  progress_stage: string;
  error_message: string;
  local_file_available: boolean;
  mounted_at: string | null;
  mounted_by_username: string;
  created_by_username: string;
  created_at: string;
  updated_at: string;
}

export interface MountedArchiveSummaryItem {
  id: number;
  archive_uid: string;
  label: string;
  range_start: string | null;
  range_end: string | null;
  mounted_at: string | null;
}

export interface MountedArchiveSummaryResponse {
  mounted_count: number;
  archives: MountedArchiveSummaryItem[];
}

export interface NasScanResponse {
  scanned_files: number;
  added_count: number;
  message: string;
}

export interface TelemetryDashboard {
  available: boolean;
  category: TelemetryCategory;
  range_key: TelemetryRangeKey;
  step_seconds: number;
  start_unix: number;
  end_unix: number;
  checked_at: string;
  panels: TelemetryPanel[];
  services: TelemetryServiceCard[];
  disk_bars: DiskPartitionBar[];
  available_interfaces: string[];
  message: string | null;
}

export interface AiSourceChunk {
  document_id: number;
  filename: string;
  heading_hierarchy: string;
  content: string;
  score: number;
  source_kind: string;
}

export type AiToolStepStatus = "completed" | "proposed" | "failed";
export type AiActionKind = "create" | "update" | "delete";
export type AiTargetCategory = "web" | "device" | "playbook" | "incident" | "system_settings";
export type AiPendingActionStatus = "pending" | "approved" | "cancelled" | "failed" | "expired";

export interface AiPageContext {
  page: string;
  device_id?: number | null;
  device_name?: string | null;
  alert_code?: string | null;
  alert_name?: string | null;
  alert_summary?: string | null;
  location_name?: string | null;
}

export interface AiToolStep {
  tool_name: string;
  label: string;
  status: AiToolStepStatus;
  summary: string;
}

export interface AiChartArtifact {
  id: string;
  title: string;
  subtitle: string;
  category: TelemetryCategory;
  range_key: TelemetryRangeKey;
  device_id: number | null;
  device_name: string | null;
  link_href: string;
  panel: TelemetryPanel;
}

export interface AiActionDiffItem {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface AiPendingAction {
  id: number;
  action_kind: AiActionKind;
  target_category: AiTargetCategory;
  target_device_id: number | null;
  target_name: string;
  title: string;
  summary_items: AiActionDiffItem[];
  impact_warnings: string[];
  status: AiPendingActionStatus;
  result_detail: string;
  expires_at: string;
  decided_at: string | null;
  created_at: string;
}

export interface AiActionDecisionResponse {
  action: AiPendingAction;
  mutated: boolean;
  entity: AiTargetCategory;
  operation: AiActionKind;
  device_id: number | null;
}

export interface AiChatMessage {
  id: number;
  role: "user" | "assistant" | string;
  content: string;
  sources: AiSourceChunk[];
  tool_steps?: AiToolStep[];
  charts?: AiChartArtifact[];
  pending_actions?: AiPendingAction[];
  created_at: string;
}

export interface AiChatSession {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface AiChatSessionDetail extends AiChatSession {
  messages: AiChatMessage[];
}

export interface AiChatAskResponse {
  session_id: number;
  session_title: string;
  answer: string;
  sources: AiSourceChunk[];
  tool_steps?: AiToolStep[];
  charts?: AiChartArtifact[];
  pending_actions?: AiPendingAction[];
  message_id: number;
}

export interface AiRagDocument {
  id: number;
  filename: string;
  source_type: "builtin" | "upload" | string;
  file_ext: string;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

export type RootCauseCategory =
  | ""
  | "power"
  | "cable_port"
  | "isp_wan"
  | "config_auth"
  | "hardware_fault"
  | "software_load"
  | "planned_maintenance"
  | "false_positive";

export interface PastIncidentMatch {
  incident_id: number;
  title: string;
  started_at: string;
  resolved_at: string | null;
  duration_seconds: number | null;
  root_cause_category: RootCauseCategory | string;
  resolution_notes: string;
  resolved_by_username: string;
  match_reason: string;
}

export interface StockReplacementHint {
  available_count: number;
  sufficient_ports: boolean;
  candidate_names: string[];
  note: string;
}

export interface TriageIncidentCard {
  incident_id: number;
  fingerprint: string;
  status: "open" | "resolved";
  severity: "critical" | "warning";
  title: string;
  root_device_id: number | null;
  root_device_name: string;
  root_device_kind: string;
  location_path: string;
  uplink_summary: string;
  alert_codes: string[];
  downstream_count: number;
  affected_rooms: string[];
  downstream_names: string[];
  triage_verdict: string;
  probe_checks: Record<string, unknown>;
  stock_hint: StockReplacementHint | null;
  past_occurrences_30d: number;
  similar_past_incidents: PastIncidentMatch[];
  root_cause_category: RootCauseCategory | string;
  resolution_notes: string;
  started_at: string;
  last_seen_at: string;
}

export interface AutoTriageSnapshot {
  generated_at: string;
  raw_active_alerts: number;
  active_incident_count: number;
  compressed_downstream_alerts: number;
  isp_outage_active: boolean;
  telegram_configured: boolean;
  incidents: TriageIncidentCard[];
}

export interface IncidentRecordItem {
  id: number;
  fingerprint: string;
  status: "open" | "resolved";
  severity: "critical" | "warning";
  title: string;
  root_device_id: number | null;
  root_device_name: string;
  root_device_kind: string;
  location_path: string;
  uplink_summary: string;
  alert_codes: string[];
  downstream_count: number;
  affected_rooms: string[];
  downstream_names: string[];
  triage_verdict: string;
  probe_checks: Record<string, unknown>;
  stock_hint: StockReplacementHint | null;
  root_cause_category: RootCauseCategory | string;
  resolution_notes: string;
  resolved_by_username: string;
  started_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  duration_seconds: number | null;
  past_occurrences_30d: number;
}

export interface IncidentRecordPage {
  items: IncidentRecordItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface TelegramDispatchResponse {
  sent: boolean;
  detail: string;
  mode: string;
}

export type SetupCheckStatus = "pass" | "warn" | "fail" | "skip";

export interface SetupCheckItem {
  layer: string;
  title: string;
  status: SetupCheckStatus;
  detail: string;
  recommendation: string;
}

export interface SetupCliSnippet {
  title: string;
  platform: string;
  language: string;
  command: string;
  notes: string;
}

export interface SetupDoctorReport {
  device_id: number;
  device_name: string;
  device_kind: string;
  address: string;
  prometheus_job: string;
  overall_status: "healthy" | "warning" | "broken";
  summary: string;
  checks: SetupCheckItem[];
  cli_snippets: SetupCliSnippet[];
  suggested_ai_prompt: string;
}

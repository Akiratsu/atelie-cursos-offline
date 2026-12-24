export interface User {
  id: number;
  name: string;
  role: 'root' | 'aluno';
}

export interface AccountStats {
  xp: number;
  level: number;
  level_progress: number;
  streak: number;
}

export type TranscriptCopyFormat = 'txt' | 'srt' | 'vtt';

export interface PlatformPreferences {
  transcript_copy_format: TranscriptCopyFormat;
  auto_captions: boolean;
  show_student_transcript?: boolean;
}

export interface SessionInfo {
  user: User | null;
  csrf: string;
  first_run: boolean;
  stats: AccountStats;
  preferences?: PlatformPreferences;
}

export interface PortalCategory {
  id: number;
  slug: string;
  label: string;
  position: number;
  is_system: boolean;
}

export interface Formation {
  id: number;
  title: string;
  category: string;
  description: string;
  cover_alt: string;
  position?: number;
  source_folder?: string;
  archived: boolean;
  has_cover: boolean;
  has_mobile_cover: boolean;
  cover_url: string | null;
  mobile_cover_url: string | null;
}

export interface Trail {
  id: number;
  formation: number;
  formation_title: string;
  formation_ids?: number[];
  kind?: 'catalog' | 'trilha';
  lock_progression?: boolean;
  title: string;
  description?: string;
  icon?: string;
  position: number;
  archived: boolean;
  has_cover: boolean;
  cover_url: string | null;
  topics?: string[];
}

export interface TrailCourseLink {
  trail_id: number;
  course_id: number;
  section_id: number | null;
  position: number;
}

export interface GuidedTrailSummary {
  id: number;
  title: string;
  description?: string;
  icon?: string;
  cover_url: string | null;
  formation_ids?: number[];
  steps?: number;
  completed_steps?: number;
}

export interface TrailSection {
  id: number;
  trail_id: number;
  title: string;
  position: number;
}

export interface CourseSummary {
  id: number;
  title: string;
  description: string;
  copilot: string;
  copilot_subtitle: string;
  has_copilot_video: boolean;
  copilot_video_url: string | null;
  trail_id: number;
  trail_section_id: number | null;
  position: number;
  source_folder?: string;
  direct: boolean;
  display_mode: 'auto' | 'direct' | 'modules';
  level: string;
  badge: string;
  cover_focus: 'center' | 'top' | 'bottom' | 'left' | 'right';
  cover_alt: string;
  has_cover: boolean;
  has_horizontal_cover: boolean;
  cover_url: string | null;
  horizontal_cover_url: string | null;
  module_count: number;
  lesson_count: number;
  total_duration: number;
  video_count: number;
  transcript_count: number;
  prompt_count: number;
}

export interface ModuleItem {
  id: number;
  course: number;
  title: string;
  description: string;
  position: number;
  source_folder?: string;
  copilot: string;
  copilot_subtitle: string;
  has_copilot_video: boolean;
  copilot_video_url: string | null;
  has_cover: boolean;
  cover_url: string | null;
  topics?: string[];
}

export interface PromptBlock {
  id: string;
  title: string;
  content: string;
}

export interface TaskItem {
  id: string;
  title: string;
  subtitle: string;
  kind: 'check' | 'quiz';
  options: string[];
  correct_index: number | null;
  xp: number;
}

export interface ResourceLink {
  title: string;
  url: string;
  description?: string;
}

export interface LessonResource {
  id: number;
  lesson: number;
  title: string;
  is_image: boolean;
  size_bytes?: number;
  download_url: string;
  preview_url: string | null;
  exists?: boolean;
}

export interface MediaJob {
  id: number;
  lesson: number;
  course?: number;
  lesson_title: string;
  kind: 'transcript' | 'ocr';
  status: string;
  detail: string;
}

export interface LessonDetail {
  id: number;
  course: number;
  module_id: number;
  module_title: string;
  section: string;
  topic: string;
  position: number;
  title: string;
  subtitle?: string;
  description: string;
  footer_description?: string;
  has_video: boolean;
  video_exists: boolean;
  video_name: string;
  video_url: string | null;
  duration: number;
  transcript: string;
  has_transcript: boolean;
  subtitle_tracks?: SubtitleTrackFile[];
  visual_text: string;
  has_ocr: boolean;
  prompt: string;
  prompts: PromptBlock[];
  tasks: string;
  tasks_list: string[];
  tasks_items?: TaskItem[];
  resource_links: ResourceLink[];
  resources: LessonResource[];
  media_jobs: MediaJob[];
}

export interface CourseDetailResponse {
  course: {
    id: number;
    title: string;
    trail: string;
    trail_id: number;
    trail_section_id: number | null;
    description: string;
    copilot: string;
    copilot_subtitle: string;
    has_copilot_video: boolean;
    copilot_video_url: string | null;
    position: number;
    cover_alt: string;
    cover_focus: 'center' | 'top' | 'bottom' | 'left' | 'right';
    direct: boolean;
    display_mode: 'auto' | 'direct' | 'modules';
    level: string;
    badge: string;
    source_folder?: string;
    has_cover: boolean;
    has_horizontal_cover: boolean;
    cover_url: string | null;
    horizontal_cover_url: string | null;
  };
  modules: ModuleItem[];
  lessons: LessonDetail[];
  media_jobs: MediaJob[];
}

export interface AdminCatalogResponse {
  categories?: PortalCategory[];
  formations: Formation[];
  trails: Trail[];
  trail_sections: TrailSection[];
  trail_courses?: TrailCourseLink[];
  courses: CourseSummary[];
}

export interface SystemStatus {
  whisper_ready: boolean;
  whisper_path: string;
  tesseract_ready: boolean;
  ollama_ready: boolean;
  ollama_model: string;
  preferences?: PlatformPreferences;
  missing_videos: Array<{ id: number; course: number; title: string; video: string }>;
  recent_jobs: MediaJob[];
}

export interface AdminUser {
  id: number;
  name: string;
  role: 'root' | 'aluno';
  active: boolean;
  enrolled_courses: number[];
  enrolled_formations?: number[];
  enrolled_categories?: string[];
}

export interface ScannedFolderItem {
  aula_uid?: string;
  relative_path: string;
  video_path: string;
  title: string;
  raw_stem?: string;
  module: string;
  topic?: string;
  duration: number;
  has_transcript_file: boolean;
  transcript_path: string | null;
  transcript_name?: string;
  has_manifest_transcript?: boolean;
  attachments: string[];
  links_count?: number;
  prompts_count?: number;
}

export type ImportScope = 'auto' | 'course' | 'formation' | 'acervo';

export interface FolderScanSummary {
  formations: number;
  courses: number;
  lessons: number;
  videos: number;
  subtitles: number;
  attachments: number;
  links: number;
  prompts: number;
  copilots: number;
  progress_users: number;
  guided_trails: number;
}

export interface ScannedCoursePreview {
  dir: string;
  title: string;
  group_title?: string;
  has_manifest: boolean;
  items: ScannedFolderItem[];
  warnings: string[];
  stats: {
    lessons: number;
    subtitles: number;
    attachments: number;
    links: number;
    prompts: number;
    copilots: number;
    progress_users: number;
  };
}

export interface ScannedFormationPreview {
  dir: string;
  title: string;
  has_manifest: boolean;
  guided_trails_count?: number;
  courses: ScannedCoursePreview[];
}

export interface FolderScanTreeResponse {
  root: string;
  detected_scope: 'course' | 'formation' | 'acervo';
  summary: FolderScanSummary;
  formations: ScannedFormationPreview[];
  items: ScannedFolderItem[];
  warnings: string[];
}

export interface LiveSyncStatus {
  enabled: boolean;
  running: boolean;
  watching_roots: string[];
  last_scan_at: string;
  last_sync_at: string;
  last_summary: string;
  last_error: string;
  changes_applied: number;
}

export interface BackupSyncResult {
  ok: boolean;
  formations_synced: number;
  courses_synced: number;
  lessons_synced: number;
  attachments_paired: number;
  files_consolidated?: number;
  duplicates_merged?: number;
  orphans_purged?: number;
  acervo_root?: string;
  warnings: string[];
}

export interface BackupRestoreResult {
  ok: boolean;
  scope: 'course' | 'formation' | 'acervo';
  formations_restored: number;
  courses_restored: number;
  lessons_restored: number;
  attachments_restored: number;
  formation_ids: number[];
  course_ids: number[];
}

export type SubtitleTranslateProvider =
  | 'argos_offline'
  | 'google_free'
  | 'google_official'
  | 'openai_gpt'
  | 'deepseek';

export interface SubtitleStudioSettings {
  autosubs_exe_path: string;
  autosubs_detected_path: string;
  autosubs_available: boolean;
  autosubs_model: string;
  autosubs_lang: string;
  autosubs_gpu_mode?: 'auto' | 'gpu' | 'cpu';
  autosubs_engine?: 'auto' | 'whisper_cpp' | 'autosubs' | 'faster_whisper';
  subtitle_translate_provider: SubtitleTranslateProvider;
  google_translate_api_key_set: boolean;
  google_translate_api_key_hint: string;
  openai_api_key_set?: boolean;
  openai_api_key_hint?: string;
  openai_model?: string;
  deepseek_api_key_set?: boolean;
  deepseek_api_key_hint?: string;
  deepseek_model?: string;
}

export interface ArgosPackageInfo {
  from_code: string;
  from_name: string;
  to_code: string;
  to_name: string;
  installed?: boolean;
  version?: string;
}

export interface SubtitleTrackFile {
  name: string;
  path: string;
  ext: string;
  lang: string;
  external?: boolean;
  is_bitmap?: boolean;
  format_note?: string;
  cue_count?: number;
  has_paired_sub?: boolean;
}

export interface SubtitleLessonStatus {
  id: number;
  module_id: number;
  title: string;
  topic: string;
  has_video: boolean;
  video_exists: boolean;
  video_name: string;
  has_timed_transcript: boolean;
  has_idx_subtitle?: boolean;
  is_external?: boolean;
  hidden_external_count?: number;
  tracks: SubtitleTrackFile[];
  languages: string[];
  status_badge: 'none' | 'original' | 'translated';
}

export interface SubtitleJobItem {
  id: number;
  course_id: number;
  course_title: string;
  lesson_id: number;
  lesson_title: string;
  kind: 'generate' | 'translate';
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  provider: string;
  model: string;
  source_lang: string;
  target_lang: string;
  output_file: string;
  progress: number;
  detail: string;
  elapsed_seconds?: number;
  created_at: string;
  updated_at: string;
}

export interface SubtitleQueueStatus {
  paused: boolean;
  active_job: SubtitleJobItem | null;
  queued_count: number;
  running_count: number;
  done_count: number;
  error_count: number;
  cancelled_count: number;
  total_pending: number;
  overall_progress?: number;
  eta_seconds: number;
  gpu?: {
    vendor: string;
    gpu_name: string;
    backend: string;
    has_gpu: boolean;
  };
  jobs: SubtitleJobItem[];
}

export interface StudentLibraryResponse {
  categories?: PortalCategory[];
  formations: Array<{
    id: number;
    title: string;
    category: string;
    cover_url: string | null;
  }>;
  current_formation: { id: number; title: string; category?: string; description: string } | null;
  trail_page: {
    id: number;
    title: string;
    description?: string;
    icon?: string;
    cover_url?: string | null;
    formation: number;
    linked_formations?: Array<{ id: number; title: string }>;
    kind?: string;
    lock_progression?: boolean;
    position: number;
    sections?: TrailSection[];
  } | null;
  trails: Array<{
    id: number;
    title: string;
    description?: string;
    icon?: string;
    position: number;
    cover_url: string | null;
    steps?: number;
    completed_steps?: number;
  }>;
  courses: Array<{
    id: number;
    title: string;
    subtitle?: string;
    description: string;
    trail_id: number;
    trail_title: string;
    trail_section_id: number | null;
    section_title: string | null;
    total: number;
    modules: number;
    duration: number;
    done: number;
    locked?: boolean;
    direct: boolean;
    display_mode?: 'auto' | 'direct' | 'modules';
    should_show_modules?: boolean;
    resume_lesson_id?: number | null;
    level?: string;
    badge?: string;
    cover_url: string | null;
    cover_alt: string;
  }>;
  resume: { id: number; title: string; course: string; course_id: number } | null;
  filtered_lessons: Array<{
    id: number;
    title: string;
    course_id: number;
    course: string;
    position: number;
    done: boolean;
    favorite: boolean;
    note: string;
  }>;
}

export interface StudentSubtitleTrack {
  id: string;
  name: string;
  lang: string;
  label: string;
  ext: string;
  url: string;
  default?: boolean;
}

export interface StudentLessonResponse {
  lesson: {
    id: number;
    title: string;
    subtitle?: string;
    description: string;
    footer_description?: string;
    section: string;
    topic: string;
    module_id: number;
    video_url: string | null;
    duration: number;
    transcript: string;
    subtitle_tracks?: StudentSubtitleTrack[];
    prompts: PromptBlock[];
    tasks_list: string[];
    tasks_items?: TaskItem[];
    resource_links: ResourceLink[];
    resources: LessonResource[];
  };
  course: { id: number; title: string; display_mode?: string; module_count?: number };
  module_topics?: string[];
  trail: { id: number; title: string; position: number; kind?: 'catalog' | 'trilha' };
  formation: { id: number; title: string };
  copilot: string;
  copilot_modal: {
    title: string;
    subtitle: string;
    prompt: string;
    course_id?: number;
    module_id?: number;
    video_url: string | null;
  } | null;
  lesson_number: number;
  previous_id: number | null;
  next_id: number | null;
  study: {
    position: number;
    done: boolean;
    favorite: boolean;
    note: string;
    tasks: string[];
    task_answers?: Record<string, number>;
    reaction: number;
  };
  questions: Array<{ id: number; body: string; resolved: boolean }>;
  syllabus: Array<{
    id: number;
    title: string;
    module_id: number;
    module_title: string;
    topic: string;
    duration: number;
    done: boolean;
  }>;
}

export interface PlatformResource {
  id: number;
  kind: 'link' | 'ebook';
  title: string;
  description: string;
  url: string;
  file_name: string;
  has_file: boolean;
  file_exists: boolean;
  size_bytes: number;
  is_pdf: boolean;
  file_url: string | null;
  download_url: string | null;
  icon: string;
  show_in_menu: boolean;
  position: number;
}

export interface ImageProviderInfo {
  id: string;
  label: string;
  tier: 'offline' | 'free' | 'byok';
  needs_key: boolean;
  default_model: string;
  default_base_url: string;
  note: string;
}

export interface ImageStylePreset {
  id: string;
  label: string;
  prompt: string;
}

export interface ImageSettings {
  image_provider: string;
  image_model: string;
  image_base_url: string;
  image_style: string;
  image_api_key_set: boolean;
  image_api_key_hint: string;
  openrouter_api_key_set?: boolean;
  openrouter_api_key_hint?: string;
  image_llm_model?: string;
  image_use_llm_prompt?: boolean;
}

export interface OpenRouterImageModel {
  id: string;
  name: string;
  description: string;
  output_modalities: string[];
  input_modalities: string[];
  endpoint_mode: 'images' | 'chat';
  aspect_ratios: string[];
}

export interface OpenRouterLlmModel {
  id: string;
  name: string;
  context_length: number;
  is_free: boolean;
  prompt_per_1m: number | null;
  completion_per_1m: number | null;
}

export interface OpenRouterKeyInfo {
  ok: boolean;
  label: string;
  limit: number | null;
  limit_remaining: number | null;
  usage: number;
  usage_daily: number;
  usage_monthly: number;
  is_free_tier: boolean;
  free_daily_remaining: number | null;
}

export interface CoverPlanItem {
  kind: 'formation' | 'trail' | 'course' | 'module';
  target_id: number;
  field: 'cover' | 'mobile_cover' | 'horizontal_cover';
  orientation: 'portrait' | 'landscape';
  title: string;
  label: string;
  has_cover: boolean;
}

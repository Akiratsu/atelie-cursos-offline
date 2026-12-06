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

export interface ResourceLink {
  title: string;
  url: string;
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
  description: string;
  has_video: boolean;
  video_exists: boolean;
  video_name: string;
  video_url: string | null;
  duration: number;
  transcript: string;
  has_transcript: boolean;
  visual_text: string;
  has_ocr: boolean;
  prompt: string;
  prompts: PromptBlock[];
  tasks: string;
  tasks_list: string[];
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
}

export interface ScannedFolderItem {
  relative_path: string;
  video_path: string;
  title: string;
  module: string;
  topic?: string;
  duration: number;
  has_transcript_file: boolean;
  transcript_path: string | null;
  transcript_name?: string;
  attachments: string[];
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

export interface StudentLessonResponse {
  lesson: {
    id: number;
    title: string;
    description: string;
    section: string;
    topic: string;
    module_id: number;
    video_url: string | null;
    duration: number;
    transcript: string;
    prompts: PromptBlock[];
    tasks_list: string[];
    resource_links: ResourceLink[];
    resources: LessonResource[];
  };
  course: { id: number; title: string; display_mode?: string; module_count?: number };
  module_topics?: string[];
  trail: { id: number; title: string; position: number };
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

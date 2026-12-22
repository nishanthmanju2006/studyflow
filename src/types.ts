export type SupportedLang = 'en' | 'ta' | 'hi';
export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export type LearningStyle = 'simple' | 'analogy' | 'example' | 'story' | 'bullets';
export type CoverKey = 'physics' | 'cs' | 'bio' | 'default';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  studyStreak: number;
  lastStudyDate?: string;
  bestStudyHour?: number;
  dailyHours: number;
  preferredLang: SupportedLang;
  remindersEnabled?: boolean;
}

export interface Subject {
  id: string;
  userId: string;
  name: string;
  description?: string;
  coverKey: CoverKey;
  examDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LectureSegment {
  index: number;
  title: string;
  summary: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface MindMapNode {
  id: string;
  label: string;
  topic: string;
  level: number;
  theory?: string;
  formula?: string;
  keyPoint?: string;
  timestampSec?: number;
  keyTerms?: string[];
}

export interface MindMapEdge {
  from: string;
  to: string;
}

export interface MindMapData {
  nodes: MindMapNode[];
  edges: MindMapEdge[];
}

export interface LectureVisual {
  id: string;
  title: string;
  caption?: string;
  topic?: string;
  kind: 'svg' | 'image';
  diagramType?: 'auto' | 'flowchart' | 'math_plot' | 'concept_map' | 'comparison' | 'architecture';
  svg?: string;
  imageUrl?: string; // data URL or safe https:// URL
  createdAt: number;
}

export interface Lecture {
  id: string;
  userId: string;
  subjectId: string;
  title: string;
  sourceUrl?: string;
  youtubeId?: string;
  channelTitle?: string;
  durationSec?: number;
  summary: string;
  transcriptSource: 'captions' | 'web_grounded' | 'transcribe' | 'manual' | 'demo';
  language: SupportedLang;
  keyTerms: string[];
  segments: LectureSegment[];
  mindMap?: MindMapData;
  cardCount: number;
  masteredCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Flashcard {
  id: string;
  userId: string;
  lectureId: string;
  subjectId: string;
  topic: string;
  question: string;
  answer: string;
  difficulty: DifficultyLevel;
  timestampSec: number;
  misconception?: string;
  distractors?: string[];
  ease: number;
  interval: number;
  reps: number;
  lapses: number;
  nextDueAt: number;
  lastReviewedAt?: number;
  rewrittenHint?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudyResource {
  id: string;
  userId: string;
  lectureId: string;
  title: string;
  url?: string;
  note?: string;
  sourceType: 'ai' | 'student';
  createdAt?: unknown;
}

export interface ReviewEvent {
  id: string;
  userId: string;
  lectureId: string;
  cardId: string;
  topic?: string;
  quality: number;
  hourOfDay: number;
  createdAt?: unknown;
}

export interface StudyPlanBlock {
  id: string;
  userId: string;
  day: string;
  subjectId?: string;
  subjectName: string;
  focusTopic?: string;
  hours: number;
  cardsTarget: number;
  completed: boolean;
  createdAt?: unknown;
}

export interface SharedDeck {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  subjectName?: string;
  youtubeId?: string;
  summary: string;
  cards: Array<{
    topic: string;
    question: string;
    answer: string;
    difficulty: DifficultyLevel;
    timestampSec: number;
  }>;
}

export interface StudyRoom {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  deckTitle: string;
  shareId?: string;
}

export interface StudyRoomStat {
  id: string;
  userId: string;
  roomId: string;
  displayName: string;
  weakTopics: string[];
  cardsMastered: number;
  cardsTotal: number;
}

export interface ChatCitation {
  timestampSec: number;
  label: string;
  excerpt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: ChatCitation[];
  grounded?: boolean;
}

export interface QuizQuestion {
  id: string;
  type: 'mcq' | 'short';
  topic: string;
  prompt: string;
  options?: string[];
  correctAnswer: string;
  misconceptionNote: string;
  timestampSec: number;
}

export interface ExamPrediction {
  topic: string;
  priority: 'high' | 'medium' | 'low';
  likelihoodScore: number;
  rationale: string;
  recommendedMinutes: number;
}

export type DownloadFormatTag = 'PDF' | 'HTML' | 'MD' | 'Cards PDF' | 'Anki' | 'Offline';

export interface DownloadedPackRecord {
  lectureId: string;
  title: string;
  subjectName: string;
  formats: DownloadFormatTag[];
  lastDownloadedAt: number;
  downloadCount: number;
  cardCount: number;
  segmentCount: number;
  visualCount: number;
  hasMath: boolean;
  lecture: Lecture;
  cards: Flashcard[];
  visuals: LectureVisual[];
}

export interface ConceptExplainerNode {
  id: string;
  label: string;
  role: 'core' | 'meaning' | 'analogy' | 'step' | 'formula' | 'example' | 'mistake' | 'term';
  detail: string;
  formula?: string;
}

export interface ConceptExplainerResult {
  concept: string;
  headline: string;
  simpleExplanation: string;
  analogy: string;
  steps: string[];
  formula?: string;
  example: string;
  commonMistake: string;
  recommendedDiagramType: 'auto' | 'flowchart' | 'math_plot' | 'concept_map' | 'comparison' | 'architecture';
  nodes: ConceptExplainerNode[];
  edges: MindMapEdge[];
}


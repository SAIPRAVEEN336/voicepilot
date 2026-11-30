export const CIVIC_CATEGORIES = [
  'Water & Drainage',
  'Streetlights & Power',
  'Roads & Potholes',
  'Sanitation & Waste',
  'Public Transport',
  'Civic Documents',
] as const;

export type CivicCategory = (typeof CIVIC_CATEGORIES)[number];

export const URGENCY_LEVELS = ['Normal', 'High', 'Emergency'] as const;
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const TICKET_STATUSES = ['Submitted', 'Assigned', 'In Progress', 'Resolved'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const SUPPORTED_LANGUAGES = [
  'Hindi',
  'Hinglish',
  'English',
  'Tamil',
  'Telugu',
  'Marathi',
  'Bengali',
  'Kannada',
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

// Mirror firebase-blueprint.json length boundaries verbatim
export const FIELD_LIMITS = {
  ticketNumber: { min: 5, max: 32 },
  userId: { min: 1, max: 128 },
  reporterName: { min: 1, max: 100 },
  title: { min: 3, max: 160 },
  transcript: { min: 3, max: 2000 },
  englishSummary: { min: 3, max: 500 },
  spokenConfirmation: { min: 3, max: 1000 },
  detectedLanguage: { min: 2, max: 40 },
  department: { min: 2, max: 120 },
  locationText: { min: 2, max: 200 },
  wardCode: { min: 1, max: 40 },
  resolutionNote: { min: 0, max: 500 },
  updateNote: { min: 2, max: 400 },
  defaultWard: { min: 0, max: 120 },
} as const;

export interface VoiceAnalysisResult {
  detectedLanguage: string;
  transcript: string;
  title: string;
  englishSummary: string;
  category: CivicCategory;
  department: string;
  locationText: string;
  wardCode: string;
  urgency: UrgencyLevel;
  spokenConfirmation: string;
  needsLocationFollowUp: boolean;
  followUpPrompt: string;
}

export interface GrievanceRecord {
  id: string;
  ticketNumber: string;
  userId: string;
  reporterName: string;
  title: string;
  transcript: string;
  englishSummary: string;
  spokenConfirmation: string;
  detectedLanguage: string;
  category: CivicCategory;
  department: string;
  locationText: string;
  wardCode: string;
  urgency: UrgencyLevel;
  status: TicketStatus;
  resolutionNote: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GrievanceUpdateRecord {
  id: string;
  grievanceId: string;
  grievanceOwnerId: string;
  authorId: string;
  authorRole: 'Citizen' | 'Ward Officer';
  note: string;
  statusSnapshot: TicketStatus;
  createdAtMs: number;
}

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  preferredLanguage: SupportedLanguage;
  defaultWard?: string;
}

export function clampText(value: string, maxLen: number, fallback = ''): string {
  const cleaned = (value ?? '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

export function generateTicketNumber(): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `JV-${year}-${suffix}`;
}

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

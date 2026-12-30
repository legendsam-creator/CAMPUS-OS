export type Role = 'student' | 'teacher' | 'admin';
export interface User { id: string; schoolId: string; classId: string | null; displayName: string; email: string; role: Role; }
export interface Resource { id: string; title: string; subject: string; content: string; version: number; updatedAt: string; isPublished?: boolean; }
export interface Assignment { id: string; title: string; instructions: string; dueAt: string | null; status: string; }
export interface Receipt { receiptId: string; submissionId: string; contentSha256: string; serverReceivedAt: string; serverSequence: string; algorithm: string; signature: string; }
export interface Submission { id: string; assignmentId: string; assignmentTitle?: string; studentId?: string; studentName?: string; content?: string; status: 'submitted' | 'marked'; submittedAt?: string; receivedAt?: string; receipt?: Receipt; score: number | null; feedback: string | null; markedAt?: string | null; }
export interface LocalNote { clientNoteId: string; title: string; content: string; updatedAt: string; syncState: 'local' | 'synced'; }
export interface PendingSubmission { clientSubmissionId: string; assignmentId: string; content: string; submittedAt: string; createdAt: string; }

export interface CurriculumFramework { id: string; code: string; name: string; jurisdiction: string; version: string; status: string; }
export interface CurriculumLevel { id: string; frameworkId: string; code: string; name: string; sequence: number; stage: string; description: string; }
export interface CurriculumSubject { id: string; subjectId: string; levelId: string; frameworkId: string; code: string; name: string; category: string; description: string; offeringType: 'core' | 'core_choice' | 'learning_area' | 'optional' | 'pathway_elective'; officialDesignUrl: string; notes: string; pathways: string[]; }
export interface CurriculumSource { id: string; frameworkId: string; stage: string; publisher: string; title: string; canonicalUrl: string; sourceVersion: string; publishedAt: string | null; retrievedAt: string | null; checksumSha256: string | null; licenseStatus: 'unknown' | 'public_metadata_only' | 'open_license' | 'permission_required'; attribution: string; status: string; recentImportBatches: Array<{ id: string; status: string; sourceSha256: string; sourceVersion: string; parserVersion: string; recordCounts: Record<string, number>; warnings: string[]; startedAt: string; completedAt: string | null }>; }
export interface CurriculumTopic { id: string; levelId: string; subjectId: string; code: string; title: string; description: string; sequence: number; status: string; sourceId?: string | null; sourceLocator?: string; sourceVersion?: string; }
export interface CurriculumOutcome { id: string; topicId: string; code: string; description: string; sequence: number; sourceId?: string | null; sourceLocator?: string; sourceVersion?: string; }

export type Role = 'student' | 'teacher' | 'admin';
export interface User { id: string; schoolId: string; classId: string | null; displayName: string; email: string; role: Role; }
export interface Resource { id: string; title: string; subject: string; content: string; version: number; updatedAt: string; isPublished?: boolean; }
export interface Assignment { id: string; title: string; instructions: string; dueAt: string | null; status: string; }
export interface Receipt { receiptId: string; submissionId: string; contentSha256: string; serverReceivedAt: string; serverSequence: string; algorithm: string; signature: string; }
export interface Submission { id: string; assignmentId: string; assignmentTitle?: string; studentId?: string; studentName?: string; content?: string; status: 'submitted' | 'marked'; submittedAt?: string; receivedAt?: string; receipt?: Receipt; score: number | null; feedback: string | null; markedAt?: string | null; }
export interface LocalNote { clientNoteId: string; title: string; content: string; updatedAt: string; syncState: 'local' | 'synced'; }
export interface PendingSubmission { clientSubmissionId: string; assignmentId: string; content: string; submittedAt: string; createdAt: string; }

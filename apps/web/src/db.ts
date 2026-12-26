import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Assignment, LocalNote, PendingSubmission, Resource, Submission } from './types';

interface CampusDB extends DBSchema {
  resources: { key: string; value: Resource };
  assignments: { key: string; value: Assignment };
  notes: { key: string; value: LocalNote };
  pendingNotes: { key: string; value: { clientNoteId: string; title: string; content: string } };
  drafts: { key: string; value: { assignmentId: string; content: string; updatedAt: string } };
  pendingSubmissions: { key: string; value: PendingSubmission };
  submissions: { key: string; value: Submission };
}

let dbPromise: Promise<IDBPDatabase<CampusDB>> | undefined;
function database() {
  dbPromise ??= openDB<CampusDB>('campusos-offline-v1', 1, {
    upgrade(db) {
      db.createObjectStore('resources', { keyPath: 'id' });
      db.createObjectStore('assignments', { keyPath: 'id' });
      db.createObjectStore('notes', { keyPath: 'clientNoteId' });
      db.createObjectStore('pendingNotes', { keyPath: 'clientNoteId' });
      db.createObjectStore('drafts', { keyPath: 'assignmentId' });
      db.createObjectStore('pendingSubmissions', { keyPath: 'clientSubmissionId' });
      db.createObjectStore('submissions', { keyPath: 'id' });
    }
  });
  return dbPromise;
}

export async function putOne<T extends 'resources' | 'assignments' | 'notes' | 'pendingNotes' | 'drafts' | 'pendingSubmissions' | 'submissions'>(store: T, value: CampusDB[T]['value']) {
  return (await database()).put(store, value as never);
}
export async function getAll<T extends 'resources' | 'assignments' | 'notes' | 'pendingNotes' | 'drafts' | 'pendingSubmissions' | 'submissions'>(store: T): Promise<CampusDB[T]['value'][]> {
  return (await database()).getAll(store) as Promise<CampusDB[T]['value'][]>;
}
export async function removeOne<T extends 'resources' | 'assignments' | 'notes' | 'pendingNotes' | 'drafts' | 'pendingSubmissions' | 'submissions'>(store: T, key: string) {
  return (await database()).delete(store, key);
}

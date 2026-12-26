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

const databases = new Map<string, Promise<IDBPDatabase<CampusDB>>>();

export function localDatabaseName(accountKey: string) {
  if (!accountKey || !accountKey.trim()) throw new Error('An authenticated account key is required for local storage.');
  return `campusos-offline-v2-${encodeURIComponent(accountKey)}`;
}

function database(accountKey: string) {
  const name = localDatabaseName(accountKey);
  let dbPromise = databases.get(name);
  if (!dbPromise) {
    dbPromise = openDB<CampusDB>(name, 1, {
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
    databases.set(name, dbPromise);
  }
  return dbPromise;
}

type StoreName = 'resources' | 'assignments' | 'notes' | 'pendingNotes' | 'drafts' | 'pendingSubmissions' | 'submissions';

export async function putOne<T extends StoreName>(accountKey: string, store: T, value: CampusDB[T]['value']) {
  return (await database(accountKey)).put(store, value as never);
}
export async function getAll<T extends StoreName>(accountKey: string, store: T): Promise<CampusDB[T]['value'][]> {
  return (await database(accountKey)).getAll(store) as Promise<CampusDB[T]['value'][]>;
}
export async function removeOne<T extends StoreName>(accountKey: string, store: T, key: string) {
  return (await database(accountKey)).delete(store, key);
}

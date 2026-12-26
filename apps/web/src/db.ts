import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Assignment, CurriculumFramework, CurriculumLevel, CurriculumOutcome, CurriculumSource, CurriculumSubject, CurriculumTopic, LocalNote, PendingSubmission, Resource, Submission } from './types';

interface CampusDB extends DBSchema {
  resources: { key: string; value: Resource };
  assignments: { key: string; value: Assignment };
  notes: { key: string; value: LocalNote };
  pendingNotes: { key: string; value: { clientNoteId: string; title: string; content: string } };
  drafts: { key: string; value: { assignmentId: string; content: string; updatedAt: string } };
  pendingSubmissions: { key: string; value: PendingSubmission };
  submissions: { key: string; value: Submission };
  curriculumFrameworks: { key: string; value: CurriculumFramework };
  curriculumLevels: { key: string; value: CurriculumLevel };
  curriculumSubjects: { key: string; value: CurriculumSubject };
  curriculumTopics: { key: string; value: CurriculumTopic };
  curriculumOutcomes: { key: string; value: CurriculumOutcome };
  curriculumSources: { key: string; value: CurriculumSource };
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
    dbPromise = openDB<CampusDB>(name, 3, {
      upgrade(db) {
        for (const [name, options] of [
          ['resources', { keyPath: 'id' }], ['assignments', { keyPath: 'id' }],
          ['notes', { keyPath: 'clientNoteId' }], ['pendingNotes', { keyPath: 'clientNoteId' }],
          ['drafts', { keyPath: 'assignmentId' }], ['pendingSubmissions', { keyPath: 'clientSubmissionId' }],
          ['submissions', { keyPath: 'id' }], ['curriculumFrameworks', { keyPath: 'id' }],
          ['curriculumLevels', { keyPath: 'id' }], ['curriculumSubjects', { keyPath: 'id' }],
          ['curriculumTopics', { keyPath: 'id' }], ['curriculumOutcomes', { keyPath: 'id' }],
          ['curriculumSources', { keyPath: 'id' }]
        ] as const) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, options);
        }
      }
    });
    databases.set(name, dbPromise);
  }
  return dbPromise;
}

type StoreName = 'resources' | 'assignments' | 'notes' | 'pendingNotes' | 'drafts' | 'pendingSubmissions' | 'submissions' | 'curriculumFrameworks' | 'curriculumLevels' | 'curriculumSubjects' | 'curriculumTopics' | 'curriculumOutcomes' | 'curriculumSources';

export async function putOne<T extends StoreName>(accountKey: string, store: T, value: CampusDB[T]['value']) {
  return (await database(accountKey)).put(store, value as never);
}
export async function getAll<T extends StoreName>(accountKey: string, store: T): Promise<CampusDB[T]['value'][]> {
  return (await database(accountKey)).getAll(store) as Promise<CampusDB[T]['value'][]>;
}
export async function removeOne<T extends StoreName>(accountKey: string, store: T, key: string) {
  return (await database(accountKey)).delete(store, key);
}

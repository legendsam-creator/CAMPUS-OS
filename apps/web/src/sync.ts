import { api } from './api';
import { getAll, putOne, removeOne } from './db';
import type { Receipt } from './types';

export async function syncPending(token: string, accountKey: string) {
  let syncedNotes = 0;
  let syncedSubmissions = 0;
  const failedNotes: string[] = [];
  const failedSubmissions: string[] = [];

  const notes = await getAll(accountKey, 'pendingNotes');
  for (const note of notes) {
    try {
      await api('/student/notes', token, { method: 'POST', body: JSON.stringify(note) });
      const local = (await getAll(accountKey, 'notes')).find((n) => n.clientNoteId === note.clientNoteId);
      if (local) await putOne(accountKey, 'notes', { ...local, syncState: 'synced' });
      await removeOne(accountKey, 'pendingNotes', note.clientNoteId);
      syncedNotes++;
    } catch {
      // Keep this item queued; continue so one invalid record cannot block unrelated work.
      failedNotes.push(note.clientNoteId);
    }
  }

  const pending = await getAll(accountKey, 'pendingSubmissions');
  for (const item of pending) {
    try {
      const result = await api<{ submission: { id: string; assignmentId: string; status: 'submitted' | 'marked'; receipt: Receipt }; duplicate: boolean }>(
        '/student/submissions', token, {
          method: 'POST', headers: { 'Idempotency-Key': item.clientSubmissionId },
          body: JSON.stringify({ clientSubmissionId: item.clientSubmissionId, assignmentId: item.assignmentId,
            content: item.content, submittedAt: item.submittedAt })
        }
      );
      await putOne(accountKey, 'submissions', { id: result.submission.id, assignmentId: result.submission.assignmentId,
        status: result.submission.status, submittedAt: item.submittedAt, receivedAt: result.submission.receipt.serverReceivedAt,
        receipt: result.submission.receipt, score: null, feedback: null });
      await removeOne(accountKey, 'pendingSubmissions', item.clientSubmissionId);
      syncedSubmissions++;
    } catch {
      // The server endpoint is idempotent, so an acknowledged request can be retried safely.
      failedSubmissions.push(item.clientSubmissionId);
    }
  }

  return { syncedNotes, syncedSubmissions, failedNotes, failedSubmissions };
}

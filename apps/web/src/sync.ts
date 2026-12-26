import { api } from './api';
import { getAll, putOne, removeOne } from './db';
import type { Receipt } from './types';

export async function syncPending(token: string) {
  let syncedNotes = 0;
  let syncedSubmissions = 0;
  const notes = await getAll('pendingNotes');
  for (const note of notes) {
    await api('/student/notes', token, { method: 'POST', body: JSON.stringify(note) });
    const local = (await getAll('notes')).find((n) => n.clientNoteId === note.clientNoteId);
    if (local) await putOne('notes', { ...local, syncState: 'synced' });
    await removeOne('pendingNotes', note.clientNoteId);
    syncedNotes++;
  }
  const pending = await getAll('pendingSubmissions');
  for (const item of pending) {
    const result = await api<{ submission: { id: string; assignmentId: string; status: 'submitted' | 'marked'; receipt: Receipt }; duplicate: boolean }>(
      '/student/submissions', token, {
        method: 'POST', headers: { 'Idempotency-Key': item.clientSubmissionId },
        body: JSON.stringify({ clientSubmissionId: item.clientSubmissionId, assignmentId: item.assignmentId,
          content: item.content, submittedAt: item.submittedAt })
      }
    );
    await putOne('submissions', { id: result.submission.id, assignmentId: result.submission.assignmentId,
      status: result.submission.status, submittedAt: item.submittedAt, receivedAt: result.submission.receipt.serverReceivedAt,
      receipt: result.submission.receipt, score: null, feedback: null });
    await removeOne('pendingSubmissions', item.clientSubmissionId);
    syncedSubmissions++;
  }
  return { syncedNotes, syncedSubmissions };
}

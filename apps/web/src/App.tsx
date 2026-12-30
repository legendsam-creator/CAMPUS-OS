import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, login } from './api';
import { getAll, putOne, removeOne } from './db';
import { syncPending } from './sync';
import type { Assignment, CurriculumFramework, CurriculumLevel, CurriculumSource, CurriculumSubject, LocalNote, Resource, Submission, User } from './types';

const DEMO_STUDENT = { email: 'student@campusos.demo', password: 'CampusStudent-Demo-Only-2026!' };
const DEMO_TEACHER = { email: 'teacher@campusos.demo', password: 'CampusTeacher-Demo-Only-2026!' };
const DEMO_ADMIN = { email: 'admin@campusos.demo', password: 'CampusAdmin-Demo-Only-2026!' };

export default function App() {
  const [token, setToken] = useState<string>();
  const [user, setUser] = useState<User>();
  const [online, setOnline] = useState(navigator.onLine);
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, []);

  const signIn = async (email: string, password: string) => {
    setBusy(true); setLoginError('');
    try { const result = await login(email, password); setToken(result.token); setUser(result.user); }
    catch (error) { setLoginError(error instanceof Error ? error.message : 'Unable to sign in.'); }
    finally { setBusy(false); }
  };

  const signOut = () => { setToken(undefined); setUser(undefined); };

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><div className="brand-mark">C</div><div><b>CAMPUS<span>OS</span></b><small>LEARNING WORKSPACE</small></div></div>
      <div className={`network-pill ${online ? 'online' : 'offline'}`}><i />{online ? 'Connected' : 'Offline mode'}</div>
    </header>
    {!token || !user ? <Login onLogin={signIn} error={loginError} busy={busy} /> : <>
      <div className="welcome-row"><div><div className="eyebrow">DEMONSTRATION SCHOOL · GRADE 10A</div><h1>{user.role === 'student' ? 'Your learning space.' : user.role === 'teacher' ? 'Teacher workspace.' : 'School administration.'}</h1><p>Signed in as {user.displayName}</p></div>
        <button className="button button-quiet" onClick={signOut}>Sign out</button></div>
      {user.role === 'student' ? <StudentWorkspace key={user.schoolId + ':' + user.id} token={token} online={online} accountKey={user.schoolId + ':' + user.id} /> : user.role === 'teacher' ? <TeacherWorkspace token={token} online={online} accountKey={user.schoolId + ':' + user.id} /> : <AdminWorkspace token={token} />}
    </>}
    <footer>CampusOS · Fictional demonstration data only · Not approved for real school operations</footer>
  </div>;
}

function Login({ onLogin, error, busy }: { onLogin: (email: string, password: string) => void; error: string; busy: boolean }) {
  const [email, setEmail] = useState(DEMO_STUDENT.email);
  const [password, setPassword] = useState(DEMO_STUDENT.password);
  return <main className="login-layout"><section className="login-intro"><div className="eyebrow">LEARN WITHOUT LIMITS</div><h1>One connected<br/><em>learning experience.</em></h1><p>Access saved learning resources, work on notes offline, submit assignments when you're ready, and receive teacher feedback.</p>
    <div className="feature-strip"><span>01 / OFFLINE NOTES</span><span>02 / SAFE SUBMISSIONS</span><span>03 / TEACHER FEEDBACK</span></div></section>
    <section className="login-card"><div className="eyebrow">DEMO ACCESS</div><h2>Welcome back</h2><p className="muted">Sign in with one of the fictional test accounts.</p>
      <label>Email address<input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
      {error && <div className="error-banner">{error}</div>}
      <button className="button button-primary full" disabled={busy} onClick={() => onLogin(email, password)}>{busy ? 'Signing in…' : 'Sign in securely'}</button>
      <div className="account-switch"><button onClick={() => { setEmail(DEMO_STUDENT.email); setPassword(DEMO_STUDENT.password); }}>Use student demo</button><button onClick={() => { setEmail(DEMO_TEACHER.email); setPassword(DEMO_TEACHER.password); }}>Use teacher demo</button><button onClick={() => { setEmail(DEMO_ADMIN.email); setPassword(DEMO_ADMIN.password); }}>Use admin demo</button></div>
      <p className="tiny muted">Demo credentials are seeded locally. Never use these credentials or this authentication setup in production.</p>
    </section></main>;
}


function CurriculumBrowser({ token, accountKey, online }: { token: string; accountKey: string; online: boolean }) {
  const [frameworkId, setFrameworkId] = useState('');
  const [levels, setLevels] = useState<CurriculumLevel[]>([]);
  const [levelId, setLevelId] = useState('');
  const [subjects, setSubjects] = useState<CurriculumSubject[]>([]);
  const [sources, setSources] = useState<CurriculumSource[]>([]);
  const [selectedPathway, setSelectedPathway] = useState('all');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      const cached = (await getAll(accountKey, 'curriculumFrameworks')).filter((item) => item.code === 'KE-CBC-CBE');
      if (active && cached.length) {
        setFrameworkId((current) => current && cached.some((item) => item.id === current) ? current : cached[0].id);
      }
      if (!online) return;
      try {
        const result = await api<{ frameworks: CurriculumFramework[] }>('/curriculum/frameworks', token);
        await Promise.all(result.frameworks.map((item) => putOne(accountKey, 'curriculumFrameworks', item)));
        if (active) {
          setFrameworkId((current) => current && result.frameworks.some((item) => item.id === current) ? current : result.frameworks[0]?.id ?? '');
          setError('');
        }
      } catch (e) {
        if (active && !cached.length) setError(e instanceof Error ? e.message : 'Curriculum catalogue unavailable.');
      }
    })();
    return () => { active = false; };
  }, [token, accountKey, online]);

  useEffect(() => {
    if (!frameworkId) { setLevels([]); setLevelId(''); return; }
    let active = true;
    void (async () => {
      const cached = (await getAll(accountKey, 'curriculumLevels')).filter((item) => item.frameworkId === frameworkId);
      if (active && cached.length) {
        setLevels(cached);
        setLevelId((current) => current && cached.some((item) => item.id === current)
          ? current : cached.find((item) => item.code === 'GRADE-10')?.id ?? cached[0].id);
      }
      if (!online) return;
      try {
        const result = await api<{ levels: CurriculumLevel[] }>(`/curriculum/levels?frameworkId=${frameworkId}`, token);
        await Promise.all(result.levels.map((item) => putOne(accountKey, 'curriculumLevels', item)));
        if (active) {
          setLevels(result.levels);
          setLevelId((current) => current && result.levels.some((item) => item.id === current)
            ? current : result.levels.find((item) => item.code === 'GRADE-10')?.id ?? result.levels[0]?.id ?? '');
          setError('');
        }
      } catch (e) {
        if (active && !cached.length) setError(e instanceof Error ? e.message : 'Curriculum levels unavailable.');
      }
    })();
    return () => { active = false; };
  }, [frameworkId, token, accountKey, online]);

  useEffect(() => {
    if (!frameworkId || !levelId) { setSubjects([]); return; }
    let active = true;
    setSelectedPathway('all');
    void (async () => {
      const cached = (await getAll(accountKey, 'curriculumSubjects'))
        .filter((item) => item.frameworkId === frameworkId && item.levelId === levelId);
      if (active && cached.length) setSubjects(cached);
      if (!online) return;
      try {
        const result = await api<{ subjects: CurriculumSubject[] }>(
          `/curriculum/subjects?frameworkId=${frameworkId}&levelId=${levelId}`, token
        );
        await Promise.all(result.subjects.map((item) => putOne(accountKey, 'curriculumSubjects', item)));
        if (active) { setSubjects(result.subjects); setError(''); }
      } catch (e) {
        if (active && !cached.length) setError(e instanceof Error ? e.message : 'Learning-area catalogue unavailable.');
      }
    })();
    return () => { active = false; };
  }, [frameworkId, levelId, token, accountKey, online]);

  useEffect(() => {
    if (!frameworkId) { setSources([]); return; }
    let active = true;
    void (async () => {
      const cached = (await getAll(accountKey, 'curriculumSources'))
        .filter((item) => item.frameworkId === frameworkId);
      if (active && cached.length) setSources(cached);
      if (!online) return;
      try {
        const result = await api<{ sources: CurriculumSource[] }>(
          `/curriculum/sources?frameworkId=${frameworkId}`, token
        );
        await Promise.all(result.sources.map((item) => putOne(accountKey, 'curriculumSources', item)));
        if (active) setSources(result.sources);
      } catch (e) {
        if (active && !cached.length) setError(e instanceof Error ? e.message : 'KICD source registry unavailable.');
      }
    })();
    return () => { active = false; };
  }, [frameworkId, token, accountKey, online]);

  const selectedLevel = levels.find((item) => item.id === levelId);
  const pathwayCodes = [...new Set(subjects.flatMap((item) => item.pathways ?? []))];
  const pathwayLabels: Record<string, string> = {
    STEM: 'STEM',
    SOCIAL_SCIENCES: 'Social Sciences',
    ARTS_SPORTS_SCIENCE: 'Arts & Sports Science'
  };
  const visibleSubjects = subjects.filter((item) => {
    if (selectedPathway === 'all') return true;
    if (selectedPathway === 'core') return item.offeringType === 'core' || item.offeringType === 'core_choice';
    return item.pathways?.includes(selectedPathway) ?? false;
  });

  return <section className="curriculum-browser panel">
    <div className="section-heading">
      <div><div className="eyebrow">KENYA CBC / CBE CURRICULUM</div><h2>Curriculum atlas</h2>
        <p className="muted">Pre-Primary through Senior School, aligned to KICD learning-area catalogues.</p>
      </div>
      <span className="count-tag">{online ? 'KICD catalogue synced' : 'Saved catalogue'}</span>
    </div>
    <div className="curriculum-selectors">
      <label>Education level / grade
        <select value={levelId} onChange={(e) => setLevelId(e.target.value)}>
          {levels.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.stage.replaceAll('-', ' ')}</option>)}
        </select>
      </label>
      {pathwayCodes.length > 0 && <label>Senior School pathway
        <select value={selectedPathway} onChange={(e) => setSelectedPathway(e.target.value)}>
          <option value="all">All learning areas</option>
          <option value="core">Core learning areas</option>
          {pathwayCodes.map((code) => <option key={code} value={code}>{pathwayLabels[code] ?? code}</option>)}
        </select>
      </label>}
    </div>
    {selectedLevel?.stage === 'senior-school' && <div className="curriculum-guidance">
      <b>Senior School · Grades 10–12</b>
      <p>Learners take seven learning areas: English, Kiswahili, Core or Essential Mathematics, Community Service Learning, and three selected electives. At least two electives should normally come from the learner's chosen pathway; permitted combinations depend on readiness, school provision and current Ministry guidance.</p>
      <div className="pathway-tags">{pathwayCodes.map((code) => <span key={code}>{pathwayLabels[code] ?? code}</span>)}</div>
    </div>}
    <div className="curriculum-subject-grid">
      {visibleSubjects.map((item) => <article className="curriculum-subject-card" key={item.id}>
        <div className="eyebrow">{item.offeringType.replaceAll('_', ' ')}</div>
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        {item.pathways?.length > 0 && <div className="pathway-tags">{item.pathways.map((code) => <span key={code}>{pathwayLabels[code] ?? code}</span>)}</div>}
        <p className="curriculum-subject-note">{item.notes}</p>
        <a href={item.officialDesignUrl} target="_blank" rel="noreferrer">Open KICD curriculum design ↗</a>
      </article>)}
      {!visibleSubjects.length && <div className="empty-card">{online
        ? 'No learning areas are listed for this selection in the current catalogue.'
        : 'This grade is not cached on this device yet. Connect once to download its KICD learning-area catalogue.'}</div>}
    </div>
    <div className="curriculum-source-list">
      <h3>Official curriculum sources</h3>
      {sources.filter((source) => source.stage === selectedLevel?.stage).map((source) => <article className="curriculum-source-card" key={source.id}>
        <div><b>{source.title}</b><span className="count-tag">{source.status.replaceAll('_', ' ')}</span></div>
        <p>{source.publisher} · {source.licenseStatus.replaceAll('_', ' ')}</p>
        <a href={source.canonicalUrl} target="_blank" rel="noreferrer">Open official KICD source ↗</a>
        <p className="tiny muted">{source.attribution}</p>
        {source.recentImportBatches.length > 0 && <p className="tiny muted">Latest import: {source.recentImportBatches[0].status} · {source.recentImportBatches[0].sourceVersion} · {source.recentImportBatches[0].parserVersion} · SHA-256 {source.recentImportBatches[0].sourceSha256.slice(0, 12)}…</p>}
      </article>)}
      {!sources.some((source) => source.stage === selectedLevel?.stage) && <p className="muted">Source metadata is not cached for this stage yet. Connect to refresh the official source registry.</p>}
    </div>
    <p className="curriculum-disclaimer">This is a curriculum index with links to official KICD designs, not copied syllabus content. Detailed strands, sub-strands, learning outcomes and assessment rubrics must be sourced from the linked design, versioned and reviewed before CampusOS publishes learning materials.</p>
    {error && <div className="error-banner">{error}</div>}
  </section>;
}


function ActiveTimetable({ token, role, online }: { token: string; role: 'teacher' | 'student'; online: boolean }) {
  const [entries, setEntries] = useState<Array<{ id: string; className?: string; subjectName: string; teacherName?: string; weekday: number; periodNumber: number; startsAt: string; endsAt: string; room: string | null }>>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    if (!online) return;
    setLoading(true);
    try {
      const result = await api<{ entries: typeof entries }>(`/${role}/timetable`, token);
      setEntries(result.entries);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the active timetable.'); }
    finally { setLoading(false); }
  }, [online, role, token]);
  useEffect(() => { void refresh(); }, [refresh]);
  const days = ['','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  return <section className="panel">
    <div className="section-heading"><div><div className="eyebrow">ACTIVE TERM</div><h2>{role === 'teacher' ? 'My teaching timetable' : 'My class timetable'}</h2></div><button className="button button-quiet" onClick={refresh} disabled={!online || loading}>Refresh</button></div>
    {!online && <p className="muted tiny">Connect to load the current timetable.</p>}
    {entries.map((entry) => <div className="admin-list-row" key={entry.id}>
      <div><b>{days[entry.weekday]} · Period {entry.periodNumber}: {entry.subjectName}</b>
        <small>{entry.startsAt}–{entry.endsAt}{entry.className ? ` · ${entry.className}` : ''}{entry.teacherName ? ` · ${entry.teacherName}` : ''}</small>
      </div><span>{entry.room ?? 'Room not set'}</span>
    </div>)}
    {online && !loading && !entries.length && <p className="muted tiny">No timetable has been published for the active term yet.</p>}
    {error && <div className="error-banner">{error}</div>}
  </section>;
}

function StudentWorkspace({ token, online, accountKey }: { token: string; online: boolean; accountKey: string }) {
  const [resources, setResources] = useState<Resource[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [notes, setNotes] = useState<LocalNote[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<Array<{ sessionId: string; attendanceDate: string; status: string; note: string | null; markedAt: string }>>([]);
  const [selectedAssignment, setSelectedAssignment] = useState('');
  const [draft, setDraft] = useState('');
  const [noteTitle, setNoteTitle] = useState('My class notes');
  const [noteContent, setNoteContent] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);

  const selected = assignments.find((a) => a.id === selectedAssignment) ?? assignments[0];

  const refreshLocal = useCallback(async () => {
    setResources(await getAll(accountKey, 'resources'));
    setAssignments(await getAll(accountKey, 'assignments'));
    setNotes(await getAll(accountKey, 'notes'));
    const saved = await getAll(accountKey, 'submissions');
    const pending = await getAll(accountKey, 'pendingSubmissions');
    setSubmissions([
      ...saved,
      ...pending.map((p) => ({ id: p.clientSubmissionId, assignmentId: p.assignmentId, status: 'submitted' as const,
        submittedAt: p.submittedAt, receivedAt: undefined, score: null, feedback: 'Waiting for a connection and server acknowledgement.' }))
    ]);
  }, [accountKey]);

  const refreshServer = useCallback(async () => {
    if (!online) return;
    try {
      const [r, a, s, attendance] = await Promise.all([
        api<{ resources: Resource[] }>('/student/resources', token),
        api<{ assignments: Assignment[] }>('/student/assignments', token),
        api<{ submissions: Submission[] }>('/student/submissions', token),
        api<{ records: typeof attendanceRecords }>('/student/attendance', token)
      ]);
      setAttendanceRecords(attendance.records);
      for (const item of r.resources) await putOne(accountKey, 'resources', item);
      for (const item of a.assignments) await putOne(accountKey, 'assignments', item);
      for (const item of s.submissions) await putOne(accountKey, 'submissions', item);
      await refreshLocal();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not refresh from server.'); }
  }, [online, token, accountKey, refreshLocal]);

  useEffect(() => { void refreshLocal(); if (online) void refreshServer(); }, [online, refreshLocal, refreshServer]);

  const syncNow = async () => {
    if (!online) { setMessage('You are offline. Your work remains saved on this device.'); return; }
    setSyncing(true); setError('');
    try {
      const result = await syncPending(token, accountKey);
      await refreshServer();
      await refreshLocal();
      const failed = result.failedNotes.length + result.failedSubmissions.length;
      setMessage(`${result.syncedNotes} note(s) and ${result.syncedSubmissions} submission(s) synchronised.${failed ? ` ${failed} item(s) remain queued for retry.` : ''}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sync did not finish. Your local copy is retained.');
    } finally { setSyncing(false); }
  };

  useEffect(() => { if (online) void syncNow(); /* retry queued work after connectivity returns */ }, [online]);

  const saveNote = async () => {
    if (!noteTitle.trim()) { setError('Enter a title for your note.'); return; }
    const clientNoteId = crypto.randomUUID();
    const note = { clientNoteId, title: noteTitle.trim(), content: noteContent, updatedAt: new Date().toISOString(), syncState: 'local' as const };
    await putOne(accountKey, 'notes', note);
    await putOne(accountKey, 'pendingNotes', { clientNoteId, title: note.title, content: note.content });
    setMessage('Note saved on this device.'); setError(''); await refreshLocal();
    if (online) await syncNow();
  };

  const saveDraft = async (value: string) => {
    setDraft(value);
    if (selected) await putOne(accountKey, 'drafts', { assignmentId: selected.id, content: value, updatedAt: new Date().toISOString() });
  };

  useEffect(() => {
    let active = true;
    if (selected) void getAll(accountKey, 'drafts').then((all) => { if (active) setDraft(all.find((d) => d.assignmentId === selected.id)?.content ?? ''); });
    return () => { active = false; };
  }, [selected?.id, accountKey]);

  const submitAssignment = async () => {
    if (!selected || !draft.trim()) { setError('Choose an assignment and enter your answer before submitting.'); return; }
    const pending = { clientSubmissionId: crypto.randomUUID(), assignmentId: selected.id, content: draft.trim(),
      submittedAt: new Date().toISOString(), createdAt: new Date().toISOString() };
    await putOne(accountKey, 'pendingSubmissions', pending);
    await removeOne(accountKey, 'drafts', selected.id);
    setDraft(''); setError(''); setMessage(online ? 'Submission queued for server acknowledgement…' : 'Submission saved locally. It will upload when you reconnect.');
    await refreshLocal();
    if (online) await syncNow();
  };

  return <main className="workspace-grid">
    <div className="curriculum-span"><CurriculumBrowser token={token} accountKey={accountKey} online={online} /></div>
    <section className="main-column">
      <ActiveTimetable token={token} role="student" online={online} />
      <div className="section-heading"><div><div className="eyebrow">YOUR MATERIALS</div><h2>Learning resources</h2></div><span className="count-tag">{resources.length} cached</span></div>
      {resources.length ? resources.map((r) => <article className="resource-card" key={r.id}><div className="resource-icon">↗</div><div><div className="eyebrow">{r.subject} · VERSION {r.version}</div><h3>{r.title}</h3><p>{r.content}</p></div><span className="cache-label">Available offline</span></article>) : <div className="empty-card">No resources cached yet. Sign in while connected to download your class resources.</div>}
      <div className="section-heading space-top"><div><div className="eyebrow">PERSONAL WORK</div><h2>Notebook</h2></div><span className="count-tag">Saved locally first</span></div>
      <div className="panel"><label>Note title<input value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} /></label><label>Notes<textarea rows={5} value={noteContent} onChange={(e) => setNoteContent(e.target.value)} placeholder="Write your notes. They are saved to this device before synchronisation." /></label><div className="panel-actions"><span className="muted tiny">{notes.length} saved note(s)</span><button className="button button-primary" onClick={saveNote}>Save note</button></div></div>
      {notes.slice().reverse().map((n) => <div className="note-row" key={n.clientNoteId}><div><b>{n.title}</b><p>{n.content || 'No note text.'}</p></div><span className={n.syncState === 'synced' ? 'state-good' : 'state-warn'}>{n.syncState === 'synced' ? 'Synced' : 'On device'}</span></div>)}
    </section>
    <aside className="side-column">
      <div className="section-heading"><div><div className="eyebrow">CLASSWORK</div><h2>Assignments</h2></div></div>
      <div className="panel"><label>Select assignment<select value={selected?.id ?? ''} onChange={(e) => setSelectedAssignment(e.target.value)}>{assignments.map((a) => <option value={a.id} key={a.id}>{a.title}</option>)}</select></label>
        {selected ? <><p className="assignment-instructions">{selected.instructions}</p><label>Your answer<textarea rows={7} value={draft} onChange={(e) => void saveDraft(e.target.value)} placeholder="Draft your answer. It is stored on this device." /></label><div className="panel-actions"><span className="tiny muted">Draft autosaves locally</span><button className="button button-primary" onClick={submitAssignment}>Submit work</button></div></> : <p className="muted">Assignments appear here after the first online sign-in.</p>}
      </div>
      <div className="section-heading space-top"><div><div className="eyebrow">SUBMISSION HISTORY</div><h2>Receipts & feedback</h2></div><button className="text-button" onClick={refreshServer} disabled={!online}>Refresh</button></div>
      <div className="section-heading space-top"><div><div className="eyebrow">ATTENDANCE</div><h2>My attendance history</h2></div><span className="count-tag">{attendanceRecords.length} records</span></div>
      {attendanceRecords.length ? attendanceRecords.map((record) => <article className="submission-card" key={record.sessionId + record.attendanceDate}>
        <div className="submission-top"><b>{record.attendanceDate}</b><span className={record.status === 'present' ? 'state-good' : 'state-warn'}>{record.status}</span></div>
        {record.note && <p className="muted tiny">{record.note}</p>}
      </article>) : <p className="muted tiny">Attendance records will appear here after your teacher submits the daily class register.</p>}
      {submissions.map((s) => <article className="submission-card" key={s.id}><div className="submission-top"><b>{s.assignmentTitle ?? 'Assignment submission'}</b><span className={s.receipt ? 'state-good' : 'state-warn'}>{s.receipt ? 'Server received' : 'Pending sync'}</span></div>
        {s.receipt && <div className="receipt-box"><span>Receipt {s.receipt.receiptId}</span><span>Sequence {s.receipt.serverSequence}</span><code>{s.receipt.contentSha256.slice(0, 18)}…</code></div>}
        {s.status === 'marked' && <div className="feedback-box"><b>Teacher mark: {s.score}/100</b><p>{s.feedback}</p></div>}
        {s.status !== 'marked' && s.receipt && <p className="muted tiny">Received by the server. Awaiting teacher marking.</p>}
      </article>)}
    </aside>
    {(message || error) && <div className="toast-area">{message && <div className="success-banner">{message}</div>}{error && <div className="error-banner">{error}</div>}</div>}
    <div className="sync-bar"><span>{online ? 'Online · ready to synchronise' : 'Offline · changes are stored locally'}</span><button className="button button-quiet" onClick={syncNow} disabled={!online || syncing}>{syncing ? 'Synchronising…' : 'Sync now'}</button></div>
  </main>;
}


type AdminClass = { id: string; name: string; grade: string; curriculumLevelId?: string | null; curriculumLevelName?: string | null; pathwayId?: string | null; pathwayCode?: string | null };
type AdminPathway = { id: string; code: string; name: string; description: string };
type CurriculumReviewDocument = { id: string; sourceId: string; title: string; canonicalUrl: string; sourceVersion: string; acquisitionStatus: string; extractionStatus: string; reviewStatus: string; rightsStatus: string; byteSize: number | null; checksumSha256: string | null; warnings: string[]; levelName: string | null; subjectName: string | null; sourceTitle: string };
type CurriculumReviewBatch = { id: string; sourceId: string; documentId: string | null; sourceSha256: string; sourceVersion: string; parserVersion: string; status: string; recordCounts: Record<string, number>; warnings: string[]; sourceTitle: string; documentTitle: string | null; rightsStatus: string | null; documentReviewStatus: string | null };
type AdminSubjectOffering = { subjectId: string; code: string; name: string; offeringType: string; officialDesignUrl: string; sourceLocator: string; catalogueVersion: string; pathways: string[] };
type AdminUser = { id: string; displayName: string; email: string; role: string; className: string | null; isActive: boolean };
type AdminOverview = { classes: number; users: number; resources: number; assignments: number; submissions: number; academicYears: number; terms: number };
type AdminAcademicYear = { id: string; name: string; startDate: string; endDate: string; status: 'planned' | 'active' | 'closed' };
type AdminTerm = { id: string; academicYearId: string; name: string; sequence: number; startDate: string; endDate: string; status: 'planned' | 'active' | 'closed' };

function AdminWorkspace({ token }: { token: string }) {
  const [overview, setOverview] = useState<AdminOverview>({ classes: 0, users: 0, resources: 0, assignments: 0, submissions: 0, academicYears: 0, terms: 0 });
  const [academicYears, setAcademicYears] = useState<AdminAcademicYear[]>([]);
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState('');
  const [terms, setTerms] = useState<AdminTerm[]>([]);
  const [academicYearName, setAcademicYearName] = useState('');
  const [academicYearStart, setAcademicYearStart] = useState('');
  const [academicYearEnd, setAcademicYearEnd] = useState('');
  const [academicYearStatus, setAcademicYearStatus] = useState<'planned' | 'active' | 'closed'>('planned');
  const [termName, setTermName] = useState('');
  const [termSequence, setTermSequence] = useState('1');
  const [termStart, setTermStart] = useState('');
  const [termEnd, setTermEnd] = useState('');
  const [termStatus, setTermStatus] = useState<'planned' | 'active' | 'closed'>('planned');
  const [classes, setClasses] = useState<AdminClass[]>([]);
  const [pathways, setPathways] = useState<AdminPathway[]>([]);
  const [subjectOfferings, setSubjectOfferings] = useState<AdminSubjectOffering[]>([]);
  const [allocationSubjectId, setAllocationSubjectId] = useState('');
  const [isCurriculumReviewer, setIsCurriculumReviewer] = useState(false);
  const [reviewDocuments, setReviewDocuments] = useState<CurriculumReviewDocument[]>([]);
  const [reviewBatches, setReviewBatches] = useState<CurriculumReviewBatch[]>([]);
  const [curriculumPreview, setCurriculumPreview] = useState<{ documentId: string; title: string; text: string; truncated: boolean } | null>(null);
  const [reviewBusyId, setReviewBusyId] = useState('');
  const [curriculumReviewNotes, setCurriculumReviewNotes] = useState('');
  const [rightsSourceId, setRightsSourceId] = useState('');
  const [rightsEvidenceUrl, setRightsEvidenceUrl] = useState('');
  const [rightsNotes, setRightsNotes] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [teacherSubjectAssignments, setTeacherSubjectAssignments] = useState<Array<{ id: string; classId: string; className: string; teacherId: string; teacherName: string; subjectCode: string; subjectName: string }>>([]);
  const [allocationClassId, setAllocationClassId] = useState('');
  const [allocationTeacherId, setAllocationTeacherId] = useState('');
  const [newClassPathwayId, setNewClassPathwayId] = useState('');
  const [timetableAssignmentId, setTimetableAssignmentId] = useState('');
  const [timetableWeekday, setTimetableWeekday] = useState('1');
  const [timetablePeriod, setTimetablePeriod] = useState('1');
  const [timetableStart, setTimetableStart] = useState('08:00');
  const [timetableEnd, setTimetableEnd] = useState('08:40');
  const [timetableRoom, setTimetableRoom] = useState('');
  const [timetableEntries, setTimetableEntries] = useState<Array<{ id: string; className: string; teacherName: string; subjectName: string; weekday: number; periodNumber: number; startsAt: string; endsAt: string; room: string | null }>>([]);

  const [className, setClassName] = useState('');
  const [grade, setGrade] = useState('Grade 10');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'student' | 'teacher' | 'admin'>('student');
  const [classId, setClassId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [summary, classResult, userResult, yearResult, pathwayResult] = await Promise.all([
        api<{ overview: AdminOverview }>('/admin/overview', token),
        api<{ classes: AdminClass[] }>('/admin/classes', token),
        api<{ users: AdminUser[] }>('/admin/users', token),
        api<{ academicYears: AdminAcademicYear[] }>('/admin/academic-years', token),
        api<{ pathways: AdminPathway[] }>('/admin/curriculum/pathways', token)
      ]);
      setOverview(summary.overview);
      setPathways(pathwayResult.pathways);
      setClasses(classResult.classes);
      setUsers(userResult.users);
      const allocationResult = await api<{ assignments: typeof teacherSubjectAssignments }>('/admin/teacher-subject-assignments', token);
      setTeacherSubjectAssignments(allocationResult.assignments);
      setAllocationClassId((current) => current || classResult.classes[0]?.id || '');
      setAllocationTeacherId((current) => current || userResult.users.find((item) => item.role === 'teacher')?.id || '');

      setAcademicYears(yearResult.academicYears);
      setSelectedAcademicYearId((current) => current && yearResult.academicYears.some((item) => item.id === current)
        ? current : yearResult.academicYears[0]?.id ?? '');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load school administration data.'); }
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let active = true;
    void api<{ documents: CurriculumReviewDocument[]; batches: CurriculumReviewBatch[] }>('/admin/curriculum/review-queue', token)
      .then((result) => { if (active) { setIsCurriculumReviewer(true); setReviewDocuments(result.documents); setReviewBatches(result.batches); } })
      .catch((e) => { if (active) { setIsCurriculumReviewer(false); setReviewDocuments([]); setReviewBatches([]); const message = String(e?.message ?? '').toLowerCase(); if (!message.includes('403') && !message.includes('forbidden') && !message.includes('curriculum_reviewer_required')) setError(e instanceof Error ? e.message : 'Curriculum review queue unavailable.'); } });
    return () => { active = false; };
  }, [token]);
  useEffect(() => {
    if (!selectedAcademicYearId) { setTerms([]); return; }
    let active = true;
    void api<{ terms: AdminTerm[] }>(`/admin/academic-years/${selectedAcademicYearId}/terms`, token)
      .then((result) => { if (active) setTerms(result.terms); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load academic terms.'); });
    return () => { active = false; };
  }, [selectedAcademicYearId, token]);
  useEffect(() => {
    if (!allocationClassId) { setSubjectOfferings([]); setAllocationSubjectId(''); return; }
    let active = true;
    void api<{ subjects: AdminSubjectOffering[] }>(`/admin/classes/${allocationClassId}/subject-offerings`, token)
      .then((result) => {
        if (!active) return;
        setSubjectOfferings(result.subjects);
        const selectedClass = classes.find((item) => item.id === allocationClassId);
        const eligible = result.subjects.filter((item) => !item.pathways.length || item.pathways.includes(selectedClass?.pathwayCode ?? ''));
        setAllocationSubjectId((current) => eligible.some((item) => item.subjectId === current) ? current : eligible[0]?.subjectId ?? '');
      })
      .catch((e) => { if (active) { setSubjectOfferings([]); setAllocationSubjectId(''); setError(e instanceof Error ? e.message : 'Could not load KICD grade offerings.'); } });
    return () => { active = false; };
  }, [allocationClassId, token, classes]);
  useEffect(() => {
    if (!classId && classes.length) setClassId(classes[0].id);
  }, [classes, classId]);

  const submitSourceRights = async (licenseStatus: 'open_license' | 'public_metadata_only' | 'permission_required') => {
    if (!rightsSourceId || !rightsEvidenceUrl.trim() || rightsNotes.trim().length < 20) { setError('Select a source, provide an HTTPS evidence URL and enter at least 20 characters of review notes.'); return; }
    setReviewBusyId(rightsSourceId); setError(''); setMessage('');
    try {
      await api(`/admin/curriculum/sources/${rightsSourceId}/rights`, token, { method: 'PATCH', body: JSON.stringify({ licenseStatus, evidenceUrl: rightsEvidenceUrl.trim(), notes: rightsNotes.trim() }) });
      setMessage(`Source reuse-rights status recorded: ${licenseStatus}.`);
      const updated = await api<{ documents: CurriculumReviewDocument[]; batches: CurriculumReviewBatch[] }>('/admin/curriculum/review-queue', token);
      setReviewDocuments(updated.documents); setReviewBatches(updated.batches);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not record source rights review.'); }
    finally { setReviewBusyId(''); }
  };
  const loadCurriculumPreview = async (documentId: string) => {
    try { const result = await api<{ documentId: string; title: string; text: string; truncated: boolean }>(`/admin/curriculum/documents/${documentId}/preview`, token); setCurriculumPreview(result); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load extracted curriculum text.'); }
  };
  const submitCurriculumReview = async (kind: 'document' | 'batch', id: string, decision: 'approved' | 'rejected' | 'changes_requested') => {
    if (curriculumReviewNotes.trim().length < 10) { setError('Enter review notes of at least 10 characters so the decision is auditable.'); return; }
    setReviewBusyId(id); setError(''); setMessage('');
    try {
      const route = kind === 'document' ? `/admin/curriculum/documents/${id}/review` : `/admin/curriculum/import-batches/${id}/review`;
      await api(route, token, { method: 'POST', body: JSON.stringify({ decision, notes: curriculumReviewNotes.trim() }) });
      setMessage(kind === 'document' ? `Document review: ${decision}.` : `Import batch review: ${decision}.`);
      const updated = await api<{ documents: CurriculumReviewDocument[]; batches: CurriculumReviewBatch[] }>('/admin/curriculum/review-queue', token);
      setReviewDocuments(updated.documents); setReviewBatches(updated.batches);
    } catch (e) { setError(e instanceof Error ? e.message : 'Curriculum review decision failed.'); }
    finally { setReviewBusyId(''); }
  };
  const createAcademicYear = async () => {
    if (!academicYearName.trim() || !academicYearStart || !academicYearEnd) {
      setError('Enter an academic year name and date range.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await api<{ academicYear: AdminAcademicYear }>('/admin/academic-years', token, {
        method: 'POST', body: JSON.stringify({ name: academicYearName.trim(), startDate: academicYearStart, endDate: academicYearEnd, status: academicYearStatus })
      });
      setAcademicYearName(''); setAcademicYearStart(''); setAcademicYearEnd('');
      setSelectedAcademicYearId(result.academicYear.id);
      setMessage(`Created ${result.academicYear.name}.`);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Academic year creation failed.'); }
    finally { setBusy(false); }
  };

  const createTerm = async () => {
    if (!selectedAcademicYearId || !termName.trim() || !termStart || !termEnd) {
      setError('Select an academic year and enter the term details.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await api<{ term: AdminTerm }>(`/admin/academic-years/${selectedAcademicYearId}/terms`, token, {
        method: 'POST', body: JSON.stringify({ name: termName.trim(), sequence: Number(termSequence), startDate: termStart, endDate: termEnd, status: termStatus })
      });
      setTermName(''); setTermStart(''); setTermEnd('');
      setMessage(`Created ${result.term.name}.`);
      const updated = await api<{ terms: AdminTerm[] }>(`/admin/academic-years/${selectedAcademicYearId}/terms`, token);
      setTerms(updated.terms);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Term creation failed.'); }
    finally { setBusy(false); }
  };


  const createTeacherSubjectAssignment = async () => {
    if (!allocationClassId || !allocationTeacherId || !allocationSubjectId) {
      setError('Choose a class, teacher and subject from the verified KICD grade offerings.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      await api('/admin/teacher-subject-assignments', token, { method: 'POST', body: JSON.stringify({
        classId: allocationClassId, teacherId: allocationTeacherId, subjectId: allocationSubjectId
      }) });
      setMessage('Teacher and subject allocated to the class.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Teacher/subject allocation failed.'); }
    finally { setBusy(false); }
  };

  const loadTimetable = async () => {
    if (!selectedAcademicYearId || !terms.length) { setTimetableEntries([]); return; }
    const term = terms.find((item) => item.status !== 'closed') ?? terms[0];
    if (!term) { setTimetableEntries([]); return; }
    try {
      const result = await api<{ entries: typeof timetableEntries }>(`/admin/timetable?termId=${term.id}`, token);
      setTimetableEntries(result.entries);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load timetable.'); }
  };

  useEffect(() => { if (terms.length) void loadTimetable(); else setTimetableEntries([]); }, [terms, selectedAcademicYearId, token]);

  const createTimetableEntry = async () => {
    const term = terms.find((item) => item.status !== 'closed') ?? terms[0];
    if (!term || !timetableAssignmentId) { setError('Create or select an academic term and teacher/subject allocation first.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      await api('/admin/timetable', token, { method: 'POST', body: JSON.stringify({
        termId: term.id, assignmentId: timetableAssignmentId,
        weekday: Number(timetableWeekday), periodNumber: Number(timetablePeriod),
        startsAt: timetableStart, endsAt: timetableEnd, room: timetableRoom.trim() || undefined
      }) });
      setMessage('Timetable period created.');
      await loadTimetable();
    } catch (e) { setError(e instanceof Error ? e.message : 'Timetable entry could not be saved.'); }
    finally { setBusy(false); }
  };

  const updateClassPathway = async (targetClassId: string, pathwayId: string) => {
    setBusy(true); setError(''); setMessage('');
    try {
      await api(`/admin/classes/${targetClassId}/pathway`, token, { method: 'PATCH', body: JSON.stringify({ pathwayId: pathwayId || null }) });
      setMessage('Class pathway updated.'); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Class pathway could not be updated.'); }
    finally { setBusy(false); }
  };
  const createClass = async () => {
    if (!className.trim() || !grade.trim()) { setError('Enter a class name and grade.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await api<{ class: AdminClass }>('/admin/classes', token, {
        method: 'POST', body: JSON.stringify({ name: className.trim(), grade: grade.trim(), ...(newClassPathwayId ? { pathwayId: newClassPathwayId } : {}) })
      });
      setClassName(''); setNewClassPathwayId('');
      setClassId(result.class.id);
      setMessage(`Created ${result.class.name}.`);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Class creation failed.'); }
    finally { setBusy(false); }
  };

  const createUser = async () => {
    if (!displayName.trim() || !email.trim() || password.length < 12) {
      setError('Enter a name, email and password of at least 12 characters.'); return;
    }
    if (role !== 'admin' && !classId) { setError('Create or select a class first.'); return; }
    setBusy(true); setError(''); setMessage('');
    const payload: { displayName: string; email: string; password: string; role: string; classId?: string } = {
      displayName: displayName.trim(), email: email.trim(), password, role
    };
    if (role !== 'admin') payload.classId = classId;
    try {
      await api('/admin/users', token, { method: 'POST', body: JSON.stringify(payload) });
      setDisplayName(''); setEmail(''); setPassword('');
      setMessage('Account created.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Account creation failed.'); }
    finally { setBusy(false); }
  };

  return <main className="admin-layout">
    <div className="admin-metrics">
      {Object.entries(overview).map(([label, value]) => <article className="admin-metric" key={label}><span>{label}</span><strong>{value}</strong></article>)}
    </div>
    <div className="admin-columns">
      <section className="admin-panel">
        <div className="eyebrow">SCHOOL STRUCTURE</div><h2>Create a class</h2>
        <label>Class or stream name<input value={className} onChange={(e) => setClassName(e.target.value)} placeholder="e.g. Form 2 East" /></label>
        <label>KICD grade<select value={grade} onChange={(e) => { setGrade(e.target.value); setNewClassPathwayId(""); }}>{["PP1","PP2",...Array.from({length:12},(_,i)=>`Grade ${i+1}`)].map((item)=><option key={item} value={item}>{item}</option>)}</select></label>
        {Number(grade.replace("Grade ","")) >= 10 && <label>Senior School pathway<select value={newClassPathwayId} onChange={(e) => setNewClassPathwayId(e.target.value)}><option value="">Select pathway (required for pathway electives)</option>{pathways.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <button className="button button-primary" disabled={busy} onClick={createClass}>Create class</button>
        <h3 className="admin-subheading">Classes</h3>
        {classes.length ? classes.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.name}</b><small>{item.grade}{item.pathwayCode ? ` · ${item.pathwayCode}` : ""}</small></div>{Number(item.grade.replace("Grade ","")) >= 10 && <select aria-label={`Pathway for ${item.name}`} value={item.pathwayId ?? ""} disabled={busy} onChange={(e) => updateClassPathway(item.id, e.target.value)}><option value="">No pathway selected</option>{pathways.map((pathway)=><option key={pathway.id} value={pathway.id}>{pathway.name}</option>)}</select>}</div>) : <p className="muted tiny">No classes created yet.</p>}
      </section>
      <section className="admin-panel">
        <div className="eyebrow">SCHOOL ACCOUNTS</div><h2>Create an account</h2>
        <label>Full name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Temporary password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <label>Role<select value={role} onChange={(e) => setRole(e.target.value as 'student' | 'teacher' | 'admin')}><option value="student">Student</option><option value="teacher">Teacher</option><option value="admin">School administrator</option></select></label>
        {role !== 'admin' && <label>Assigned class<select value={classId} onChange={(e) => setClassId(e.target.value)}>{classes.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.grade}</option>)}</select></label>}
        <button className="button button-primary" disabled={busy || (role !== 'admin' && !classes.length)} onClick={createUser}>Create account</button>
        <p className="tiny muted">Use a unique temporary password and give it to the account holder securely. Production account invitation and recovery are not yet implemented.</p>
      </section>
    </div>
    <section className="admin-panel admin-calendar">
      <div className="eyebrow">ACADEMIC CALENDAR</div><h2>Academic years and terms</h2>
      <div className="admin-calendar-grid">
        <div>
          <h3 className="admin-subheading">Create academic year</h3>
          <label>Year name<input value={academicYearName} onChange={(e) => setAcademicYearName(e.target.value)} placeholder="e.g. Academic Year 2027" /></label>
          <label>Start date<input type="date" value={academicYearStart} onChange={(e) => setAcademicYearStart(e.target.value)} /></label>
          <label>End date<input type="date" value={academicYearEnd} onChange={(e) => setAcademicYearEnd(e.target.value)} /></label>
          <label>Status<select value={academicYearStatus} onChange={(e) => setAcademicYearStatus(e.target.value as 'planned' | 'active' | 'closed')}><option value="planned">Planned</option><option value="active">Active</option><option value="closed">Closed</option></select></label>
          <button className="button button-primary" disabled={busy} onClick={createAcademicYear}>Create academic year</button>
        </div>
        <div>
          <h3 className="admin-subheading">Manage terms</h3>
          <label>Academic year<select value={selectedAcademicYearId} onChange={(e) => setSelectedAcademicYearId(e.target.value)}>
            <option value="">Select academic year</option>
            {academicYears.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.status}</option>)}
          </select></label>
          <label>Term name<input value={termName} onChange={(e) => setTermName(e.target.value)} placeholder="e.g. Term 1" /></label>
          <label>Sequence<select value={termSequence} onChange={(e) => setTermSequence(e.target.value)}>{[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <label>Start date<input type="date" value={termStart} onChange={(e) => setTermStart(e.target.value)} /></label>
          <label>End date<input type="date" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} /></label>
          <label>Status<select value={termStatus} onChange={(e) => setTermStatus(e.target.value as 'planned' | 'active' | 'closed')}><option value="planned">Planned</option><option value="active">Active</option><option value="closed">Closed</option></select></label>
          <button className="button button-primary" disabled={busy || !selectedAcademicYearId} onClick={createTerm}>Create term</button>
        </div>
      </div>
      <div className="admin-calendar-lists">
        <div><h3 className="admin-subheading">Academic years</h3>
          {academicYears.map((item) => <div className="admin-list-row" key={item.id}><b>{item.name}</b><span>{item.startDate} – {item.endDate} · {item.status}</span></div>)}
          {!academicYears.length && <p className="muted tiny">No academic years configured.</p>}
        </div>
        <div><h3 className="admin-subheading">Terms</h3>
          {terms.map((item) => <div className="admin-list-row" key={item.id}><b>{item.sequence}. {item.name}</b><span>{item.startDate} – {item.endDate} · {item.status}</span></div>)}
          {!terms.length && <p className="muted tiny">Select an academic year to view its terms.</p>}
        </div>
      </div>
    </section>

    <section className="admin-panel admin-calendar">
      <div className="eyebrow">TEACHING ALLOCATION</div><h2>Assign teachers to class subjects</h2>
      <div className="admin-calendar-grid">
        <div>
          <label>Class<select value={allocationClassId} onChange={(e) => setAllocationClassId(e.target.value)}>{classes.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.grade}</option>)}</select></label>
          <label>Teacher<select value={allocationTeacherId} onChange={(e) => setAllocationTeacherId(e.target.value)}>{users.filter((item) => item.role === 'teacher').map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}</select></label>
          <label>KICD grade offering<select value={allocationSubjectId} onChange={(e) => setAllocationSubjectId(e.target.value)}><option value="">Select an offered learning area</option>{subjectOfferings.filter((item) => !item.pathways.length || item.pathways.includes(classes.find((entry) => entry.id === allocationClassId)?.pathwayCode ?? '')).map((item) => <option key={item.subjectId} value={item.subjectId}>{item.name} · {item.offeringType.replaceAll("_", " ")}{item.pathways.length ? ` · ${item.pathways.join("/")}` : ""}</option>)}</select></label>
          <p className="muted tiny">{subjectOfferings.length} verified KICD offerings for the selected class grade. Senior School pathway-specific subjects require a matching class pathway.</p>
          <button className="button button-primary" disabled={busy || !classes.length || !users.some((item) => item.role === 'teacher')} onClick={createTeacherSubjectAssignment}>Save allocation</button>
        </div>
        <div>
          <h3 className="admin-subheading">Existing allocations</h3>
          {teacherSubjectAssignments.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.subjectName}</b><small>{item.className} · {item.teacherName}</small></div><span>{item.subjectCode}</span></div>)}
          {!teacherSubjectAssignments.length && <p className="muted tiny">No teacher/subject allocations yet.</p>}
        </div>
      </div>
    </section>
    <section className="admin-panel admin-calendar">
      <div className="eyebrow">TIMETABLE</div><h2>Build the class timetable</h2>
      <p className="muted tiny">Periods are linked to an academic term and an approved teacher/subject allocation. The database prevents a class or teacher from being booked twice in the same period.</p>
      <div className="admin-calendar-grid">
        <div>
          <label>Teacher / subject allocation<select value={timetableAssignmentId} onChange={(e) => setTimetableAssignmentId(e.target.value)}><option value="">Select allocation</option>{teacherSubjectAssignments.map((item) => <option key={item.id} value={item.id}>{item.className} · {item.subjectName} · {item.teacherName}</option>)}</select></label>
          <label>Weekday<select value={timetableWeekday} onChange={(e) => setTimetableWeekday(e.target.value)}>{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day,index)=><option key={day} value={index+1}>{day}</option>)}</select></label>
          <label>Period number<input type="number" min="1" max="16" value={timetablePeriod} onChange={(e) => setTimetablePeriod(e.target.value)} /></label>
          <label>Start time<input type="time" value={timetableStart} onChange={(e) => setTimetableStart(e.target.value)} /></label>
          <label>End time<input type="time" value={timetableEnd} onChange={(e) => setTimetableEnd(e.target.value)} /></label>
          <label>Room (optional)<input value={timetableRoom} onChange={(e) => setTimetableRoom(e.target.value)} placeholder="e.g. Lab 2" /></label>
          <button className="button button-primary" disabled={busy || !terms.length || !teacherSubjectAssignments.length} onClick={createTimetableEntry}>Add timetable period</button>
        </div>
        <div>
          <h3 className="admin-subheading">Scheduled periods</h3>
          {timetableEntries.map((item) => <div className="admin-list-row" key={item.id}><div><b>{['','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][item.weekday]} · Period {item.periodNumber}: {item.subjectName}</b><small>{item.className} · {item.teacherName} · {item.startsAt}–{item.endsAt}</small></div><span>{item.room ?? 'No room'}</span></div>)}
          {!timetableEntries.length && <p className="muted tiny">No timetable periods for the selected academic term.</p>}
        </div>
      </div>
    </section>
    {isCurriculumReviewer && <section className="admin-panel admin-calendar">
      <div className="eyebrow">KICD CONTENT GOVERNANCE</div><h2>Curriculum document review</h2>
      <p className="muted tiny">Review source metadata and extracted text before approving an import batch. Publication remains blocked until reuse rights are explicitly recorded as open.</p>
      <div className="admin-calendar-grid">
        <div><label>Source for rights review<select value={rightsSourceId} onChange={(e) => setRightsSourceId(e.target.value)}><option value="">Select source</option>{reviewDocuments.map((item) => <option key={item.sourceId} value={item.sourceId}>{item.sourceTitle}</option>)}</select></label>
          <label>Rights evidence URL<input type="url" value={rightsEvidenceUrl} onChange={(e) => setRightsEvidenceUrl(e.target.value)} placeholder="Official licence or permission statement URL" /></label>
          <label>Review notes<textarea rows={3} value={rightsNotes} onChange={(e) => setRightsNotes(e.target.value)} placeholder="Explain the reuse terms verified and any attribution conditions." /></label>
        </div>
        <div><p className="muted tiny">Only record an open licence when the official rights evidence clearly permits the intended reuse. KICD catalogue visibility alone is not a reuse licence.</p>
          <button className="button button-primary" disabled={!rightsSourceId || reviewBusyId === rightsSourceId} onClick={() => submitSourceRights("open_license")}>Confirm open licence</button>
          <button className="button button-quiet" disabled={!rightsSourceId || reviewBusyId === rightsSourceId} onClick={() => submitSourceRights("permission_required")}>Permission required</button>
          <button className="button button-quiet" disabled={!rightsSourceId || reviewBusyId === rightsSourceId} onClick={() => submitSourceRights("public_metadata_only")}>Metadata only</button>
        </div>
      </div>
      <label>Document and batch review notes<textarea rows={3} value={curriculumReviewNotes} onChange={(e) => setCurriculumReviewNotes(e.target.value)} placeholder="Record what was checked, corrections needed or why the item was rejected." /></label>
      <h3 className="admin-subheading">Acquired documents</h3>
      {reviewDocuments.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.title}</b><small>{item.levelName ?? 'Grade not mapped'} · {item.subjectName ?? 'Subject not mapped'} · {item.rightsStatus} · {item.extractionStatus}</small><small>{item.byteSize ? `${(item.byteSize / 1024 / 1024).toFixed(2)} MB` : 'Size unavailable'} · SHA-256 {item.checksumSha256?.slice(0, 16) ?? 'pending'}…</small><a href={item.canonicalUrl} target="_blank" rel="noreferrer">Open original KICD document ↗</a>{item.warnings?.length > 0 && <small className="muted">Extraction warnings: {item.warnings.join(' · ')}</small>}</div><div className="attendance-controls"><button className="button button-quiet" onClick={() => loadCurriculumPreview(item.id)}>Preview text</button><button className="button button-quiet" disabled={reviewBusyId === item.id || item.extractionStatus !== 'extracted' || item.reviewStatus === 'approved'} onClick={() => submitCurriculumReview('document', item.id, 'approved')}>{item.reviewStatus === 'approved' ? 'Document approved' : 'Approve document'}</button><button className="button button-quiet" disabled={reviewBusyId === item.id} onClick={() => submitCurriculumReview('document', item.id, 'changes_requested')}>Request changes</button><button className="button button-quiet" disabled={reviewBusyId === item.id} onClick={() => submitCurriculumReview('document', item.id, 'rejected')}>Reject document</button></div></div>)}
      {!reviewDocuments.length && <p className="muted tiny">No acquired documents are waiting for review.</p>}
      {curriculumPreview && <div className="panel"><div className="section-heading"><h3>{curriculumPreview.title}</h3><button className="text-button" onClick={() => setCurriculumPreview(null)}>Close preview</button></div><pre className="curriculum-preview">{curriculumPreview.text}</pre>{curriculumPreview.truncated && <p className="muted tiny">Preview truncated. Review the full extracted text on the controlled school server.</p>}</div>}
      <h3 className="admin-subheading">Structured import batches</h3>
      {reviewBatches.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.documentTitle ?? item.sourceTitle}</b><small>{item.sourceVersion} · {item.parserVersion} · rights: {item.rightsStatus ?? 'unknown'} · document review: {item.documentReviewStatus ?? 'not linked'}</small></div><div className="attendance-controls"><button className="button button-quiet" disabled={reviewBusyId === item.id} onClick={() => submitCurriculumReview('batch', item.id, 'changes_requested')}>Request changes</button><button className="button button-quiet" disabled={reviewBusyId === item.id} onClick={() => submitCurriculumReview('batch', item.id, 'rejected')}>Reject batch</button><button className="button button-primary" disabled={reviewBusyId === item.id || item.rightsStatus !== 'open_license' || Boolean(item.documentId && item.documentReviewStatus !== 'approved')} onClick={() => submitCurriculumReview('batch', item.id, 'approved')}>Approve and publish</button></div></div>)}
      {!reviewBatches.length && <p className="muted tiny">No structured import batches are waiting for review.</p>}
    </section>}
    <section className="admin-panel admin-users">
      <div className="section-heading"><div><div className="eyebrow">DIRECTORY</div><h2>School accounts</h2></div><button className="text-button" onClick={refresh}>Refresh</button></div>
      {users.length ? <div className="admin-user-list">{users.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.displayName}</b><small>{item.email}</small></div><span>{item.role} · {item.className ?? 'School-wide'}</span></div>)}</div> : <p className="muted tiny">No accounts available.</p>}
    </section>
    {(message || error) && <div className="toast-area">{message && <div className="success-banner">{message}</div>}{error && <div className="error-banner">{error}</div>}</div>}
  </main>;
}


function TeacherAttendanceRegister({ token, online }: { token: string; online: boolean }) {
  const today = new Date();
  const localDate = [today.getFullYear(), String(today.getMonth()+1).padStart(2,'0'), String(today.getDate()).padStart(2,'0')].join('-');
  const [attendanceDate, setAttendanceDate] = useState(localDate);
  const [students, setStudents] = useState<Array<{ studentId: string; studentName: string; status: 'unmarked' | 'present' | 'absent' | 'late' | 'excused'; note: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (!online || !attendanceDate) return;
    try {
      const result = await api<{ students: typeof students }>(`/teacher/attendance/roster?attendanceDate=${attendanceDate}`, token);
      setStudents(result.students);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the class register.'); }
  }, [token, online, attendanceDate]);
  useEffect(() => { void refresh(); }, [refresh]);
  const update = (studentId: string, patch: Partial<(typeof students)[number]>) =>
    setStudents((current) => current.map((student) => student.studentId === studentId ? { ...student, ...patch } : student));
  const save = async () => {
    if (!students.length || students.some((student) => student.status === 'unmarked')) {
      setError('Mark every learner before saving the daily register.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await api<{ summary: Array<{ status: string; count: number }> }>('/teacher/attendance', token, {
        method: 'POST', body: JSON.stringify({ attendanceDate, records: students.map(({ studentId, status, note }) => ({ studentId, status, note })) })
      });
      setMessage(`Attendance saved. ${result.summary.map((item) => `${item.status}: ${item.count}`).join(' · ')}`);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Attendance could not be saved.'); }
    finally { setBusy(false); }
  };
  const counts = students.reduce((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  return <section className="panel">
    <div className="section-heading"><div><div className="eyebrow">DAILY CLASS REGISTER</div><h2>Attendance</h2><p className="muted">Load the full class roster, mark each learner and save a dated register.</p></div><button className="button button-quiet" onClick={refresh} disabled={!online}>Refresh</button></div>
    {!online && <div className="notice">Attendance recording requires a connection. No offline attendance is claimed as saved.</div>}
    <label>Attendance date<input type="date" value={attendanceDate} onChange={(e) => setAttendanceDate(e.target.value)} /></label>
    <div className="admin-metrics">{['present','absent','late','excused','unmarked'].map((status)=><article className="admin-metric" key={status}><span>{status}</span><strong>{counts[status] ?? 0}</strong></article>)}</div>
    {students.map((student) => <div className="admin-list-row" key={student.studentId}>
      <b>{student.studentName}</b>
      <div className="attendance-controls">
        <select aria-label={`Attendance status for ${student.studentName}`} value={student.status} onChange={(e) => update(student.studentId, { status: e.target.value as typeof student.status })}>
          <option value="unmarked">Unmarked</option><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option>
        </select>
        <input aria-label={`Attendance note for ${student.studentName}`} value={student.note} onChange={(e) => update(student.studentId, { note: e.target.value })} placeholder="Optional note" maxLength={500} />
      </div>
    </div>)}
    {!students.length && <p className="muted tiny">No active learners found in this class, or the register could not be loaded.</p>}
    <button className="button button-primary" disabled={!online || busy || !students.length || students.some((student) => student.status === 'unmarked')} onClick={save}>{busy ? 'Saving register…' : 'Save attendance register'}</button>
    {message && <div className="success-banner">{message}</div>}{error && <div className="error-banner">{error}</div>}
  </section>;
}

function TeacherWorkspace({ token, online, accountKey }: { token: string; online: boolean; accountKey: string }) {
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [resourceTitle, setResourceTitle] = useState('');
  const [resourceSubject, setResourceSubject] = useState('');
  const [resourceContent, setResourceContent] = useState('');
  const [resourcePublished, setResourcePublished] = useState(true);
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [assignmentInstructions, setAssignmentInstructions] = useState('');
  const [assignmentDueAt, setAssignmentDueAt] = useState('');
  const [assignmentStatus, setAssignmentStatus] = useState<'draft' | 'published'>('draft');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    const [cachedResources, cachedAssignments, cachedSubmissions] = await Promise.all([
      getAll(accountKey, 'resources'), getAll(accountKey, 'assignments'), getAll(accountKey, 'submissions')
    ]);
    setResources(cachedResources);
    setAssignments(cachedAssignments);
    setSubmissions(cachedSubmissions);
    if (!online) return;
    try {
      const [inbox, resourceResult, assignmentResult] = await Promise.all([
        api<{ submissions: Submission[] }>('/teacher/submissions', token),
        api<{ resources: Resource[] }>('/teacher/resources', token),
        api<{ assignments: Assignment[] }>('/teacher/assignments', token)
      ]);
      await Promise.all([
        ...resourceResult.resources.map((item) => putOne(accountKey, 'resources', item)),
        ...assignmentResult.assignments.map((item) => putOne(accountKey, 'assignments', item)),
        ...inbox.submissions.map((item) => putOne(accountKey, 'submissions', item))
      ]);
      setSubmissions(inbox.submissions);
      setResources(resourceResult.resources);
      setAssignments(assignmentResult.assignments);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not refresh teacher workspace.'); }
  }, [online, token, accountKey]);
  useEffect(() => { void refresh(); }, [refresh]);

  const createResource = async () => {
    if (!resourceTitle.trim() || !resourceSubject.trim() || !resourceContent.trim()) {
      setError('Enter a title, subject and resource content.'); return;
    }
    setCreating(true); setError(''); setMessage('');
    try {
      await api('/teacher/resources', token, { method: 'POST', body: JSON.stringify({
        title: resourceTitle.trim(), subject: resourceSubject.trim(), content: resourceContent,
        isPublished: resourcePublished
      }) });
      setResourceTitle(''); setResourceSubject(''); setResourceContent('');
      setMessage(resourcePublished ? 'Learning resource published to your class.' : 'Learning resource saved as a draft.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Resource creation failed.'); }
    finally { setCreating(false); }
  };

  const createAssignment = async () => {
    if (!assignmentTitle.trim() || !assignmentInstructions.trim()) {
      setError('Enter an assignment title and instructions.'); return;
    }
    setCreating(true); setError(''); setMessage('');
    const payload: { title: string; instructions: string; status: 'draft' | 'published'; dueAt?: string } = {
      title: assignmentTitle.trim(), instructions: assignmentInstructions, status: assignmentStatus
    };
    if (assignmentDueAt) payload.dueAt = new Date(assignmentDueAt).toISOString();
    try {
      await api('/teacher/assignments', token, { method: 'POST', body: JSON.stringify(payload) });
      setAssignmentTitle(''); setAssignmentInstructions(''); setAssignmentDueAt('');
      setMessage(assignmentStatus === 'published' ? 'Assignment published to your class.' : 'Assignment saved as a draft.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Assignment creation failed.'); }
    finally { setCreating(false); }
  };

  const mark = async (item: Submission) => {
    const score = Number(scores[item.id]);
    const comment = feedback[item.id]?.trim();
    if (!Number.isInteger(score) || score < 0 || score > 100 || !comment) { setError('Enter a score from 0 to 100 and written feedback.'); return; }
    setBusyId(item.id); setError('');
    try {
      await api(`/teacher/submissions/${item.id}/mark`, token, { method: 'PATCH', body: JSON.stringify({ score, feedback: comment }) });
      setMessage('Mark and feedback saved. The student can now retrieve them.'); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Marking failed.'); }
    finally { setBusyId(''); }
  };

  return <main className="teacher-layout">
    <div className="section-heading"><div><div className="eyebrow">GRADE 10A · TEACHER</div><h2>Teaching workspace</h2><p className="muted">Create class materials, publish assignments and review learner work.</p></div><button className="button button-quiet" onClick={refresh}>Refresh workspace</button></div>
    {!online && <div className="notice">Authoring and marking require a connection. Previously downloaded class materials remain available from this device.</div>}
    <TeacherAttendanceRegister token={token} online={online} />
    <ActiveTimetable token={token} role="teacher" online={online} />
    <div className="teacher-authoring-grid">
      <section className="panel">
        <div className="eyebrow">LEARNING MATERIALS</div><h2>Create a resource</h2>
        <label>Resource title<input value={resourceTitle} onChange={(e) => setResourceTitle(e.target.value)} placeholder="Lesson or resource title" /></label>
        <label>Subject<input value={resourceSubject} onChange={(e) => setResourceSubject(e.target.value)} placeholder="e.g. Mathematics" /></label>
        <label>Learning content<textarea rows={6} value={resourceContent} onChange={(e) => setResourceContent(e.target.value)} placeholder="Write original learning content for your class." /></label>
        <label className="teacher-check"><input type="checkbox" checked={resourcePublished} onChange={(e) => setResourcePublished(e.target.checked)} /> Publish immediately to students</label>
        <button className="button button-primary" disabled={!online || creating} onClick={createResource}>Save resource</button>
      </section>
      <section className="panel">
        <div className="eyebrow">CLASSWORK</div><h2>Create an assignment</h2>
        <label>Assignment title<input value={assignmentTitle} onChange={(e) => setAssignmentTitle(e.target.value)} placeholder="Assignment title" /></label>
        <label>Instructions<textarea rows={6} value={assignmentInstructions} onChange={(e) => setAssignmentInstructions(e.target.value)} placeholder="Explain what learners need to do." /></label>
        <label>Due date<input type="datetime-local" value={assignmentDueAt} onChange={(e) => setAssignmentDueAt(e.target.value)} /></label>
        <label>Publication<select value={assignmentStatus} onChange={(e) => setAssignmentStatus(e.target.value as 'draft' | 'published')}><option value="draft">Save as draft</option><option value="published">Publish to students</option></select></label>
        <button className="button button-primary" disabled={!online || creating} onClick={createAssignment}>Save assignment</button>
      </section>
    </div>
    <div className="teacher-authoring-grid teacher-lists">
      <section className="panel"><div className="section-heading"><div><div className="eyebrow">YOUR CLASS</div><h2>Resources</h2></div><span className="count-tag">{resources.length}</span></div>
        {resources.length ? resources.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.title}</b><small>{item.subject}</small></div><span>{item.isPublished ? 'Published' : 'Draft'}</span></div>) : <p className="muted tiny">No resources created yet.</p>}
      </section>
      <section className="panel"><div className="section-heading"><div><div className="eyebrow">YOUR CLASS</div><h2>Assignments</h2></div><span className="count-tag">{assignments.length}</span></div>
        {assignments.length ? assignments.map((item) => <div className="admin-list-row" key={item.id}><div><b>{item.title}</b><small>{item.dueAt ? new Date(item.dueAt).toLocaleString() : 'No due date'}</small></div><span>{item.status}</span></div>) : <p className="muted tiny">No assignments created yet.</p>}
      </section>
    </div>
    <div className="section-heading space-top"><div><div className="eyebrow">ASSESSMENT</div><h2>Submission inbox</h2></div><span className="count-tag">{submissions.length} submissions</span></div>
    {submissions.length === 0 ? <div className="empty-card">No student submissions yet. Student work appears here after it reaches the school server.</div> : submissions.map((s) => <article className="teacher-submission" key={s.id}><div className="submission-top"><div><div className="eyebrow">{s.assignmentTitle}</div><h3>{s.studentName}</h3></div><span className={s.status === 'marked' ? 'state-good' : 'state-warn'}>{s.status === 'marked' ? 'Marked' : 'Awaiting review'}</span></div><blockquote>{s.content}</blockquote>
      {s.status === 'submitted' ? <div className="mark-grid"><label>Score / 100<input type="number" min="0" max="100" value={scores[s.id] ?? ''} onChange={(e) => setScores((v) => ({ ...v, [s.id]: e.target.value }))} /></label><label>Feedback<textarea rows={3} value={feedback[s.id] ?? ''} onChange={(e) => setFeedback((v) => ({ ...v, [s.id]: e.target.value }))} placeholder="Give specific feedback…" /></label><button className="button button-primary" disabled={!online || busyId === s.id} onClick={() => mark(s)}>{busyId === s.id ? 'Saving…' : 'Return marked work'}</button></div> : <div className="feedback-box"><b>Returned: {s.score}/100</b><p>{s.feedback}</p></div>}
    </article>)}
    {(message || error) && <div className="toast-area">{message && <div className="success-banner">{message}</div>}{error && <div className="error-banner">{error}</div>}</div>}
  </main>;
}

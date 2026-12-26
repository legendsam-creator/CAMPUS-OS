# CampusOS vertical-slice acceptance checklist

## Identity and access
- [ ] Student and teacher demo identities can sign in.
- [ ] Missing/invalid token returns 401.
- [ ] Student cannot access teacher inbox or marking route (403).
- [ ] Teacher only sees submissions in their assigned school/class.
- [ ] Student can only retrieve their own submissions and class resources.

## Offline client
- [ ] App shell opens after it has been installed/cached.
- [ ] Previously downloaded resource opens without network.
- [ ] Note is stored in IndexedDB before sync is attempted.
- [ ] Assignment draft remains in local IndexedDB after a network interruption while the signed-in app session is active.
- [ ] Offline submission remains pending and UI does not claim server receipt.

## Synchronisation and receipt
- [ ] Reconnection triggers a sync attempt while the app is open.
- [ ] Manual Sync now retries pending commands.
- [ ] Repeated delivery of the same client submission ID creates one server submission.
- [ ] Same idempotency key with different content is rejected with 409.
- [ ] Server receipt includes submission ID, SHA-256 hash, server time, server sequence and HMAC signature.
- [ ] Client removes the pending queue entry only after server acknowledgement.

## Teacher marking and student feedback
- [ ] Teacher sees the student's exact submitted text.
- [ ] Teacher can return a 0–100 score and written feedback.
- [ ] Duplicate marking is rejected unless a future reviewed re-mark workflow is implemented.
- [ ] Student refresh shows the exact returned mark and feedback.

## Release gate
- [ ] Automated API integration tests pass against a dedicated test database.
- [ ] Real-device offline tests pass on the chosen Android/browser versions.
- [ ] Threat model, privacy/DPIA, data ownership, key management, backup/restore and operational reviews complete.
- [ ] No real learner data is used in development or demo environments.

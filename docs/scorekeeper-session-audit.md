# Scorekeeper session diagnostics

Run the additive `scripts/scorekeeper-session-audit.sql` migration before deploying. Use the BASH application database owner to apply it; the application role needs insert/delete if it differs. The authorized daily cleanup job uses the existing `CRON_SECRET` and removes rows older than 14 days; confirm the job after deploying. Never expose this table in the public stats API or grant it to the stats role.

The web editor starts a new random identifier on opening a game; native starts one per editor model. A retried in-flight save keeps its original identifier. No identity persists across games. A session identifies an editor, not a person or a physical phone. Two tabs, or closing and reopening one phone, can yield multiple sessions. Old clients, edits that never reach the server, and conflicts handled locally without sending a save cannot be inferred from this table. Diagnostic writes run independently after scoring, and missing diagnostics do not imply a scoring failure.

From an authorized SQL console, use the game ID to compare sessions and outcomes:

```sql
SELECT recorded_at, session_id, operation, outcome, mutation_id,
       expected_revision, saved_revision
FROM scorekeeper_session_audit
WHERE game_id = 'g221'
ORDER BY recorded_at;
```

An identical outcome for a retried mutation is stored once; the time is the first recorded row's database time. A conflict is a rejected operation and can include a finalized or forfeited game, not necessarily another active editor. Look at session IDs and revisions together; accepted save revisions are populated, while finalization and conflict rows may not have a saved revision. No IP address, passcode, or event payload is written.

Release check on a disposable test game:

1. Open the same version on A and B. Put A offline and edit. Save an edit on B.
2. Reconnect A. Confirm B's save remains and A reports a conflict with its draft retained. If A sends a stale write, the audit should include distinct sessions for B's accepted mutation and A's conflict.
3. Simulate a dropped response after an accepted write, then retry the same mutation. Confirm no duplicate score or audit row. Try a legacy client lacking a session ID and confirm normal scoring.
4. Verify the daily cleanup removes an expired synthetic row while retaining a recent one.

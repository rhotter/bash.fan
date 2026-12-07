import { after } from "next/server"
import { db, schema } from "@/lib/db"

type Attempt = {
  gameId: string
  sessionId: unknown
  mutationId: unknown
  expectedRevision: number | null
  savedRevision: number | null
  operation: "save" | "finalize"
  outcome: "accepted" | "conflict"
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The caller must already have authorized this game. Do not log request content. */
export function auditScorekeeperAttempt(attempt: Attempt): void {
  const { sessionId, mutationId } = attempt
  if (typeof sessionId !== "string" || !UUID.test(sessionId) || typeof mutationId !== "string" || !UUID.test(mutationId)) return
  const { gameId, expectedRevision, savedRevision, operation, outcome } = attempt
  const safeRevision = (n: number | null) => n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null
  after(async () => {
    try {
      await db.insert(schema.scorekeeperSessionAudit).values({
        gameId, sessionId: sessionId.toLowerCase(), mutationId: mutationId.toLowerCase(),
        expectedRevision: safeRevision(expectedRevision), savedRevision: safeRevision(savedRevision), operation, outcome,
      }).onConflictDoNothing()
    } catch {
      // Keep diagnostics independent of the score write, including before the additive migration.
      console.warn("Scorekeeper session audit write failed")
    }
  })
}

import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ after: vi.fn(), insert: vi.fn(), values: vi.fn(), onConflictDoNothing: vi.fn() }))
vi.mock("next/server", () => ({ after: mocks.after }))
vi.mock("@/lib/db", () => ({ db: { insert: mocks.insert }, schema: { scorekeeperSessionAudit: "scorekeeper_session_audit" } }))
import { auditScorekeeperAttempt } from "@/lib/scorekeeper-audit"

const a = { gameId: "test-game", sessionId: "2F4D0CAB-1543-4BB0-9AC2-D004ED1112AA", mutationId: "421731A3-070C-4ED4-A167-058A10610183", expectedRevision: 1, savedRevision: 2, operation: "save", outcome: "accepted" } as const

beforeEach(() => {
  vi.resetAllMocks()
  mocks.insert.mockReturnValue({ values: mocks.values })
  mocks.values.mockReturnValue({ onConflictDoNothing: mocks.onConflictDoNothing })
  mocks.onConflictDoNothing.mockResolvedValue([])
})

describe("scorekeeper session diagnostics", () => {
  it("does not schedule a write for legacy or malformed identifiers", () => {
    auditScorekeeperAttempt({ ...a, sessionId: null })
    auditScorekeeperAttempt({ ...a, mutationId: "not-a-uuid" })
    expect(mocks.after).not.toHaveBeenCalled()
  })
  it("writes only allowed metadata and keeps retries deduplicated", async () => {
    const attempt = { ...a, passcode: "secret", requestBody: { attendance: [] } }
    auditScorekeeperAttempt(attempt)
    await mocks.after.mock.calls[0][0]()
    expect(mocks.values).toHaveBeenCalledWith({ ...a, sessionId: a.sessionId.toLowerCase(), mutationId: a.mutationId.toLowerCase() })
    expect(mocks.onConflictDoNothing).toHaveBeenCalledOnce()
  })
  it("records a conflict separately and tolerates missing telemetry storage", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      mocks.onConflictDoNothing.mockRejectedValueOnce(new Error("missing table"))
      auditScorekeeperAttempt({ ...a, expectedRevision: NaN, savedRevision: null, outcome: "conflict" })
      await expect(mocks.after.mock.calls[0][0]()).resolves.toBeUndefined()
      expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: null, savedRevision: null, outcome: "conflict" }))
      expect(warning).toHaveBeenCalledWith("Scorekeeper session audit write failed")
    } finally { warning.mockRestore() }
  })
})

import SwiftUI

// Preserve every server-owned/legacy state field when editing a native control.
indirect enum ScoringJSON: Codable, Equatable, Sendable {
    case object([String: ScoringJSON]), array([ScoringJSON]), string(String), number(Double), bool(Bool), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([String: ScoringJSON].self) { self = .object(v) }
        else { self = .array(try c.decode([ScoringJSON].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
    var object: [String: ScoringJSON] { if case .object(let v) = self { v } else { [:] } }
    var array: [ScoringJSON] { if case .array(let v) = self { v } else { [] } }
    var text: String { if case .string(let v) = self { v } else { "" } }
    var number: Double { if case .number(let v) = self { v } else { 0 } }
    var flag: Bool { if case .bool(let v) = self { v } else { false } }
    static func int(_ v: Int) -> Self { .number(Double(v)) }
}
typealias ScoringState = [String: ScoringJSON]
struct ScoringPlayer: Codable, Identifiable { let id: Int; let name: String }
struct ScoringPayload: Codable {
    var status: String
    let isPlayoff: Bool
    let periodLength: Int
    var homeRoster: [ScoringPlayer]
    var awayRoster: [ScoringPlayer]
    var subPlayerIds: [Int]
    var state: ScoringState?
    /// Exhibition/tryout games keep their own rosters; older servers omit this.
    var isAdhocGame: Bool?
}
private struct ScoringMutation: Codable {
    let id: String
    let state: ScoringState
    var expected: ScoringState
}
private struct ScoringDraft: Codable {
    let state: ScoringState
    let expected: ScoringState
    let pending: ScoringMutation?
    let payload: ScoringPayload?
    let editingFinal: Bool?
    let pendingFinalize: Bool?
}

@MainActor final class NativeScorekeeper: ObservableObject {
    let game: Game
    let server: URL
    let session: URLSession
    @Published var payload: ScoringPayload?
    @Published var state: ScoringState = [:]
    @Published var busy = false
    @Published var dirty = false
    @Published var conflict = false
    @Published var error: String?
    @Published var activeTimeout: (id: String, home: Bool, started: Date)?
    private var lastPlay: (kind: String, keys: Set<String>, before: ScoringState)?
    var canUndoShots: Bool { lastPlay?.kind == "shots" }
    var undoTitle: String? {
        guard let kind = lastPlay?.kind else { return nil }
        return kind == "shots" ? "Undo shot change" : "Undo \(kind)"
    }

    func undoLastPlay() {
        guard editable, let lastPlay else { return }
        // Restore only the edited fields. Keep the clock, revision and timing journal current.
        change(lastPlay.kind) { state in
            for key in lastPlay.keys { state[key] = lastPlay.before[key] }
        }
        self.lastPlay = nil
    }

    @Published var editingFinal = false
    private(set) var expected: ScoringState = [:]
    private(set) var preview = false
    @Published private(set) var syncing = false
    @Published private(set) var syncIssue: String?
    @Published private(set) var localSaveFailed = false
    /// Finalization was requested offline and runs automatically once the game syncs.
    @Published private(set) var pendingFinalize = false
    private var scheduledSync: Task<Void, Never>?
    private var syncTask: Task<Bool, Never>?
    private var pending: ScoringMutation?
    private var retries = 0
    private var syncActive = true
    var period: Int { Int(state["period"]?.number ?? 0) }
    var isShootout: Bool { period == 5 && payload?.isPlayoff == false }
    var periodTitle: String {
        if isShootout { return "Shootout" }
        if period >= 4 { return period == 4 ? "Overtime" : "Overtime \(period - 3)" }
        return period == 0 ? "Pre-game" : "Period \(period)"
    }
    var periodLength: Int { period == 4 && payload?.isPlayoff != true ? 300 : payload?.periodLength ?? 1200 }
    var running: Bool { state["clockRunning"]?.flag == true }
    var final: Bool { payload?.status == "final" }
    var editable: Bool { payload != nil && !busy && !conflict && (!final || editingFinal) }
    var draftURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appending(path: "ScorekeeperDrafts").appending(path: "\(server.host ?? "server")-\(game.id).json")
    }
    init(game: Game, server: URL, cookies: [HTTPCookie], session: URLSession? = nil) {
        self.game = game; self.server = server
        if let session { self.session = session }
        else {
            let config = URLSessionConfiguration.ephemeral
            // Ephemeral cookie storage is discarded with this scorekeeper session.
            cookies.forEach { config.httpCookieStorage?.setCookie($0) }
            config.requestCachePolicy = .reloadIgnoringLocalCacheData
            self.session = URLSession(configuration: config)
        }
    }
    func clock(at date: Date = .now) -> Int {
        let seconds = state["clockSeconds"]?.number ?? 0
        let start = state["clockStartedAt"]?.number ?? 0
        return max(0, Int(ceil(seconds - (running && start > 0 ? (date.timeIntervalSince1970 * 1000 - start) / 1000 : 0))))
    }
    static func time(_ seconds: Int) -> String { String(format: "%d:%02d", max(0, seconds) / 60, max(0, seconds) % 60) }
    func roster(_ home: Bool) -> [ScoringPlayer] { (home ? payload?.homeRoster : payload?.awayRoster) ?? [] }
    func team(_ home: Bool) -> String { home ? game.homeTeam : game.awayTeam }
    func slug(_ home: Bool) -> String { (home ? game.homeSlug : game.awaySlug) ?? "" }
    func name(_ id: Int) -> String { (roster(false) + roster(true)).first { $0.id == id }?.name ?? "Player #\(id)" }
    func list(_ key: String) -> [ScoringState] { state[key]?.array.map(\.object) ?? [] }
    /// Penalties currently being served, soonest release first. Misconducts (10 min) are not timed here.
    func activePenalties(at date: Date = .now) -> [ActivePenalty] {
        guard period > 0, !isShootout else { return [] }
        let regulation = payload?.periodLength ?? 1200, overtime = payload?.isPlayoff == true ? regulation : 300
        let currentClock = clock(at: date)
        let now = Self.elapsed(period: period, clockSeconds: currentClock, regulation: regulation, overtime: overtime)
        return list("penalties").compactMap { penalty -> ActivePenalty? in
            let minutes = Int(penalty["minutes"]?.number ?? 0)
            guard minutes > 0, minutes <= 5, (penalty["endedByGoalId"]?.text ?? "").isEmpty else { return nil }
            let start = Self.elapsed(period: Int(penalty["period"]?.number ?? 1), clockSeconds: GameLive.clockSeconds(penalty["clock"]?.text ?? "0:00"), regulation: regulation, overtime: overtime)
            guard start <= now else { return nil }
            let adjusted = Int(penalty["adjustedEndElapsed"]?.number ?? 0)
            let remaining = min((adjusted > 0 ? adjusted : start + minutes * 60) - now, minutes * 60)
            return remaining > 0 ? ActivePenalty(penalty: penalty, remaining: remaining, releaseClock: currentClock >= remaining ? currentClock - remaining : nil) : nil
        }.sorted { $0.remaining < $1.remaining }
    }
    /// `true` when the home team has the man advantage, `false` for away, `nil` at even strength.
    func powerPlayHome(at date: Date = .now) -> Bool? {
        let active = activePenalties(at: date)
        let homeCount = active.filter { $0.penalty["team"]?.text == slug(true) }.count
        return homeCount * 2 == active.count ? nil : homeCount * 2 < active.count
    }
    /// Goals and shots per period (P1, P2, P3, OT) for one team.
    func periodStats(_ home: Bool) -> (goals: [Int], shots: [Int]) {
        var goals = [0, 0, 0, 0]
        for goal in list("goals") where goal["team"]?.text == slug(home) {
            goals[max(0, min(3, Int(goal["period"]?.number ?? 1) - 1))] += 1
        }
        let recorded = ids(home ? "homeShots" : "awayShots")
        return (goals, (0..<4).map { recorded.indices.contains($0) ? recorded[$0] : 0 })
    }
    func cancelPendingFinalize() {
        pendingFinalize = false
        if !dirty { syncIssue = nil }
        updateDraft()
    }

    private func updateDraft() {
        guard !preview else { return }
        if dirty || pendingFinalize { persist() }
        else { try? FileManager.default.removeItem(at: draftURL); localSaveFailed = false }
    }
    static func elapsed(period: Int, clockSeconds: Int, regulation: Int, overtime: Int) -> Int {
        min(3, period - 1) * regulation + max(0, period - 4) * overtime + (period <= 3 ? regulation : overtime) - clockSeconds
    }
    func ids(_ key: String) -> [Int] { state[key]?.array.map { Int($0.number) } ?? [] }
    func score(_ home: Bool) -> Int {
        let goals = list("goals").filter { $0["team"]?.text == slug(home) && (payload?.isPlayoff == true || ($0["period"]?.number ?? 0) <= 4) }.count
        let shootout = state["shootout"]?.object ?? [:]
        let own = shootout[home ? "homeAttempts" : "awayAttempts"]?.array.filter { $0.object["scored"]?.flag == true }.count ?? 0
        let other = shootout[home ? "awayAttempts" : "homeAttempts"]?.array.filter { $0.object["scored"]?.flag == true }.count ?? 0
        return goals + (own > other ? 1 : 0)
    }
    func request(_ suffix: String, method: String = "GET", body: ScoringState? = nil, headers: [String: String] = [:], query: [URLQueryItem] = []) async throws -> ScoringState {
        guard !preview else { throw URLError(.notConnectedToInternet) }
        let url = server.appending(path: "api/bash/scorekeeper/\(game.id)/\(suffix)")
        var request = URLRequest(url: query.isEmpty ? url : url.appending(queryItems: query))
        request.httpMethod = method
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (key, value) in headers { request.setValue(value, forHTTPHeaderField: key) }
        if let body { request.httpBody = try JSONEncoder().encode(body) }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        let json = (try? JSONDecoder().decode(ScoringState.self, from: data)) ?? [:]
        guard (200..<300).contains(response.statusCode) else {
            if response.statusCode == 409 { conflict = true }
            throw NSError(domain: "Scorekeeper", code: response.statusCode, userInfo: [NSLocalizedDescriptionKey: json["error"]?.text ?? "Could not load scorekeeper (\(response.statusCode))."])
        }
        if method != "GET", json["ok"]?.flag != true {
            throw NSError(domain: "Scorekeeper", code: 0, userInfo: [NSLocalizedDescriptionKey: "The server did not confirm this change. Reload to check its status."])
        }
        return json
    }
    func load(discardDraft: Bool = false) async {
        guard !busy, syncTask == nil, !preview else { return }
        scheduledSync?.cancel()
        busy = true
        defer { busy = false; scheduleSync() }
        let draft = discardDraft ? nil : (try? Data(contentsOf: draftURL)).flatMap { try? JSONDecoder().decode(ScoringDraft.self, from: $0) }
        do {
            let json = try await request("native")
            let data = try JSONEncoder().encode(json)
            var payload = try JSONDecoder().decode(ScoringPayload.self, from: data)
            if payload.state == nil && payload.status != "final" {
                let started = try await request("start", method: "POST")
                payload.state = started["state"]?.object
            }
            guard let remote = payload.state else { throw NSError(domain: "Scorekeeper", code: 0, userInfo: [NSLocalizedDescriptionKey: "This game has no recorded scoring state."]) }
            lastPlay = nil; activeTimeout = nil
            self.payload = payload; state = remote; expected = remote; pending = nil
            conflict = false; dirty = false; error = nil; syncIssue = nil; editingFinal = false
            pendingFinalize = false
            if discardDraft { try? FileManager.default.removeItem(at: draftURL) }
            else if let draft {
                let queued = draft.pendingFinalize == true
                let saved = draft.pending == nil && Self.comparable(draft.state) == Self.comparable(draft.expected)
                if queued && saved && final {
                    // The server completed finalization before this phone got its response.
                    updateDraft()
                } else if Self.comparable(draft.state) == Self.comparable(remote), draft.pending == nil {
                    pendingFinalize = queued && !final
                    updateDraft()
                } else {
                    state = draft.state; expected = draft.expected; pending = draft.pending; dirty = true
                    editingFinal = draft.editingFinal == true
                    let ownPendingWrite = pending.map { Self.matches($0, remote: remote) } ?? false
                    conflict = (!ownPendingWrite && Self.comparable(remote) != Self.comparable(expected)) || (payload.status == "final" && !editingFinal)
                    pendingFinalize = queued && !conflict && !final
                    if conflict { error = "The server has newer changes. Your local draft is retained. Reload the server version before scoring." }
                }
            }
        } catch {
            if let draft, let cached = draft.payload, (error as NSError).domain == NSURLErrorDomain {
                payload = cached; state = draft.state; expected = draft.expected; pending = draft.pending
                editingFinal = draft.editingFinal == true
                pendingFinalize = draft.pendingFinalize == true && !final
                dirty = draft.pending != nil || Self.comparable(draft.state) != Self.comparable(draft.expected)
                syncIssue = "Offline · changes saved on this phone"
            } else { self.error = error.localizedDescription }
        }
    }
    private static func matches(_ mutation: ScoringMutation, remote: ScoringState) -> Bool {
        // A response may be lost after the write committed. Recognize only our exact snapshot.
        func content(_ state: ScoringState) -> ScoringState {
            comparable(state).filter { !["revision", "lastMutationId"].contains($0.key) }
        }
        return comparable(mutation.state) == comparable(remote)
            || (content(mutation.state) == content(remote) && remote["lastMutationId"]?.text == mutation.id)
    }
    static func comparable(_ state: ScoringState) -> ScoringState { state.filter { $0.key != "timing" } }
    func change(_ kind: String = "clock", _ edit: (inout ScoringState) -> Void) {
        guard editable else { return }
        let before = state
        let captureClock = clock()
        var next = state
        edit(&next)
        guard next != before else { return }
        if pendingFinalize && !dirty { syncIssue = nil }
        pendingFinalize = false
        state = next
        if let activeTimeout, running || before["period"] != next["period"] ||
            (before["timeouts"] != next["timeouts"] && !list("timeouts").contains(where: { $0.idString == activeTimeout.id })) {
            self.activeTimeout = nil
        }
        let now = Date.now.timeIntervalSince1970 * 1000
        state["updatedAt"] = .number(max(now.rounded(), (before["updatedAt"]?.number ?? 0) + 1))
        var timing = state["timing"]?.object ?? [:]
        var entries = timing["entries"]?.array ?? []
        let changedKeys = Set(before.keys).union(state.keys).filter { before[$0] != state[$0] }
        let changedBefore = before.filter { changedKeys.contains($0.key) }
        let changedAfter = state.filter { changedKeys.contains($0.key) }
        let playKeys = changedKeys.subtracting(["updatedAt", "clockRunning", "clockStartedAt", "clockSeconds"])
        if ["goal", "penalty", "shots"].contains(kind) && state["goalieShotsAgainst"] == before["goalieShotsAgainst"] {
            lastPlay = (kind, playKeys, before.filter { playKeys.contains($0.key) })
        } else if !playKeys.isEmpty {
            lastPlay = nil
        }
        if kind != "clock" || !changedKeys.isDisjoint(with: ["period", "clockSeconds", "clockRunning", "clockStartedAt"]) {
        entries.append(.object(["id": .string(UUID().uuidString), "kind": .string(kind), "action": .string("change"), "capturedAt": .number(now.rounded()), "recordedAt": .number(now.rounded()), "source": .string("device"), "period": .int(Int(before["period"]?.number ?? 0)), "clockSeconds": .int(captureClock), "details": .object(["client": .string("ios"), "before": .object(changedBefore), "after": .object(changedAfter)])]))
        }
        timing["version"] = .int(1); timing["entries"] = .array(entries)
        if running && period > 0 {
            timing["hasPlayStarted"] = .bool(true)
            if timing["firstPlayStartedAt"] == nil { timing["firstPlayStartedAt"] = .number(now.rounded()) }
        }
        state["timing"] = .object(timing); dirty = true; persist(); scheduleSync()
    }
    func persist() {
        guard !preview else { return }
        do {
            try FileManager.default.createDirectory(at: draftURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(ScoringDraft(state: state, expected: expected, pending: pending, payload: payload, editingFinal: editingFinal, pendingFinalize: pendingFinalize))
                .write(to: draftURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            localSaveFailed = false
        } catch { localSaveFailed = true }
    }
    func scheduleSync(after delay: Double = 0.6) {
        scheduledSync?.cancel()
        guard syncActive, dirty || pendingFinalize, !final, !conflict, !busy else { return }
        scheduledSync = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            guard let self else { return }
            self.scheduledSync = nil
            _ = await self.save()
        }
    }
    func setSyncActive(_ active: Bool) {
        syncActive = active
        if active { scheduleSync(after: 0) } else { scheduledSync?.cancel() }
    }
    func save() async -> Bool {
        if pendingFinalize {
            guard !busy, !conflict else { return false }
            await finalize()
            return final
        }
        return await saveChanges()
    }
    private func saveChanges() async -> Bool {
        scheduledSync?.cancel()
        guard !conflict, !final else { return false }
        if let syncTask { return await syncTask.value }
        guard dirty else { return true }
        if preview { expected = state; dirty = false; return true }
        let task = Task { [self] in
            syncing = true
            defer { syncing = false; syncTask = nil }
            while dirty {
                guard await sendSnapshot() else { return false }
            }
            return true
        }
        syncTask = task
        return await task.value
    }
    private func sendSnapshot() async -> Bool {
        do {
            var mutation: ScoringMutation
            if var retry = pending {
                let remotePayload = try await request("native")
                guard let remote = remotePayload["state"]?.object,
                      remotePayload["status"]?.text != "final", remote["finalizationPending"] == nil,
                      Self.comparable(remote) == Self.comparable(retry.expected) || Self.matches(retry, remote: remote) else {
                    conflict = true
                    throw NSError(domain: "Scorekeeper", code: 409, userInfo: [NSLocalizedDescriptionKey: "The server has newer changes. Your local draft is retained. Reload before scoring."])
                }
                // Retry the same mutation against its acknowledged state when only the response was lost.
                retry.expected = remote
                mutation = retry
            } else {
                mutation = ScoringMutation(id: UUID().uuidString, state: state, expected: expected)
            }
            // Older drafts can have a one-sided shootout, including the pending PUT.
            // Repair only an unaccepted write. Never modify an acknowledged retry.
            if !Self.matches(mutation, remote: mutation.expected),
               let repaired = Self.repairShootout(mutation.state) {
                mutation = ScoringMutation(id: UUID().uuidString, state: repaired, expected: mutation.expected)
            }
            if let repaired = Self.repairShootout(state) { state = repaired }
            pending = mutation; persist()
            let reply = try await request("state", method: "PUT", body: [
                "state": .object(mutation.state), "expectedState": .object(mutation.expected),
                "expectedRevision": mutation.expected["revision"] ?? .int(0), "mutationId": .string(mutation.id)
            ])
            var acknowledged = mutation.state
            if let revision = reply["revision"] {
                acknowledged["revision"] = revision; acknowledged["lastMutationId"] = .string(mutation.id)
                state["revision"] = revision; state["lastMutationId"] = .string(mutation.id)
            }
            let sentIDs = Set(mutation.state["timing"]?.object["entries"]?.array.map { $0.object["id"]?.text ?? "" } ?? [])
            if var timing = acknowledged["timing"]?.object { timing["entries"] = .array([]); acknowledged["timing"] = .object(timing) }
            if var timing = state["timing"]?.object {
                timing["entries"] = .array((timing["entries"]?.array ?? []).filter { !sentIDs.contains($0.object["id"]?.text ?? "") })
                state["timing"] = .object(timing)
            }
            expected = acknowledged; pending = nil
            dirty = Self.comparable(state) != Self.comparable(acknowledged)
            syncIssue = nil; retries = 0
            updateDraft()
            return true
        } catch {
            persist()
            let failure = error as NSError
            if conflict { self.error = error.localizedDescription; syncIssue = nil }
            else if failure.domain == NSURLErrorDomain || failure.code >= 500 || (failure.domain == "Scorekeeper" && failure.code == 0) {
                syncIssue = failure.domain == NSURLErrorDomain ? "Offline · changes saved on this phone" : "Sync interrupted · retrying automatically"
                retries += 1
                scheduleSync(after: min(30, pow(2, Double(min(retries, 5)))))
            } else {
                pending = nil; persist()
                syncIssue = "Couldn’t sync · \(error.localizedDescription)"
            }
            return false
        }
    }
    func goalieShots(_ home: Bool) -> (goalies: Set<Int>, faced: Int, assigned: Int, missing: Int) {
        var goalies = Set(list("goalieChanges").filter { $0["team"]?.text == slug(home) }.flatMap {
            [Int($0["outGoalieId"]?.number ?? 0), Int($0["inGoalieId"]?.number ?? 0)]
        })
        goalies.insert(Int(state[home ? "homeGoalieId" : "awayGoalieId"]?.number ?? 0))
        goalies.remove(0)
        let emptyNet = list("goals").filter {
            $0["team"]?.text == slug(!home) && (payload?.isPlayoff == true || ($0["period"]?.number ?? 0) <= 4)
                && $0["flags"]?.array.contains(.string("ENG")) == true
        }.count
        let faced = ids(home ? "awayShots" : "homeShots").reduce(0, +) - emptyNet
        let values = goalies.compactMap { state["goalieShotsAgainst"]?.object[String($0)]?.number }
        return (goalies, faced, values.reduce(0) { $0 + Int($1) }, goalies.count - values.count)
    }

    var finalizationIssue: String? {
        for side in [false, true] {
            let goalie = Int(state[side ? "homeGoalieId" : "awayGoalieId"]?.number ?? 0)
            let attendance = ids(side ? "homeAttendance" : "awayAttendance")
            guard goalie > 0, attendance.contains(goalie) else { return "Select a present goalie for \(team(side))." }
            let stats = periodStats(side)
            if stats.shots.reduce(0, +) < stats.goals.reduce(0, +) {
                return "\(team(side)) needs at least one shot for each goal. Check shots by period."
            }
            let allocation = goalieShots(side)
            guard allocation.goalies.isSubset(of: attendance) else { return "Check attendance for all \(team(side)) goalies." }
            // The server can infer a split only when none of the team's entries are set.
            if allocation.missing > 0 && allocation.missing < allocation.goalies.count {
                return "Enter shots for every \(team(side)) goalie or clear all entries for automatic calculation."
            }
            if allocation.assigned > allocation.faced || (allocation.missing == 0 && allocation.assigned != allocation.faced) {
                return "\(team(side)) goalie shots must total \(allocation.faced), excluding empty-net goals."
            }
        }
        return nil
    }

    func finalize() async {
        guard !busy, !conflict else { return }
        if let issue = finalizationIssue {
            cancelPendingFinalize()
            error = issue
            return
        }
        let stars = ids("threeStars").filter { $0 > 0 }
        if !stars.isEmpty && (stars.count != 3 || Set(stars).count != 3) {
            cancelPendingFinalize()
            error = "Select three different stars, or clear all three selections."; return
        }
        let retry = pendingFinalize
        pause()
        busy = true
        defer {
            busy = false
            if pendingFinalize { scheduleSync(after: min(30, pow(2, Double(min(retries, 5))))) }
        }
        if !final {
            pendingFinalize = true
            persist()
            guard await saveChanges() else {
                if conflict || pending == nil { cancelPendingFinalize() }
                return
            }
        }
        do {
            if !preview {
                if retry {
                    // A lost POST response must not cause a second stats rebuild.
                    let remote = try await request("native")
                    guard let status = remote["status"]?.text, case .object(let saved) = remote["state"] else {
                        throw URLError(.badServerResponse)
                    }
                    if status == "final" {
                        state = saved
                        completeFinalization()
                        return
                    }
                }
                if final {
                    _ = try await request("finalize", method: "POST", body: ["state": .object(state), "expectedState": .object(expected)])
                } else {
                    _ = try await request("finalize", method: "POST", headers: ["x-state-updated-at": String(Int(state["updatedAt"]?.number ?? 0)), "x-state-revision": String(Int(state["revision"]?.number ?? 0))])
                }
            }
            completeFinalization()
        } catch {
            let failure = error as NSError
            if !final && (failure.domain == NSURLErrorDomain || (failure.domain == "Scorekeeper" && failure.code == 0)) {
                retries += 1
                syncIssue = "Couldn’t confirm finalization · retrying automatically"
                persist()
            } else {
                cancelPendingFinalize()
                self.error = error.localizedDescription
            }
        }
    }
    private func completeFinalization() {
        lastPlay = nil; activeTimeout = nil
        payload?.status = "final"
        dirty = false
        editingFinal = false
        pendingFinalize = false
        error = nil
        syncIssue = nil
        retries = 0
        expected = state
        updateDraft()
    }
    var readyToStart: Bool {
        [false, true].allSatisfy { home in
            let attendance = ids(home ? "homeAttendance" : "awayAttendance")
            let goalie = Int(state[home ? "homeGoalieId" : "awayGoalieId"]?.number ?? 0)
            return !attendance.isEmpty && goalie > 0 && attendance.contains(goalie)
        }
    }
    func startGame() {
        guard period == 0, readyToStart else { return }
        setPeriod(1)
    }
    func pause() {
        let seconds = clock()
        change { $0["clockSeconds"] = .int(seconds); $0["clockRunning"] = .bool(false); $0["clockStartedAt"] = .null }
    }
    func toggleClock() {
        if running { pause() }
        else { change { $0["clockRunning"] = .bool(true); $0["clockStartedAt"] = .number((Date.now.timeIntervalSince1970 * 1000).rounded()) } }
    }
    func setPeriod(_ value: Int) {
        change {
            $0["period"] = .int(value); $0["clockSeconds"] = .int(value == 4 && payload?.isPlayoff != true ? 300 : payload?.periodLength ?? 1200)
            $0["clockRunning"] = .bool(false); $0["clockStartedAt"] = .null
            for key in ["homeShots", "awayShots"] {
                var shots = $0[key]?.array ?? []
                while shots.count < min(4, value) { shots.append(.int(0)) }; $0[key] = .array(shots)
            }
            $0["goaliePulls"] = .array(($0["goaliePulls"]?.array ?? []).map { item in
                var pull = item.object
                if pull["returnedAt"] == .null { pull["returnedAt"] = .string("0:00") }
                return .object(pull)
            })
        }
    }
    // Rule 414 grants two in regulation and one additional timeout for each OT.
    func timeoutsRemaining(_ home: Bool) -> Int {
        guard period > 0, !isShootout else { return 0 }
        let recorded = list("timeouts").filter { $0["team"]?.text == slug(home) }.count
        let counter = Int(state[home ? "homeTimeoutsUsed" : "awayTimeoutsUsed"]?.number ?? 0)
        return max(0, 2 + max(0, period - 3) - max(recorded, counter))
    }

    func callTimeout(home: Bool, at date: Date = .now) {
        guard editable, timeoutsRemaining(home) > 0 else { return }
        if let activeTimeout, date.timeIntervalSince(activeTimeout.started) < 60 { return }
        let id = UUID().uuidString
        let seconds = clock(at: date)
        let event: ScoringState = ["id": .string(id), "team": .string(slug(home)),
                                   "period": .int(period), "clock": .string(Self.time(seconds))]
        change("timeout") { state in
            state["clockSeconds"] = .int(seconds)
            state["clockRunning"] = .bool(false)
            state["clockStartedAt"] = .null
            var values = state["timeouts"]?.array ?? []
            values.append(.object(event))
            state["timeouts"] = .array(values)
            let key = home ? "homeTimeoutsUsed" : "awayTimeoutsUsed"
            state[key] = .int(Int(state[key]?.number ?? 0) + 1)
        }
        activeTimeout = (id, home, date)
    }
    private static func repairShootout(_ snapshot: ScoringState) -> ScoringState? {
        guard case .object(var shootout) = snapshot["shootout"],
              shootout["homeAttempts"] == nil || shootout["awayAttempts"] == nil else { return nil }
        var repaired = snapshot
        for key in ["homeAttempts", "awayAttempts"] where shootout[key] == nil {
            shootout[key] = .array([])
        }
        repaired["shootout"] = .object(shootout)
        return repaired
    }

    func recordAttempt(home: Bool, player: Int, scored: Bool) {
        guard isShootout, player > 0 else { return }
        change("shootout") { state in
            state["period"] = .int(5); state["clockRunning"] = .bool(false); state["clockStartedAt"] = .null
            var shootout = state["shootout"]?.object ?? [:]
            let opponent = home ? "awayAttempts" : "homeAttempts"
            if shootout[opponent] == nil { shootout[opponent] = .array([]) }
            let key = home ? "homeAttempts" : "awayAttempts"
            var attempts = shootout[key]?.array ?? []
            attempts.append(.object(["playerId": .int(player), "scored": .bool(scored)]))
            shootout[key] = .array(attempts)
            state["shootout"] = .object(shootout)
        }
    }
    func shot(_ home: Bool, delta: Int, in targetPeriod: Int? = nil) {
        let target = targetPeriod ?? period
        guard target > 0, target <= period, target <= 4 || payload?.isPlayoff == true else { return }
        let key = home ? "homeShots" : "awayShots"
        change("shots") { state in
            var shots = state[key]?.array ?? []; let index = min(3, target - 1)
            while shots.count <= index { shots.append(.int(0)) }
            shots[index] = .int(max(0, Int(shots[index].number) + delta)); state[key] = .array(shots)
        }
    }
    func moveShot(from home: Bool, period target: Int) {
        guard target > 0, target <= min(period, 4) else { return }
        let from = home ? "homeShots" : "awayShots"
        let to = home ? "awayShots" : "homeShots"
        let index = target - 1
        change("shots") { state in
            var source = state[from]?.array ?? []
            guard source.indices.contains(index), source[index].number > 0 else { return }
            var destination = state[to]?.array ?? []
            while destination.count <= index { destination.append(.int(0)) }
            source[index] = .int(Int(source[index].number) - 1)
            destination[index] = .int(Int(destination[index].number) + 1)
            state[from] = .array(source)
            state[to] = .array(destination)
        }
    }

    func remove(_ collection: String, id: String) {
        let kind = collection == "goals" ? "goal" : collection == "penalties" ? "penalty" : "timeout"
        change(kind) { state in
            state[collection] = .array((state[collection]?.array ?? []).filter { $0.object["id"]?.text != id })
            if collection == "goals" {
                state["penalties"] = .array((state["penalties"]?.array ?? []).map { item in
                    var p = item.object
                    if p["endedByGoalId"]?.text == id { p.removeValue(forKey: "endedByGoalId") }
                    return .object(p)
                })
            }
            Self.recomputePenaltyReleases(&state, regulation: payload?.periodLength ?? 1200, overtime: payload?.isPlayoff == true ? payload?.periodLength ?? 1200 : 300)
        }
    }
    func putEvent(_ event: ScoringState, collection: String) {
        change(collection == "goals" ? "goal" : "penalty") { state in
            var events = state[collection]?.array ?? []
            if let i = events.firstIndex(where: { $0.object["id"] == event["id"] }) { events[i] = .object(event) }
            else { events.append(.object(event)) }
            state[collection] = .array(events)
            let attendanceKey = event["team"]?.text == slug(true) ? "homeAttendance" : "awayAttendance"
            var attendance = state[attendanceKey]?.array ?? []
            for key in ["scorerId", "assist1Id", "assist2Id", "playerId"] {
                if let id = event[key], id.number > 0, !attendance.contains(id) { attendance.append(id) }
            }
            state[attendanceKey] = .array(attendance)
            Self.recomputePenaltyReleases(&state, regulation: payload?.periodLength ?? 1200, overtime: payload?.isPlayoff == true ? payload?.periodLength ?? 1200 : 300)
        }
    }
    static func recomputePenaltyReleases(_ state: inout ScoringState, regulation: Int, overtime: Int) {
        func elapsed(_ event: ScoringState) -> Int {
            Self.elapsed(period: Int(event["period"]?.number ?? 1), clockSeconds: GameLive.clockSeconds(event["clock"]?.text ?? "0:00"), regulation: regulation, overtime: overtime)
        }
        var penalties = (state["penalties"]?.array ?? []).map { value -> ScoringState in
            var p = value.object; p.removeValue(forKey: "endedByGoalId"); p.removeValue(forKey: "adjustedEndElapsed"); return p
        }
        let goals = (state["goals"]?.array ?? []).map(\.object).sorted { elapsed($0) < elapsed($1) }
        for goal in goals where goal["flags"]?.array.contains(.string("PPG")) == true {
            let now = elapsed(goal)
            let candidates = penalties.indices.filter { i in
                let p = penalties[i]; let duration = Int(p["minutes"]?.number ?? 0)
                let start = elapsed(p), end = p["adjustedEndElapsed"].map { Int($0.number) } ?? start + duration * 60
                return p["team"] != goal["team"] && p["endedByGoalId"] == nil && [2, 4].contains(duration) && start <= now && end > now
            }.sorted {
                let a = penalties[$0], b = penalties[$1]
                return (a["adjustedEndElapsed"].map { Int($0.number) } ?? elapsed(a) + Int(a["minutes"]?.number ?? 0) * 60) < (b["adjustedEndElapsed"].map { Int($0.number) } ?? elapsed(b) + Int(b["minutes"]?.number ?? 0) * 60)
            }
            if let i = candidates.first {
                if penalties[i]["minutes"]?.number == 4 && penalties[i]["adjustedEndElapsed"] == nil && now < elapsed(penalties[i]) + 120 {
                    penalties[i]["adjustedEndElapsed"] = .int(now + 120)
                } else { penalties[i]["endedByGoalId"] = goal["id"] }
            }
        }
        state["penalties"] = .array(penalties.map(ScoringJSON.object))
    }
}

// Only the floating clock controls use Liquid Glass. The timers are read-only content.
private extension View {
    @ViewBuilder func clockControlSurface<S: Shape>(_ shape: S, tint: Color? = nil) -> some View {
        if #available(iOS 26.0, macOS 26.0, *) {
            glassEffect(.regular.tint(tint).interactive(), in: shape)
        } else if let tint {
            background(tint, in: shape)
        } else {
            background(.regularMaterial, in: shape)
                .overlay(shape.stroke(Color.secondary.opacity(0.35), lineWidth: 1))
        }
    }

    func timerCard(_ color: Color) -> some View {
        let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)
        return self
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(.background, in: shape)
            .overlay(shape.strokeBorder(color.opacity(0.65), lineWidth: 1.5))
    }
}

struct ScorekeeperScreen: View {
    @StateObject private var model: NativeScorekeeper
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    private var scrollHeader: Bool { verticalSizeClass == .compact || dynamicTypeSize.isAccessibilitySize }
    @State private var setupStep = 0
    @State private var reviewing = false
    @State private var closing = false
    @Environment(\.scenePhase) private var scenePhase
    private struct Editor: Identifiable {
        enum Destination {
            case play(home: Bool, scoring: Bool, original: ScoringState?)
            case player(home: Bool), shootout(home: Bool), timeout(ScoringState)
            case clock, penalties, rosters, details, shots
        }
        let id = UUID()
        let destination: Destination
        init(_ destination: Destination) { self.destination = destination }
    }
    @State private var sheet: Editor?
    @State private var confirmClose = false
    @State private var confirmFinalize = false
    @State private var confirmReload = false
    @State private var confirmPeriod = false
    @Environment(\.dismiss) private var dismiss
    init(game: Game, server: URL, cookies: [HTTPCookie]) {
        _model = StateObject(wrappedValue: NativeScorekeeper(game: game, server: server, cookies: cookies))
    }
    init(model: NativeScorekeeper) { _model = StateObject(wrappedValue: model) }
    private var settingUp: Bool { model.period == 0 && !model.final }
    private var finishing: Bool { reviewing || (model.final && !model.editingFinal) }
    var body: some View {
        NavigationStack {
            Group {
                if model.payload == nil {
                    if let error = model.error {
                        ContentUnavailableView { Label("Scorekeeper unavailable", systemImage: "wifi.exclamationmark") } description: { Text(error) } actions: { Button("Retry") { Task { await model.load() } } }
                    } else { ProgressView("Loading scorekeeper…") }
                } else {
                    VStack(spacing: 0) {
                        if !settingUp && !scrollHeader { scoreHeader }
                        List {
                            if !settingUp && scrollHeader {
                                scoreHeader.listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                            }
                            notices
                            Group {
                                if settingUp { setupControls }
                                else if finishing { finishControls }
                                else { gameControls }
                            }.disabled(!model.editable && !(model.final && !model.editingFinal))
                        }.listStyle(.insetGrouped).contentMargins(.top, 8)
                            .contentMargins(.horizontal, 16, for: .scrollContent)
                    }
                }
            }
            .navigationTitle(model.preview ? "Demo scorekeeper" : "Scorekeeper").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { close() }.disabled(model.busy || closing)
                }
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text("Scorekeeper").font(.headline)
                        if model.syncing { Text("Syncing…").font(.caption2).foregroundStyle(.secondary) }
                    }
                }
                if !settingUp && model.payload != nil {
                    ToolbarItem(placement: .primaryAction) {
                        Menu {
                            if model.editable, let title = model.undoTitle {
                                Button(title, systemImage: "arrow.uturn.backward") { model.undoLastPlay() }
                            }
                            Button("Edit rosters", systemImage: "person.2") { sheet = Editor(.rosters) }.accessibilityIdentifier("editRostersMenu")
                            if model.period > 0 && model.editable {
                                Button("Correct shots", systemImage: "plusminus") { sheet = Editor(.shots) }
                            }
                            Button("Game details", systemImage: "list.bullet") { sheet = Editor(.details) }
                            if !finishing && !model.final && model.period > 0 && model.period < 4 {
                                Button(model.period == 3 ? "Start overtime" : "End period \(model.period)") { confirmPeriod = true }
                            }
                            if !finishing && model.period == 4 && model.payload?.isPlayoff != true {
                                Button("Start shootout") { model.pause(); model.change { $0["period"] = .int(5) } }
                            }
                            if !finishing && !model.final && model.isShootout && shootoutAttempts == 0 {
                                Button("Return to overtime") { model.setPeriod(4) }
                            }
                            if !model.final || model.editingFinal {
                                Button(finishing ? "Back to scoring" : "Review and finish", systemImage: "checkmark.circle") {
                                    if !finishing { model.pause() }; reviewing.toggle()
                                }.accessibilityIdentifier("reviewGameMenu")
                            }
                        } label: { Image(systemName: "ellipsis") }.accessibilityLabel("Game options")
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                if model.payload != nil && (settingUp || (finishing && model.editable)) { workflowAction }
            }
        }
        .tint(LeagueStyle.orange)
        .interactiveDismissDisabled(model.dirty || model.pendingFinalize || model.busy || closing)
        .task { model.setSyncActive(true); await model.load() }
        .onDisappear { model.setSyncActive(false) }
        .onChange(of: scenePhase) { _, phase in
            model.setSyncActive(phase == .active)
            if phase == .background && model.dirty && !model.final {
                let handoff = UploadHandoff()
                Task { defer { handoff.end() }; _ = await model.save() }
            }
        }
        .sheet(item: $sheet) { editor in
            switch editor.destination {
            case let .play(home, scoring, original):
                ScoringEventEditor(model: model, home: home, scoring: scoring, original: original)
            case .clock: ScoringClockEditor(model: model)
            case .shots:
                gameEditor("Correct shots") {
                    if model.canUndoShots {
                        Button("Undo shot change", systemImage: "arrow.uturn.backward") { model.undoLastPlay() }
                    }
                    ShotCorrections(model: model)
                }
            case let .player(home): ScoringAddPlayer(model: model, home: home)
            case let .timeout(event): ScoringTimeoutEditor(model: model, timeout: event)
            case let .shootout(home): ScoringShootout(model: model, home: home)
            case .penalties:
                NavigationStack {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        List(model.activePenalties(at: context.date)) { item in
                            penaltyRow(item)
                        }
                    }
                    .navigationTitle("Active penalties")
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { self.sheet = nil } } }
                }
            case .rosters: gameEditor("Rosters") { rosterControls }
            case .details: gameEditor("Game details") { detailControls }
            }
        }
        .confirmationDialog("Leave scorekeeper?", isPresented: $confirmClose, titleVisibility: .visible) {
            if !model.localSaveFailed { Button("Keep draft and close") { dismiss() } }
            Button("Stay here", role: .cancel) {}
        } message: {
            Text(model.localSaveFailed ? "This phone couldn’t keep a backup. Stay here until changes sync." : model.final ? "Your corrections are saved on this phone. Reopen this game to review and finalize them." : "Changes are saved on this phone. Reopen this game to finish syncing.")
        }
        .confirmationDialog(model.final ? "Save corrected final result?" : "Finalize this game?", isPresented: $confirmFinalize, titleVisibility: .visible) {
            Button(model.final ? "Save corrected result" : "Finalize game") { Task { await model.finalize() } }
        } message: { Text("This confirms the final score and updates player and goalie stats.") }
        .confirmationDialog("Discard local draft and reload?", isPresented: $confirmReload, titleVisibility: .visible) {
            Button("Reload server version", role: .destructive) { Task { await model.load(discardDraft: true) } }
        }
        .confirmationDialog("Move to the next period?", isPresented: $confirmPeriod, titleVisibility: .visible) {
            Button("Start \(model.period == 3 ? "overtime" : "next period")") { model.setPeriod(model.period + 1) }
        } message: { Text("The clock will reset and remain paused.") }
    }
    private func gameEditor<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            List {
                notices
                content().disabled(!model.editable)
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { sheet = nil } } }
        }.tint(LeagueStyle.orange)
    }
    private func close() {
        closing = true
        Task {
            if (model.dirty || model.pendingFinalize) && !model.final && !model.conflict { _ = await model.save() }
            closing = false
            if model.dirty || model.pendingFinalize { confirmClose = true } else { dismiss() }
        }
    }
    @ViewBuilder private var notices: some View {
        if model.editingFinal {
            Section { Text("Corrections stay on this phone until you review and finalize them.").font(.footnote).foregroundStyle(.secondary) }
        }
        if model.localSaveFailed {
            Section { Label("This phone couldn’t save a backup. Keep this screen open until changes sync.", systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.red) }
        }
        if let error = model.error {
            Section {
                Text(error).font(.footnote).foregroundStyle(.red)
                if model.conflict { Button("Reload server version", role: .destructive) { confirmReload = true } }
            }
        }
        if model.pendingFinalize {
            Section {
                Label("This game will be finalized automatically when you’re back online.", systemImage: "clock.arrow.circlepath").font(.footnote)
                Button("Cancel finalization") { model.cancelPendingFinalize() }.disabled(model.busy)
            }
        }
        if let issue = model.syncIssue, !model.localSaveFailed {
            Section {
                Label(issue, systemImage: "icloud.slash").font(.footnote).foregroundStyle(.secondary)
                if !model.final { Button("Retry now") { Task { _ = await model.save() } }.disabled(model.syncing) }
            }
        }
    }
    @ViewBuilder private var setupControls: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(setupStep < 2 ? "Who’s playing for \(model.team(setupStep == 1))?" : "Ready for faceoff?").font(.title2.bold())
                Text(setupStep < 2 ? "Mark the players who are here. You can add late arrivals during the game." : "Confirm both starting goalies and add the officials. Period 1 opens with the clock paused.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }.listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
        }
        if setupStep < 2 { attendanceControls(setupStep == 1) }
        else {
            Section("Starting goalies") {
                goaliePicker(false)
                goaliePicker(true)
            }
            Section("Rosters") {
                ForEach([false, true], id: \.self) { side in
                    Button { setupStep = side ? 1 : 0 } label: {
                        LabeledContent(model.team(side), value: "\(model.ids(side ? "homeAttendance" : "awayAttendance").count) present")
                    }.foregroundStyle(.primary)
                }
            }
            officialsControls
            if !model.readyToStart { Section { Text("Select a starting goalie from each team’s attending players.").font(.footnote).foregroundStyle(.secondary) } }
        }
    }
    private var workflowAction: some View {
        HStack(spacing: 16) {
            if settingUp && setupStep > 0 {
                Button("Back") { setupStep -= 1 }.foregroundStyle(.primary)
            } else if finishing && (!model.final || model.editingFinal) {
                Button("Back to scoring") { reviewing = false }.foregroundStyle(.primary)
            }
            Button {
                if settingUp {
                    if setupStep < 2 { setupStep += 1 }
                    else { model.startGame() }
                } else { confirmFinalize = true }
            } label: {
                Text(settingUp ? (setupStep == 0 ? "Next: \(model.team(true))" : setupStep == 1 ? "Next: Game setup" : "Start game") : model.final ? "Finalize correction" : "Finalize game")
                    .fontWeight(.semibold).frame(maxWidth: .infinity)
            }.buttonStyle(.borderedProminent).tint(LeagueStyle.orange).controlSize(.large)
                .accessibilityIdentifier(settingUp ? "setupContinue" : "finalizeGame")
                .disabled(!model.editable || (settingUp && (setupStep < 2 ? model.ids(setupStep == 1 ? "homeAttendance" : "awayAttendance").isEmpty : !model.readyToStart)))
        }.padding(.horizontal, 16).padding(.vertical, 12).background(.bar)
    }
    @ViewBuilder private var finishControls: some View {
        Section {
            if model.final && !model.editingFinal {
                Label("Final result", systemImage: "checkmark.circle.fill").font(.headline)
                Button("Edit final result") { model.editingFinal = true; reviewing = false }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Review the final result").font(.title2.bold())
                    if let issue = model.finalizationIssue { Text(issue).font(.footnote).foregroundStyle(.red) }
                    Text("Check the score and shots. Choose three stars if you’d like.").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            ForEach([false, true], id: \.self) { side in
                LabeledContent(model.team(side), value: "\(model.ids(side ? "homeShots" : "awayShots").reduce(0, +)) shots · \(model.ids(side ? "homeAttendance" : "awayAttendance").count) players")
            }
            if model.editable { Button("Review rosters") { sheet = Editor(.rosters) } }
        }
        Group { detailControls }.disabled(!model.editable)
        recordedPlays.disabled(!model.editable)
    }
    private var scoreHeader: some View {
        VStack(spacing: 10) {
            HStack(spacing: 6) {
                teamScore(false)
                VStack(spacing: 3) {
                    Text(model.final && !model.editingFinal ? "Final" : finishing ? "Review" : model.periodTitle)
                        .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    if !finishing && !model.isShootout {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            let seconds = model.clock(at: context.date)
                            Button {
                                if model.running { model.pause() }
                                sheet = Editor(.clock)
                            } label: {
                                VStack(spacing: 1) {
                                    Text(NativeScorekeeper.time(seconds))
                                        .font(.system(.largeTitle, design: .rounded, weight: .bold))
                                        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                                    Label("Edit clock", systemImage: "pencil")
                                        .font(.caption.weight(.semibold)).foregroundStyle(.blue)
                                }
                                .padding(.horizontal, 6).padding(.vertical, 5)
                                .frame(maxWidth: .infinity)
                                .clockControlSurface(RoundedRectangle(cornerRadius: 20, style: .continuous))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).disabled(!model.editable)
                            .accessibilityLabel("Edit clock, \(NativeScorekeeper.time(seconds))")
                            .accessibilityIdentifier("editClock")
                            .onChange(of: seconds, initial: true) { _, value in
                                if value == 0 && model.running { model.pause() }
                            }
                        }
                    }
                }.frame(maxWidth: .infinity)
                teamScore(true)
            }
            if !finishing && model.editable && model.period > 0 && !model.isShootout && model.clock() > 0 {
                Button { model.toggleClock() } label: {
                    Label(model.running ? "Pause" : "Start clock", systemImage: model.running ? "pause.fill" : "play.fill")
                        .font(.title3.bold()).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 58)
                        .clockControlSurface(Capsule(), tint: model.running
                            ? Color(red: 0.76, green: 0.18, blue: 0.17)
                            : Color(red: 0.015, green: 0.49, blue: 0.29))
                        .contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            if !finishing { timeoutCountdown; activePenalties }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 16).padding(.vertical, 8)
    }
    private var shootoutAttempts: Int {
        let shootout = model.state["shootout"]?.object ?? [:]
        return (shootout["homeAttempts"]?.array.count ?? 0) + (shootout["awayAttempts"]?.array.count ?? 0)
    }
    @ViewBuilder private var timeoutCountdown: some View {
        if let timeout = model.activeTimeout {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let remaining = 60 - Int(context.date.timeIntervalSince(timeout.started))
                if remaining > 0 {
                    HStack(spacing: 10) {
                        timerReadout("Timeout", seconds: remaining, color: .blue)
                        TeamLogo(slug: model.slug(timeout.home), size: 26)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.team(timeout.home)).font(.subheadline.bold()).lineLimit(1)
                            Text("Clock paused").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Button { model.activeTimeout = nil } label: {
                            Image(systemName: "xmark.circle.fill").font(.title2).symbolRenderingMode(.hierarchical)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Dismiss timeout timer")
                    }
                    .timerCard(.blue)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("activeTimeout")
                } else {
                    Color.clear.frame(height: 0).onAppear {
                        if model.activeTimeout?.id == timeout.id { model.activeTimeout = nil }
                    }
                }
            }
        }
    }
    private var activePenalties: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let active = model.activePenalties(at: context.date)
            if !active.isEmpty {
                VStack(spacing: 6) {
                    ForEach(active.prefix(2)) { item in
                        penaltyRow(item)
                    }
                    if active.count > 2 {
                        Button("All \(active.count) active penalties") { sheet = Editor(.penalties) }
                            .font(.footnote)
                    }
                }
            }
        }
    }
    private func timerReadout(_ title: String, seconds: Int, color: Color) -> some View {
        VStack(spacing: 0) {
            Text(title).font(.caption2.weight(.semibold))
            Text(NativeScorekeeper.time(seconds))
                .font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit()
        }
        .frame(minWidth: 72, minHeight: 46)
        .background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: 11))
    }

    private func penaltyRow(_ item: ActivePenalty) -> some View {
        let penalty = item.penalty
        let name = model.name(Int(penalty["playerId"]?.number ?? 0))
        let infraction = penalty["infraction"]?.text ?? "Penalty"
        let team = model.team(penalty["team"]?.text == model.slug(true))
        return HStack(spacing: 9) {
            timerReadout("Penalty", seconds: item.remaining, color: .orange)
            TeamLogo(slug: penalty["team"]?.text, size: 26)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.subheadline.bold()).lineLimit(1)
                Text("\(infraction) · \(Int(penalty["minutes"]?.number ?? 0)) min")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength: 0)
            if let release = item.releaseClock {
                VStack(alignment: .trailing, spacing: 1) {
                    Text("Out at").font(.caption2.weight(.medium)).foregroundStyle(.secondary)
                    Text(NativeScorekeeper.time(release)).font(.headline.monospacedDigit())
                }.fixedSize()
            }
        }
        .timerCard(.orange)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(team), \(name), \(infraction), \(item.remaining / 60) minutes \(item.remaining % 60) seconds left")
        .accessibilityValue(item.releaseClock.map { "Out at \(NativeScorekeeper.time($0))" } ?? "")
        .accessibilityIdentifier("activePenalty")
    }
    private func teamScore(_ home: Bool) -> some View {
        VStack(spacing: 4) {
            TeamLogo(slug: model.slug(home), size: 34)
            Text(model.team(home)).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
            Text("\(model.score(home))").font(.title.bold()).monospacedDigit()
            if !finishing && !model.isShootout {
                // Same one-line slot at every strength so the clock never moves.
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let advantage = model.powerPlayHome(at: context.date) == home
                    let total = model.ids(home ? "homeShots" : "awayShots").reduce(0, +)
                    Text(advantage ? "Power play" : "\(total) shots")
                        .font(.caption2.weight(.semibold)).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .foregroundStyle(advantage ? Color.primary : Color.secondary)
                        .frame(maxWidth: .infinity).padding(.vertical, 3)
                        .background(advantage ? Color.orange.opacity(0.22) : .clear, in: Capsule())
                        .accessibilityIdentifier((home ? "home" : "away") + (advantage ? "PowerPlay" : "ShotTotal"))
                }
            }
        }.frame(maxWidth: .infinity)
    }
    // Keep the same away-left, home-right order as the scoreboard.
    @ViewBuilder private var teamActions: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(spacing: 12) { teamPanel(false); teamPanel(true) }
        } else {
            HStack(alignment: .top, spacing: 10) { teamPanel(false); teamPanel(true) }
        }
    }

    private func teamPanel(_ side: Bool) -> some View {
        let team = model.team(side)
        let pulled = model.list("goaliePulls").contains { $0["team"]?.text == model.slug(side) && $0["returnedAt"] == .null }
        return VStack(spacing: 8) {
            HStack(spacing: 5) {
                TeamLogo(slug: model.slug(side), size: 24)
                Text(team).font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.7)
            }.frame(maxWidth: .infinity, alignment: .center)
            if model.isShootout {
                let attempts = model.state["shootout"]?.object[side ? "homeAttempts" : "awayAttempts"]?.array ?? []
                Text("\(attempts.filter { $0.object["scored"]?.flag == true }.count) of \(attempts.count)")
                    .font(.title3.bold()).monospacedDigit()
                Button {
                    sheet = Editor(.shootout(home: side))
                } label: { actionLabel("Attempt", icon: "plus.circle.fill", primary: true) }
                .accessibilityLabel("Shootout attempt for \(team)")
            } else {
                shotControls(side)
                Button { beginPlay(scoring: true, for: side) } label: {
                    actionLabel("Goal", icon: "plus.circle.fill", primary: true)
                }
                .accessibilityLabel("Goal for \(team)")
                .accessibilityIdentifier(side ? "recordHomeGoal" : "recordGoal")
                Button { beginPlay(scoring: false, for: side) } label: {
                    actionLabel("Penalty", icon: "flag")
                }
                .accessibilityLabel("Penalty for \(team)")
                .accessibilityIdentifier(side ? "recordHomePenalty" : "recordAwayPenalty")
                let left = model.timeoutsRemaining(side)
                Button { model.callTimeout(home: side) } label: {
                    VStack(spacing: 1) {
                        Text(model.activeTimeout?.home == side ? "In timeout" : "Timeout")
                            .font(.subheadline.weight(.semibold))
                        Text("\(left) left").font(.caption.weight(.semibold))
                            .foregroundStyle(left > 0 ? Color.primary : Color.secondary)
                    }
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Color.secondary.opacity(0.1), in: Capsule())
                    .contentShape(Rectangle())
                }
                .disabled(model.activeTimeout != nil || left == 0)
                .accessibilityLabel("Timeout for \(team), \(left) left")
                .accessibilityIdentifier(side ? "recordHomeTimeout" : "recordTimeout")
                Button { togglePull(for: side) } label: {
                    actionLabel(pulled ? "Return goalie" : "Pull goalie", icon: pulled ? "arrow.uturn.backward" : "person.badge.minus")
                }
                .accessibilityLabel("\(pulled ? "Return" : "Pull") goalie for \(team)")
                .accessibilityIdentifier(side ? "homeGoaliePull" : "awayGoaliePull")
            }
        }
        .buttonStyle(.plain)
        .padding(8)
        .frame(maxWidth: .infinity)
        .background(.background, in: RoundedRectangle(cornerRadius: 28))
        .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(.quaternary))
    }

    private func actionLabel(_ title: String, icon: String, primary: Bool = false) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
            Text(title)
        }
        .font(.subheadline.weight(.semibold))
        .lineLimit(1).minimumScaleFactor(0.75)
        .frame(maxWidth: .infinity, minHeight: 44)
        .foregroundStyle(primary ? Color.white : Color.primary)
        .background(primary ? LeagueStyle.orange : Color.secondary.opacity(0.1), in: Capsule())
        .contentShape(Rectangle())
    }

    private func beginPlay(scoring: Bool, for side: Bool) {
        model.pause()
        sheet = Editor(.play(home: side, scoring: scoring, original: nil))
    }

    private func shotControls(_ side: Bool) -> some View {
        let team = model.team(side)
        let shots = model.ids(side ? "homeShots" : "awayShots")
        let index = min(3, model.period - 1)
        let count = shots.indices.contains(index) ? shots[index] : 0
        return HStack(spacing: 0) {
            Button { model.shot(side, delta: -1) } label: {
                Image(systemName: "minus").frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .foregroundStyle(.secondary).disabled(count == 0)
            .accessibilityLabel("Remove shot for \(team)")
            Button { sheet = Editor(.shots) } label: {
                VStack(spacing: 1) {
                    HStack(spacing: 2) {
                        Text(model.period >= 4 ? "OT shots" : "P\(model.period) shots")
                        Image(systemName: "pencil")
                    }.font(.caption2.weight(.semibold)).foregroundStyle(.blue)
                    Text(String(count)).font(.title2.bold()).monospacedDigit()
                }
                .lineLimit(1).minimumScaleFactor(0.65)
                .frame(maxWidth: .infinity, minHeight: 48).contentShape(Rectangle())
            }
            .accessibilityLabel("\(team), \(count) shots")
            .accessibilityHint("Correct shots by period")
            .accessibilityIdentifier(side ? "editHomeShots" : "editAwayShots")
            Button { model.shot(side, delta: 1) } label: {
                Image(systemName: "plus").font(.headline.bold())
                    .frame(width: 44, height: 44)
                    .background(.primary.opacity(0.09), in: Circle()).contentShape(Rectangle())
            }
            .accessibilityLabel("Add shot for \(team)")
            .accessibilityIdentifier(side ? "homeShot" : "awayShot")
        }
    }

    @ViewBuilder private var gameControls: some View {
        if model.isShootout || model.clock() == 0 { periodGuidance }
        if model.period > 0 {
            Section {
                teamActions
                    .frame(maxWidth: .infinity, alignment: .center)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        }
        recordedPlays
        if !model.list("timeouts").isEmpty {
            Section("Timeouts") {
                ForEach(model.list("timeouts"), id: \.idString) { timeout in
                    Button { sheet = Editor(.timeout(timeout)) } label: {
                        HStack {
                            TeamLogo(slug: timeout["team"]?.text, size: 30)
                            Text(timeout["team"]?.text == model.slug(true) ? model.team(true) : model.team(false)).fontWeight(.medium)
                            Spacer()
                            Text("P\(Int(timeout["period"]?.number ?? 1)) · \(timeout["clock"]?.text ?? "")").font(.caption).monospacedDigit().foregroundStyle(.secondary)
                        }.foregroundStyle(.primary)
                    }.tint(Color.primary)
                        .swipeActions { Button("Delete", role: .destructive) { removeTimeout(timeout) } }
                }
            }
        }
        periodStats
        Section {
            Button("Edit rosters") { sheet = Editor(.rosters) }
            Button("Review and finish") { model.pause(); reviewing = true }.accessibilityIdentifier("reviewGame")
        }
    }
    private var periodGuidance: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            if model.isShootout {
                Section("Shootout") {
                    finishGameButton
                }
            } else if model.clock(at: context.date) == 0 {
                Section("\(model.periodTitle) complete") {
                    if model.period < 3 {
                        Button("Start period \(model.period + 1)") { model.setPeriod(model.period + 1) }
                    } else if model.score(false) != model.score(true) {
                        finishGameButton
                    } else if model.period == 3 {
                        Button("Start overtime") { model.setPeriod(4) }
                    } else if model.payload?.isPlayoff != true {
                        Button("Start shootout") {
                            model.pause()
                            model.change { $0["period"] = .int(5) }
                        }
                    } else {
                        Button("Start overtime \(model.period - 2)") { model.setPeriod(model.period + 1) }
                    }
                }
            }
        }
    }
    private var periodStats: some View {
        Section("By period") {
            let showOvertime = model.period >= 4 || [false, true].contains { model.periodStats($0).goals[3] + model.periodStats($0).shots[3] > 0 }
            let columns = showOvertime ? 4 : 3
            Grid(horizontalSpacing: 4, verticalSpacing: 8) {
                GridRow {
                    Text("Goals").frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(0..<columns, id: \.self) { Text($0 == 3 ? "OT" : "\($0 + 1)").frame(width: 36) }
                    Text("T").frame(width: 36)
                }.font(.caption).foregroundStyle(.secondary)
                ForEach([false, true], id: \.self) { side in periodRow(model.team(side), model.periodStats(side).goals, columns) }
                Divider().gridCellUnsizedAxes(.horizontal)
                GridRow { Text("Shots").gridCellColumns(columns + 2).frame(maxWidth: .infinity, alignment: .leading) }
                    .font(.caption).foregroundStyle(.secondary)
                ForEach([false, true], id: \.self) { side in periodRow(model.team(side), model.periodStats(side).shots, columns) }
            }.accessibilityIdentifier("periodStats")
        }
    }
    private func periodRow(_ team: String, _ values: [Int], _ columns: Int) -> some View {
        GridRow {
            Text(team).font(.subheadline).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            ForEach(0..<columns, id: \.self) { Text("\(values[$0])").frame(width: 36) }
            Text("\(values.reduce(0, +))").fontWeight(.semibold).frame(width: 36)
        }.font(.subheadline).monospacedDigit().accessibilityElement(children: .combine)
    }
    private var finishGameButton: some View {
        Button { model.pause(); reviewing = true } label: {
            Text("Review and finish").fontWeight(.semibold).frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent).tint(LeagueStyle.orange).controlSize(.large)
        .accessibilityIdentifier("finishGamePrimary")
    }
    private var plays: [ScoringPlay] {
        let items = model.list("goals").map { ScoringPlay(collection: "goals", value: $0) } + model.list("penalties").map { ScoringPlay(collection: "penalties", value: $0) }
        return items.sorted {
            let p0 = $0.value["period"]?.number ?? 0, p1 = $1.value["period"]?.number ?? 0
            if p0 != p1 { return p0 > p1 }
            return GameLive.clockSeconds($0.value["clock"]?.text ?? "") < GameLive.clockSeconds($1.value["clock"]?.text ?? "")
        }
    }
    private var recordedPlays: some View {
        Section("Recorded plays") {
            if plays.isEmpty { Text("No plays recorded").foregroundStyle(.secondary) }
            ForEach(plays) { item in
                let collection = item.collection
                let play = item.value
                Button {
                    sheet = Editor(.play(home: play["team"]?.text == model.slug(true), scoring: collection == "goals", original: play))
                } label: {
                    HStack {
                        TeamLogo(slug: play["team"]?.text, size: 30)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(model.name(Int(play[collection == "goals" ? "scorerId" : "playerId"]?.number ?? 0))).fontWeight(.medium)
                            Text(collection == "goals" ? "Goal" : "\(play["infraction"]?.text ?? "Penalty") · \(Int(play["minutes"]?.number ?? 0)) min").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text("P\(Int(play["period"]?.number ?? 1)) · \(play["clock"]?.text ?? "")").font(.caption).monospacedDigit().foregroundStyle(.secondary)
                    }.foregroundStyle(.primary)
                }.tint(Color.primary)
                    .swipeActions { Button("Delete", role: .destructive) { model.remove(collection, id: play.idString) } }
            }
        }
    }
    @ViewBuilder private var rosterControls: some View {
        Section("Goalies") { goaliePicker(false); goaliePicker(true) }
        attendanceControls(false)
        attendanceControls(true)
    }
    private func goaliePicker(_ side: Bool) -> some View {
        Picker(model.team(side), selection: Binding(get: { Int(model.state[side ? "homeGoalieId" : "awayGoalieId"]?.number ?? 0) }, set: { setGoalie($0, for: side) })) {
            Text("Select goalie").tag(0)
            ForEach(model.roster(side).filter { model.ids(side ? "homeAttendance" : "awayAttendance").contains($0.id) }) { Text($0.name).tag($0.id) }
        }
    }
    private func attendanceControls(_ home: Bool) -> some View {
        Section {
            Button("Mark all present") { model.change { $0[home ? "homeAttendance" : "awayAttendance"] = .array(model.roster(home).map { .int($0.id) }) } }
            ForEach(model.roster(home)) { player in
                Toggle(isOn: Binding(get: { model.ids(home ? "homeAttendance" : "awayAttendance").contains(player.id) }, set: { present in
                    model.change { state in
                        let key = home ? "homeAttendance" : "awayAttendance"
                        var ids = state[key]?.array ?? []; ids.removeAll { Int($0.number) == player.id }
                        if present { ids.append(.int(player.id)) }; state[key] = .array(ids)
                        let goalieKey = home ? "homeGoalieId" : "awayGoalieId"
                        if !present && state[goalieKey] == .int(player.id) && model.period == 0 { state[goalieKey] = .null }
                    }
                })) {
                    HStack { Text(player.name); if model.payload?.subPlayerIds.contains(player.id) == true { Text("Sub").font(.caption).foregroundStyle(.secondary) } }
                }.tint(LeagueStyle.orange)
            }
            Button(model.payload?.isAdhocGame == true ? "Add player" : "Add substitute") { sheet = Editor(.player(home: home)) }.disabled(model.final)
        } header: { Text("\(model.team(home)) · \(model.ids(home ? "homeAttendance" : "awayAttendance").count) present") }
    }
    private var officialsControls: some View {
        Section("Officials") {
            officialField("Referee 1", key: "ref1"); officialField("Referee 2", key: "ref2"); officialField("Scorekeeper", key: "scorekeeper")
        }
    }
    @ViewBuilder private var detailControls: some View {
        Section("Three stars") {
            ForEach(0..<3) { index in
                Picker("\(index + 1)\(index == 0 ? "st" : index == 1 ? "nd" : "rd") star", selection: Binding(get: {
                    let values = model.ids("threeStars"); return values.indices.contains(index) ? values[index] : 0
                }, set: { id in
                    model.change { state in
                        var stars = state["threeStars"]?.array ?? []; while stars.count < 3 { stars.append(.int(0)) }
                        stars[index] = .int(id); state["threeStars"] = stars.allSatisfy { $0.number == 0 } ? .null : .array(stars)
                    }
                })) {
                    Text("Not selected").tag(0)
                    ForEach(model.roster(false) + model.roster(true)) { player in
                        HStack(spacing: 10) {
                            TeamLogo(slug: model.slug(model.roster(true).contains { $0.id == player.id }), size: 30)
                            Text(player.name)
                        }.tag(player.id)
                    }
                }.pickerStyle(.navigationLink)
            }
        }
        Section("Notes") {
            TextField("Game notes", text: Binding(get: { model.state["notes"]?.text ?? "" }, set: { value in model.change { $0["notes"] = .string(value) } }), axis: .vertical).lineLimit(3...8)
        }
        if model.period > 0 { ShotCorrections(model: model) }
        if !model.list("goalieChanges").isEmpty || model.state["goalieShotsAgainst"]?.object.isEmpty == false { goalieAllocation }
        officialsControls
    }
    private var goalieIDs: [Int] {
        let starters = [Int(model.state["homeGoalieId"]?.number ?? 0), Int(model.state["awayGoalieId"]?.number ?? 0)]
        let substitutes = model.list("goalieChanges").flatMap { [Int($0["outGoalieId"]?.number ?? 0), Int($0["inGoalieId"]?.number ?? 0)] }
        return Set(starters + substitutes).filter { $0 > 0 }.sorted()
    }
    private var goalieAllocation: some View {
        Section("Shots faced by goalie") {
            Text("For games with goalie changes, enter each goalie’s total shots against before finalizing.").font(.footnote).foregroundStyle(.secondary)
            ForEach([false, true], id: \.self) { side in
                let split = model.goalieShots(side)
                if split.goalies.count > 1 {
                    let difference = split.faced - split.assigned
                    Text("\(model.team(side)) · \(abs(difference)) shots \(difference < 0 ? "over total" : "unassigned")")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            ForEach(goalieIDs, id: \.self) { id in
                HStack {
                    Text(model.name(id))
                    Spacer()
                    TextField("Auto", text: Binding(get: {
                        model.state["goalieShotsAgainst"]?.object[String(id)].map { String(Int($0.number)) } ?? ""
                    }, set: { value in
                        model.change("shots") { state in
                            var values = state["goalieShotsAgainst"]?.object ?? [:]
                            if let n = Int(value), (0...Int(Int32.max)).contains(n) { values[String(id)] = .int(n) } else if value.isEmpty { values.removeValue(forKey: String(id)) }
                            state["goalieShotsAgainst"] = .object(values)
                        }
                    })).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 60)
                }
            }
        }
    }
    private func officialField(_ title: String, key: String) -> some View {
        TextField(title, text: Binding(get: { model.state["officials"]?.object[key]?.text ?? "" }, set: { value in
            model.change { state in var officials = state["officials"]?.object ?? [:]; officials[key] = .string(value); state["officials"] = .object(officials) }
        }))
    }
    private func togglePull(for home: Bool) {
        let clock = NativeScorekeeper.time(model.clock())
        model.change("goaliePull") { state in
            var pulls = state["goaliePulls"]?.array ?? []
            if let i = pulls.lastIndex(where: { $0.object["team"]?.text == model.slug(home) && $0.object["returnedAt"] == .null }) {
                var item = pulls[i].object; item["returnedAt"] = .string(clock); pulls[i] = .object(item)
            } else {
                pulls.append(.object(["id": .string(UUID().uuidString), "team": .string(model.slug(home)), "period": .int(model.period), "pulledAt": .string(clock), "returnedAt": .null]))
            }
            state["goaliePulls"] = .array(pulls)
        }
    }
    private func setGoalie(_ id: Int, for home: Bool) {
        let key = home ? "homeGoalieId" : "awayGoalieId"
        let old = Int(model.state[key]?.number ?? 0)
        let clock = NativeScorekeeper.time(model.clock())
        model.change("goalieChange") { state in
            if model.period > 0 && old > 0 && id > 0 && old != id {
                var changes = state["goalieChanges"]?.array ?? []
                changes.append(.object(["id": .string(UUID().uuidString), "team": .string(model.slug(home)), "period": .int(model.period), "clock": .string(clock), "outGoalieId": .int(old), "inGoalieId": .int(id), "shotSnapshot": .object(["period": .int(model.period), "clock": .string(clock), "opponentShots": state[home ? "awayShots" : "homeShots"] ?? .array([])])]))
                state["goalieChanges"] = .array(changes)
            }
            state[key] = id == 0 ? .null : .int(id)
            if id > 0 {
                let attendance = home ? "homeAttendance" : "awayAttendance"
                var ids = state[attendance]?.array ?? []; if !ids.contains(.int(id)) { ids.append(.int(id)) }; state[attendance] = .array(ids)
            }
        }
    }
    private func removeTimeout(_ timeout: ScoringState) {
        model.change("timeout") { state in
            state["timeouts"] = .array((state["timeouts"]?.array ?? []).filter { $0.object["id"] != timeout["id"] })
            let key = timeout["team"]?.text == model.slug(true) ? "homeTimeoutsUsed" : "awayTimeoutsUsed"
            state[key] = .int(max(0, Int(state[key]?.number ?? 0) - 1))
        }
    }
}
struct ActivePenalty: Identifiable {
    let penalty: ScoringState
    let remaining: Int
    let releaseClock: Int?
    var id: String { penalty["id"]?.text ?? "" }
}
private struct ScoringPlay: Identifiable {
    let collection: String
    let value: ScoringState
    var id: String { collection + value.idString }
}
private extension Dictionary where Key == String, Value == ScoringJSON {
    var idString: String { self["id"]?.text ?? "" }
}

private struct ShotCorrections: View {
    @ObservedObject var model: NativeScorekeeper
    var body: some View {
        if model.period > 0 {
            ForEach((1...min(4, model.period)).reversed(), id: \.self) { period in
                Section(period == 4 ? "Overtime shots" : "Period \(period) shots") {
                    shotRow(false, period: period)
                    shotRow(true, period: period)
                    Menu("Move one shot") {
                        ForEach([false, true], id: \.self) { side in
                            Button("\(model.team(side)) → \(model.team(!side))") {
                                model.moveShot(from: side, period: period)
                            }.disabled(model.periodStats(side).shots[period - 1] == 0)
                        }
                    }.id("move-\(period)")
                }
            }
        }
    }

    private func shotRow(_ side: Bool, period: Int) -> some View {
        let count = model.periodStats(side).shots[period - 1]
        return Stepper(onIncrement: { model.shot(side, delta: 1, in: period) },
                       onDecrement: { model.shot(side, delta: -1, in: period) }) {
            HStack {
                TeamLogo(slug: model.slug(side), size: 24)
                Text(model.team(side))
                Spacer()
                Text(String(count)).monospacedDigit().bold()
            }
        }
        .id("shots-\(period)-\(side)")
        .accessibilityIdentifier("shots-\(period)-\(side ? "home" : "away")")
    }
}

private struct ScoringEventEditor: View {
    @ObservedObject var model: NativeScorekeeper
    let home: Bool
    let scoring: Bool
    let original: ScoringState?
    @Environment(\.dismiss) private var dismiss
    @State private var player = 0
    @State private var assist1 = 0
    @State private var assist2 = 0
    @State private var period = 1
    @State private var minutes = 0
    @State private var seconds = 0
    private static let infractions = [
        "Boarding", "Cross-Checking", "Delay of Game", "Elbowing", "Fighting",
        "High-Sticking", "Holding", "Hooking", "Interference", "Roughing",
        "Slashing", "Too Many Players", "Tripping", "Unsportsmanlike"
    ]
    @State private var selection = ""
    @State private var customInfraction = ""
    private var infraction: String {
        selection == "Other" ? customInfraction.trimmingCharacters(in: .whitespacesAndNewlines) : selection
    }
    @State private var penaltyMinutes = 2
    @State private var ppg = false
    @State private var shg = false
    @State private var eng = false
    private var valid: Bool {
        player > 0 && (assist1 == 0 || assist1 != player) && (assist2 == 0 || assist2 != player && assist2 != assist1)
        && (scoring || !infraction.isEmpty)
        && minutes * 60 + seconds <= (period >= 4 && model.payload?.isPlayoff != true ? 300 : model.payload?.periodLength ?? 1200)
    }
    var body: some View {
        NavigationStack {
            Form {
                Section(model.team(home)) {
                    playerPicker(scoring ? "Scorer" : "Player", selection: $player)
                    if scoring {
                        playerPicker("First assist", selection: $assist1)
                        playerPicker("Second assist", selection: $assist2)
                    } else {
                        Picker("Infraction", selection: $selection) {
                            Text("Select penalty").tag("")
                            ForEach(Self.infractions, id: \.self) { Text($0).tag($0) }
                            Text("Other").tag("Other")
                        }.pickerStyle(.menu).accessibilityIdentifier("infractionPicker")
                        if selection == "Other" {
                            TextField("Describe infraction", text: $customInfraction)
                        }
                        Picker("Minutes", selection: $penaltyMinutes) { ForEach([2, 4, 5, 10], id: \.self) { Text("\($0) min").tag($0) } }
                    }
                }
                Section("Time remaining") {
                    Picker("Period", selection: $period) {
                        ForEach(1...max(4, model.period), id: \.self) { Text($0 <= 3 ? "Period \($0)" : "Overtime \($0 - 3)").tag($0) }
                    }
                    HStack {
                        Picker("Minutes", selection: $minutes) { ForEach(0...30, id: \.self) { Text(String($0)).tag($0) } }
                        Picker("Seconds", selection: $seconds) { ForEach(0..<60, id: \.self) { Text(String(format: "%02d", $0)).tag($0) } }
                    }
                }
                if scoring {
                    Section("Goal type") {
                        Toggle("Power play", isOn: $ppg).onChange(of: ppg) { _, on in if on { shg = false } }
                        Toggle("Short-handed", isOn: $shg).onChange(of: shg) { _, on in if on { ppg = false } }
                        Toggle("Empty net", isOn: $eng)
                    }
                }
            }
            .navigationTitle(original == nil ? (scoring ? "Record goal" : "Record penalty") : "Edit play").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(original == nil ? "Add" : "Save") { submit() }.disabled(!valid).accessibilityIdentifier("saveScoringEvent") }
            }
        }.tint(LeagueStyle.orange)
        .onAppear {
            let clock = original?["clock"]?.text.split(separator: ":").compactMap { Int($0) }
            let value = clock?.count == 2 ? clock![0] * 60 + clock![1] : model.clock()
            minutes = value / 60; seconds = value % 60; period = Int(original?["period"]?.number ?? Double(max(1, model.period)))
            player = Int(original?[scoring ? "scorerId" : "playerId"]?.number ?? 0)
            assist1 = Int(original?["assist1Id"]?.number ?? 0); assist2 = Int(original?["assist2Id"]?.number ?? 0)
            if let saved = original?["infraction"]?.text {
                selection = Self.infractions.contains(saved) ? saved : "Other"
                customInfraction = saved
            }
            penaltyMinutes = Int(original?["minutes"]?.number ?? 2)
            let flags = original?["flags"]?.array.map(\.text) ?? []
            ppg = flags.contains("PPG"); shg = flags.contains("SHG"); eng = flags.contains("ENG")
            // New goals start with the strength implied by the penalties being served.
            if original == nil, scoring, let advantage = model.powerPlayHome() { ppg = advantage == home; shg = advantage != home }
        }
    }
    private func playerPicker(_ title: String, selection: Binding<Int>) -> some View {
        Picker(title, selection: selection) {
            Text(title.contains("assist") ? "None" : "Select player").tag(0)
            ForEach(model.roster(home)) { player in
                HStack(spacing: 10) {
                    TeamLogo(slug: model.slug(home), size: 30)
                    Text(player.name)
                }.tag(player.id)
            }
        }.pickerStyle(.navigationLink)
    }
    private func submit() {
        var value = original ?? [:]
        value["id"] = original?["id"] ?? .string(UUID().uuidString)
        value["team"] = .string(model.slug(home)); value["period"] = .int(period)
        value["clock"] = .string(NativeScorekeeper.time(minutes * 60 + seconds))
        if scoring {
            value["scorerId"] = .int(player); value["assist1Id"] = assist1 == 0 ? .null : .int(assist1); value["assist2Id"] = assist2 == 0 ? .null : .int(assist2)
            value["flags"] = .array([(ppg, "PPG"), (shg, "SHG"), (eng, "ENG")].filter(\.0).map { .string($0.1) })
        } else { value["playerId"] = .int(player); value["infraction"] = .string(infraction); value["minutes"] = .int(penaltyMinutes) }
        model.putEvent(value, collection: scoring ? "goals" : "penalties")
        dismiss()
    }
}

private struct ScoringClockEditor: View {
    @ObservedObject var model: NativeScorekeeper
    @Environment(\.dismiss) private var dismiss
    @State private var period = 1
    @State private var minutes = 20
    @State private var seconds = 0
    var body: some View {
        NavigationStack {
            Form {
                Picker("Period", selection: $period) { ForEach(1...max(4, model.period), id: \.self) { Text($0 < 4 ? "Period \($0)" : "Overtime \($0 - 3)").tag($0) } }
                Picker("Minutes remaining", selection: $minutes) { ForEach(0...30, id: \.self) { Text(String($0)).tag($0) } }
                Picker("Seconds remaining", selection: $seconds) { ForEach(0..<60, id: \.self) { Text(String(format: "%02d", $0)).tag($0) } }
            }.navigationTitle("Game clock").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Set clock") {
                            model.change { $0["period"] = .int(period); $0["clockSeconds"] = .int(minutes * 60 + seconds); $0["clockRunning"] = .bool(false); $0["clockStartedAt"] = .null }
                            dismiss()
                        }.disabled(minutes * 60 + seconds > (period >= 4 && model.payload?.isPlayoff != true ? 300 : model.payload?.periodLength ?? 1200))
                    }
                }
        }.tint(LeagueStyle.orange).onAppear { period = max(1, model.period); minutes = model.clock() / 60; seconds = model.clock() % 60 }
    }
}

private struct ScoringTimeoutEditor: View {
    @ObservedObject var model: NativeScorekeeper
    let timeout: ScoringState
    @Environment(\.dismiss) private var dismiss
    @State private var period = 1
    @State private var minutes = 0
    @State private var seconds = 0
    var body: some View {
        NavigationStack {
            Form {
                Section(timeout["team"]?.text == model.slug(true) ? model.team(true) : model.team(false)) {
                    Picker("Period", selection: $period) { ForEach(1...max(4, model.period, period), id: \.self) { Text($0 < 4 ? "Period \($0)" : "Overtime \($0 - 3)").tag($0) } }
                    Picker("Minutes remaining", selection: $minutes) { ForEach(0...30, id: \.self) { Text(String($0)).tag($0) } }
                    Picker("Seconds remaining", selection: $seconds) { ForEach(0..<60, id: \.self) { Text(String(format: "%02d", $0)).tag($0) } }
                }
            }.navigationTitle("Edit timeout").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            model.change("timeout") { state in
                                state["timeouts"] = .array((state["timeouts"]?.array ?? []).map { item in
                                    guard item.object["id"] == timeout["id"] else { return item }
                                    var value = item.object
                                    value["period"] = .int(period); value["clock"] = .string(NativeScorekeeper.time(minutes * 60 + seconds))
                                    return .object(value)
                                })
                            }
                            dismiss()
                        }.disabled(minutes * 60 + seconds > (period >= 4 && model.payload?.isPlayoff != true ? 300 : model.payload?.periodLength ?? 1200))
                    }
                }
        }.tint(LeagueStyle.orange).onAppear {
            let value = GameLive.clockSeconds(timeout["clock"]?.text ?? "0:00")
            period = max(1, Int(timeout["period"]?.number ?? 1)); minutes = value / 60; seconds = value % 60
        }
    }
}

private struct ScoringAddPlayer: View {
    @ObservedObject var model: NativeScorekeeper
    let home: Bool
    @State private var name = ""
    @State private var matches: [ScoringPlayer] = []
    @State private var searching = false
    @State private var substitute = true
    @State private var busy = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    private var adhoc: Bool { model.payload?.isAdhocGame == true }
    private var query: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    var body: some View {
        NavigationStack {
            List {
                if adhoc {
                    Section {
                        Toggle("Substitute", isOn: $substitute).tint(LeagueStyle.orange)
                    } footer: { Text("Turn off to add this player to the \(model.team(home)) roster for this game.") }
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(.red) } }
                if query.count >= 2 {
                    Section {
                        ForEach(matches) { player in
                            Button { add(player.name) } label: {
                                HStack {
                                    Text(player.name).foregroundStyle(.primary)
                                    Spacer()
                                    if model.roster(home).contains(where: { $0.id == player.id }) { Text("On roster").font(.caption).foregroundStyle(.secondary) }
                                }
                            }.disabled(model.roster(home).contains { $0.id == player.id })
                        }
                        if !searching && !matches.contains(where: { $0.name.caseInsensitiveCompare(query) == .orderedSame }) {
                            Button { add(query) } label: { Label("Add “\(query)” as a new player", systemImage: "person.badge.plus") }
                                .accessibilityIdentifier("createScoringPlayer")
                        }
                    } header: {
                        HStack { Text("Players"); if searching || busy { ProgressView().controlSize(.small) } }
                    }
                } else {
                    Section { Text("Search by name to add \(adhoc ? "a player" : "a substitute") to \(model.team(home)).").font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .disabled(busy)
            .searchable(text: $name, placement: .navigationBarDrawer(displayMode: .always), prompt: "Player name")
            .textInputAutocapitalization(.words).autocorrectionDisabled()
            .navigationTitle(adhoc ? "Add player" : "Add substitute").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) } }
            .task(id: query) {
                matches = []
                guard query.count >= 2 else { searching = false; return }
                searching = true
                do {
                    try await Task.sleep(for: .milliseconds(300))
                    let reply = try await model.request("search-players", query: [URLQueryItem(name: "q", value: query)])
                    matches = (reply["players"]?.array ?? []).map { ScoringPlayer(id: Int($0.object["id"]?.number ?? 0), name: $0.object["name"]?.text ?? "") }
                    searching = false
                } catch is CancellationError {
                } catch { searching = false }
            }
        }.tint(LeagueStyle.orange).interactiveDismissDisabled(busy)
    }
    private func add(_ player: String) {
        busy = true; error = nil
        Task {
            defer { busy = false }
            do {
                guard await model.save() else {
                    error = "Waiting for game changes to sync. Try again when connected."
                    return
                }
                _ = try await model.request("player", method: "POST", body: ["name": .string(player), "teamSide": .string(home ? "home" : "away"), "isSub": .bool(substitute || !adhoc)])
                await model.load(); dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct ScoringShootout: View {
    @ObservedObject var model: NativeScorekeeper
    let home: Bool
    @State private var player = 0
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section(model.team(home)) {
                    Picker("Shooter", selection: $player) {
                        Text("Select player").tag(0)
                        ForEach(model.roster(home)) { Text($0.name).tag($0.id) }
                    }
                    HStack { Button("Goal") { add(true) }; Spacer(); Button("No goal") { add(false) } }.buttonStyle(.bordered).disabled(player == 0)
                }
                Section("Attempts") {
                    let values = model.state["shootout"]?.object[home ? "homeAttempts" : "awayAttempts"]?.array ?? []
                    ForEach(Array(values.enumerated()), id: \.offset) { index, value in
                        LabeledContent(model.name(Int(value.object["playerId"]?.number ?? 0)), value: value.object["scored"]?.flag == true ? "Goal" : "No goal")
                            .swipeActions { Button("Delete", role: .destructive) {
                                model.change("shootout") { state in
                                    var shootout = state["shootout"]?.object ?? [:]; var attempts = shootout[home ? "homeAttempts" : "awayAttempts"]?.array ?? []
                                    attempts.remove(at: index); shootout[home ? "homeAttempts" : "awayAttempts"] = .array(attempts); state["shootout"] = .object(shootout)
                                }
                            } }
                    }
                }
            }.navigationTitle("Shootout").toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }.tint(LeagueStyle.orange)
    }
    private func add(_ scored: Bool) {
        model.recordAttempt(home: home, player: player, scored: scored)
        player = 0
    }
}

extension NativeScorekeeper {
    static func sample(period: Int = 1, gameOver: Bool = false) -> NativeScorekeeper {
        let game = Game(id: "native-preview", date: "2026-10-25", time: "12:00", homeTeam: "Landsharks", awayTeam: "Seals", homeSlug: "landsharks", awaySlug: "seals", homeScore: 0, awayScore: 0, status: "live", location: "Rink", isOvertime: false, isPlayoff: false)
        let model = NativeScorekeeper(game: game, server: URL(string: "https://preview.invalid")!, cookies: [])
        model.preview = true
        let players = [ScoringPlayer(id: 1, name: "Alex Lee"), ScoringPlayer(id: 2, name: "Jordan Kim"), ScoringPlayer(id: 3, name: "Sam Chen")]
        model.state = ["period": .int(1), "clockSeconds": .int(1042), "clockRunning": .bool(false), "clockStartedAt": .null,
                       "homeShots": .array([.int(4), .int(0), .int(0)]), "awayShots": .array([.int(3), .int(0), .int(0)]),
                       "homeTimeoutsUsed": .int(0), "awayTimeoutsUsed": .int(0), "homeAttendance": .array([.int(4), .int(5), .int(6)]), "awayAttendance": .array([.int(1), .int(2), .int(3)]),
                       "goals": .array([]), "penalties": .array([]), "timeouts": .array([]), "goaliePulls": .array([]), "goalieChanges": .array([]),
                       "shootout": .null, "threeStars": .null, "homeGoalieId": .int(6), "awayGoalieId": .int(3), "officials": .object(["ref1": .string(""), "ref2": .string(""), "scorekeeper": .string("")]), "notes": .string(""), "updatedAt": .int(1)]
        if period == 0 {
            model.state["period"] = .int(0); model.state["clockSeconds"] = .int(1200)
            model.state["homeAttendance"] = .array([]); model.state["awayAttendance"] = .array([])
            model.state["homeGoalieId"] = .null; model.state["awayGoalieId"] = .null
            model.state["homeShots"] = .array([.int(0), .int(0), .int(0)])
            model.state["awayShots"] = .array([.int(0), .int(0), .int(0)])
        } else if period == 3 { model.state["period"] = .int(3); model.state["clockSeconds"] = .int(0) }
        if gameOver {
            model.state["period"] = .int(3); model.state["clockSeconds"] = .int(0)
            model.state["goals"] = .array([.object([
                "id": .string("preview-winner"), "team": .string("seals"), "period": .int(3),
                "clock": .string("2:14"), "scorerId": .int(1), "assist1Id": .null,
                "assist2Id": .null, "flags": .array([])
            ])])
        }
        model.expected = model.state
        model.payload = ScoringPayload(status: "live", isPlayoff: false, periodLength: 1200, homeRoster: [ScoringPlayer(id: 4, name: "Taylor Morgan"), ScoringPlayer(id: 5, name: "Casey Rivera"), ScoringPlayer(id: 6, name: "Jamie Park")], awayRoster: players, subPlayerIds: [], state: model.state)
        return model
    }
}

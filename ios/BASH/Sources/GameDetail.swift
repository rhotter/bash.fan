import SwiftUI

struct BoxSkater: Decodable, Identifiable {
    let id: Int
    let name: String
    let goals: Int
    let assists: Int
    let points: Int
    let pim: Int
    let isSub: Bool
    func player(team: String, slug: String?) -> Skater {
        Skater(teamSlug: slug, id: id, name: name, team: team, gp: 1, goals: goals, assists: assists, points: points)
    }
}
struct BoxGoalie: Decodable, Identifiable {
    let id: Int
    let name: String
    let seconds: Int?
    let goalsAgainst: Int
    let shotsAgainst: Int?
    let saves: Int?
    let savePercentage: String
    let isSub: Bool
}
struct GameDetail: Decodable {
    let homeScore: Int?
    let awayScore: Int?
    let status: String
    let isOvertime: Bool
    let isForfeit: Bool
    let homePlayers: [BoxSkater]
    let awayPlayers: [BoxSkater]
    let homeGoalies: [BoxGoalie]
    let awayGoalies: [BoxGoalie]
    let notes: String?
    let officials: [Official]
    struct Official: Decodable { let name: String; let role: String }
}
struct GameGoal: Decodable, Identifiable {
    let id: String
    let team: String
    let period: Int
    let clock: String
    let scorerId: Int
    let assist1Id: Int?
    let assist2Id: Int?
    let flags: [String]
}
struct GamePenalty: Decodable, Identifiable {
    let id: String
    let team: String
    let period: Int
    let clock: String
    let playerId: Int
    let infraction: String
    let minutes: Int
}
struct GameLive: Decodable {
    let state: State
    let playerNames: [String: String]
    let homeScore: Int?
    let awayScore: Int?
    let status: String
    let goalieIds: [Int]
    let subPlayerIds: [Int]
    struct State: Decodable {
        let period: Int
        var clockSeconds: Double? = nil
        var clockRunning: Bool? = nil
        var clockStartedAt: Double? = nil
        let goals: [GameGoal]
        let penalties: [GamePenalty]
        let homeShots: [Int]
        let awayShots: [Int]
        let homeAttendance: [Int]
        let awayAttendance: [Int]
        var homeGoalieId: Int? = nil
        var awayGoalieId: Int? = nil
        var goalieChanges: [GoalieChange]? = nil
        var goalieShotsAgainst: [String: Int]? = nil
        let threeStars: [Int]?
        let shootout: Shootout?
    }
    struct Shootout: Decodable {
        let homeAttempts: [Attempt]
        let awayAttempts: [Attempt]
    }
    struct Attempt: Decodable { let playerId: Int; let scored: Bool }
    struct GoalieChange: Decodable {
        let team: String
        let period: Int
        let clock: String
        let outGoalieId: Int
        let inGoalieId: Int
        let shotSnapshot: ShotSnapshot?
        struct ShotSnapshot: Decodable {
            let period: Int
            let clock: String
            let opponentShots: [Int]
        }
    }
    var allGoalieIds: Set<Int> {
        Set(goalieIds + [state.homeGoalieId, state.awayGoalieId].compactMap { $0 }
            + (state.goalieChanges ?? []).flatMap { [$0.outGoalieId, $0.inGoalieId] })
    }
    func name(_ id: Int) -> String { playerNames[String(id)] ?? "Player #\(id)" }
    static func clockSeconds(_ value: String) -> Int {
        let parts = value.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : 0
    }
    var orderedGoals: [GameGoal] {
        state.goals.sorted {
            if $0.period != $1.period { return $0.period < $1.period }
            if Self.clockSeconds($0.clock) != Self.clockSeconds($1.clock) { return Self.clockSeconds($0.clock) > Self.clockSeconds($1.clock) }
            return $0.id < $1.id
        }
    }
    func skaters(home: Bool, slug: String?, isPlayoff: Bool = false) -> [BoxSkater] {
        let goals = state.goals.filter { $0.team == slug && (isPlayoff || $0.period <= 4) }
        let penalties = state.penalties.filter { $0.team == slug }
        let referenced = goals.flatMap { [$0.scorerId, $0.assist1Id, $0.assist2Id].compactMap { $0 } } + penalties.map(\.playerId)
        let ids = Set((home ? state.homeAttendance : state.awayAttendance) + referenced).subtracting(allGoalieIds)
        return ids.map { id in
            let g = goals.filter { $0.scorerId == id }.count
            let a = goals.filter { $0.assist1Id == id || $0.assist2Id == id }.count
            return BoxSkater(id: id, name: name(id), goals: g, assists: a, points: g + a,
                             pim: penalties.filter { $0.playerId == id }.reduce(0) { $0 + $1.minutes }, isSub: subPlayerIds.contains(id))
        }.sorted { $0.points == $1.points ? $0.name < $1.name : $0.points > $1.points }
    }

    func goalies(home: Bool, slug: String?, opponentSlug: String?, isPlayoff: Bool = false) -> [BoxGoalie] {
        guard let slug, let opponentSlug else { return [] }
        let changes = (state.goalieChanges ?? []).filter { $0.team == slug }.sorted {
            $0.period == $1.period ? Self.clockSeconds($0.clock) > Self.clockSeconds($1.clock) : $0.period < $1.period
        }
        let assigned = home ? state.homeGoalieId : state.awayGoalieId
        let attendance = home ? state.homeAttendance : state.awayAttendance
        let ids = Set(assigned.map { [$0] } ?? attendance.filter { goalieIds.contains($0) })
            .union(changes.flatMap { [$0.outGoalieId, $0.inGoalieId] })
        let goals = state.goals.filter { $0.team == opponentSlug && (isPlayoff || $0.period <= 4) }
        let emptyNetGoals = goals.filter { $0.flags.contains("ENG") }
        let shots = home ? state.awayShots : state.homeShots
        let totalShots = shots.reduce(0, +) - emptyNetGoals.count
        let allocation = goalieShotAllocation(changes: changes, shots: shots, emptyNetGoals: emptyNetGoals, currentGoalie: assigned)
        // Legacy manual allocations are usable only when the complete team split still matches today's live totals.
        let manual = state.goalieShotsAgainst ?? [:]
        let completeManual = ids.allSatisfy { manual[String($0)].map { $0 >= 0 } ?? false }
            && ids.reduce(0) { $0 + (manual[String($1)] ?? 0) } == totalShots
        return ids.sorted().map { id in
            let goalsAgainst = goals.filter { goal in
                guard !goal.flags.contains("ENG") else { return false }
                let lastChange = changes.last { change in
                    change.period < goal.period || (change.period == goal.period && Self.clockSeconds(change.clock) >= Self.clockSeconds(goal.clock))
                }
                return (lastChange?.inGoalieId ?? changes.first?.outGoalieId ?? id) == id
            }.count
            let recordedShots = changes.isEmpty && ids.count == 1 ? totalShots
                : allocation?[id] ?? (completeManual ? manual[String(id)] : nil)
            // A scorekeeper can enter a goal before updating SOG; don't display negative saves.
            let shotsAgainst = recordedShots.flatMap { $0 >= goalsAgainst ? $0 : nil }
            let saves = shotsAgainst.map { $0 - goalsAgainst }
            let percentage = shotsAgainst.map { $0 > 0 ? String(format: "%.3f", Double(saves ?? 0) / Double($0)) : "0.000" } ?? "–"
            // Live time in net isn't in the public feed. Keep TOI unavailable until the finalized box score arrives.
            return BoxGoalie(id: id, name: name(id), seconds: nil, goalsAgainst: goalsAgainst,
                            shotsAgainst: shotsAgainst, saves: saves, savePercentage: percentage, isSub: subPlayerIds.contains(id))
        }
    }

    private func goalieShotAllocation(changes: [GoalieChange], shots: [Int], emptyNetGoals: [GameGoal], currentGoalie: Int?) -> [Int: Int]? {
        guard !changes.isEmpty, changes.last?.inGoalieId == currentGoalie,
              (3...4).contains(shots.count), shots.allSatisfy({ $0 >= 0 }) else { return nil }
        var previousShots = [Int]()
        var previousEmptyNetGoals = 0
        var allocation = [Int: Int]()
        for (index, change) in changes.enumerated() {
            guard let snapshot = change.shotSnapshot, snapshot.period == change.period, snapshot.clock == change.clock,
                  (3...4).contains(snapshot.opponentShots.count),
                  change.outGoalieId != change.inGoalieId,
                  index == 0 || changes[index - 1].inGoalieId == change.outGoalieId else { return nil }
            let periodIndex = min(change.period - 1, 3)
            guard periodIndex >= 0, snapshot.opponentShots.enumerated().allSatisfy({ i, count in
                let current = i < shots.count ? shots[i] : 0
                let previous = i < previousShots.count ? previousShots[i] : 0
                return count >= previous && count <= current && (i >= periodIndex || count == current) && (i <= periodIndex || count == 0)
            }), !emptyNetGoals.contains(where: { $0.period == change.period && Self.clockSeconds($0.clock) == Self.clockSeconds(change.clock) }) else { return nil }
            let emptyBefore = emptyNetGoals.filter {
                $0.period < change.period || ($0.period == change.period && Self.clockSeconds($0.clock) > Self.clockSeconds(change.clock))
            }.count
            let faced = snapshot.opponentShots.reduce(0, +) - previousShots.reduce(0, +) - (emptyBefore - previousEmptyNetGoals)
            guard faced >= 0 else { return nil }
            allocation[change.outGoalieId, default: 0] += faced
            previousShots = snapshot.opponentShots
            previousEmptyNetGoals = emptyBefore
        }
        let faced = shots.reduce(0, +) - previousShots.reduce(0, +) - (emptyNetGoals.count - previousEmptyNetGoals)
        guard let currentGoalie, faced >= 0 else { return nil }
        allocation[currentGoalie, default: 0] += faced
        return allocation
    }
}

struct GameEvent: Identifiable {
    let goal: GameGoal?
    let penalty: GamePenalty?
    var id: String { goal.map { "goal-" + $0.id } ?? "penalty-" + (penalty?.id ?? "") }
    var period: Int { goal?.period ?? penalty?.period ?? 1 }
    var clock: String { goal?.clock ?? penalty?.clock ?? "" }
    func elapsedClock(isPlayoff: Bool) -> String {
        // Events store the countdown clock; summaries show time into the period.
        let periodSeconds = period == 4 && !isPlayoff ? 300 : 1200
        let elapsed = max(0, periodSeconds - GameLive.clockSeconds(clock))
        return String(format: "%d:%02d", elapsed / 60, elapsed % 60)
    }
    var team: String { goal?.team ?? penalty?.team ?? "" }
}
extension GameLive {
    /// Include empty completed/current periods, but never future regulation periods in a live game.
    /// Shootout attempts have their own summary rather than a timed period feed.
    func summaryPeriods(isPlayoff: Bool) -> [Int] {
        guard status != "upcoming" else { return [] }
        let lastEvent = (state.goals.map(\.period) + state.penalties.map(\.period)).max() ?? 1
        let count = min(isPlayoff ? 100 : 4, max(status == "final" ? 3 : 1, state.period, lastEvent))
        return Array(1...count)
    }
    // The four-column box score combines playoff overtimes, just like the shot totals.
    func goals(inColumn period: Int, slug: String?, isPlayoff: Bool) -> Int {
        state.goals.filter { $0.team == slug && (isPlayoff ? min(4, $0.period) : $0.period) == period }.count
    }
    var events: [GameEvent] {
        (state.goals.map { GameEvent(goal: $0, penalty: nil) } + state.penalties.map { GameEvent(goal: nil, penalty: $0) }).sorted {
            if $0.period != $1.period { return $0.period < $1.period }
            if Self.clockSeconds($0.clock) != Self.clockSeconds($1.clock) { return Self.clockSeconds($0.clock) > Self.clockSeconds($1.clock) }
            return $0.id < $1.id
        }
    }
}

struct GameScreen: View {
    let game: Game
    @Bindable var store: LeagueStore
    @Environment(\.scenePhase) private var phase
    @State private var detail: GameDetail?
    @State private var live: GameLive?
    @State private var error: String?
    @State private var eventsError = false
    @State private var loading = false
    @State private var hasLoaded = false
    @State private var homeSelected = false
    @State private var page = "Summary"
    private var current: Game {
        let base = store.snapshot?.games.first(where: { $0.id == game.id }) ?? game
        guard let detail else { return base }
        let live = eventsError ? nil : live
        return Game(id: base.id, date: base.date, time: base.time, homeTeam: base.homeTeam, awayTeam: base.awayTeam,
                    homeSlug: base.homeSlug, awaySlug: base.awaySlug, homeScore: live?.homeScore ?? detail.homeScore,
                    awayScore: live?.awayScore ?? detail.awayScore, status: live?.status ?? detail.status,
                    location: base.location, isOvertime: detail.isOvertime, isPlayoff: base.isPlayoff,
                    livePeriod: live?.state.period ?? base.livePeriod,
                    liveClockSeconds: live?.state.clockSeconds ?? base.liveClockSeconds,
                    liveClockRunning: live?.state.clockRunning ?? base.liveClockRunning,
                    liveClockStartedAt: live?.state.clockSeconds != nil ? live?.state.clockStartedAt : base.liveClockStartedAt)
    }
    private var team: String { homeSelected ? current.homeTeam : current.awayTeam }
    private var slug: String? { homeSelected ? current.homeSlug : current.awaySlug }
    private var skaters: [BoxSkater] {
        if current.status == "live", let live { return live.skaters(home: homeSelected, slug: slug, isPlayoff: current.isPlayoff) }
        return (homeSelected ? detail?.homePlayers : detail?.awayPlayers) ?? []
    }
    private var goalies: [BoxGoalie] { goalies(home: homeSelected) }
    private func goalies(home: Bool) -> [BoxGoalie] {
        if current.status == "live", let live {
            return live.goalies(home: home, slug: home ? current.homeSlug : current.awaySlug,
                                opponentSlug: home ? current.awaySlug : current.homeSlug, isPlayoff: current.isPlayoff)
        }
        return (home ? detail?.homeGoalies : detail?.awayGoalies) ?? []
    }
    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 4) {
                GameRow(game: current)
                HStack(spacing: 0) {
                    ForEach(["Summary", "Stats"], id: \.self) { title in
                        Button { page = title } label: {
                            VStack(spacing: 10) {
                                Text(title).font(.subheadline.weight(page == title ? .semibold : .regular))
                                    .foregroundStyle(page == title ? Color.primary : .secondary)
                                Capsule().fill(page == title ? Color.primary : .clear).frame(height: 2)
                            }.frame(maxWidth: .infinity).contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityIdentifier("gameTab-\(title)")
                            .accessibilityAddTraits(page == title ? .isSelected : [])
                    }
                }.padding(.horizontal, 16)
            }.background(Color(.systemBackground))
            Divider()
            TabView(selection: $page) {
                ForEach(["Summary", "Stats"], id: \.self) { tab in
                    List {
                        if let error {
                            Section {
                                Text(error).foregroundStyle(.secondary)
                                Button("Retry") { Task { await load() } }
                            }
                        }
                        if !hasLoaded && error == nil {
                            LoadingPlaceholder(title: tab == "Stats" ? "Loading game stats…" : "Loading game…", rows: 4)
                                .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                        } else {
                            switch tab {
                            case "Stats": statsContent
                            default: summaryContent
                            }
                        }
                    }.tag(tab).listStyle(.insetGrouped).listSectionSpacing(12).contentMargins(.top, 12)
                        .refreshable { await load(force: true) }
                }
            }.tabViewStyle(.page(indexDisplayMode: .never))
                .animation(.easeInOut(duration: 0.22), value: page)
        }.tint(.primary).navigationTitle(current.dateLabel).navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .toolbar(.visible, for: .tabBar)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { OperatorMenu(games: store.snapshot?.games ?? [], game: current, inToolbar: true) } }
            .task(id: phase) {
                guard phase == .active else { return }
                await load()
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(current.status == "live" ? 15 : 60)) } catch { return }
                    await load()
                }
            }
    }
    @ViewBuilder private var summaryContent: some View {
        if detail?.isForfeit == true { Text("Forfeit").foregroundStyle(.secondary) }
        if let live, current.status != "upcoming" {
            Section("Scoring by period") { periodTable(live, shots: false) }
            Section("Shots on goal") { periodTable(live, shots: true) }
            if let stars = live.state.threeStars, !stars.isEmpty {
                Section("Three stars") {
                    ForEach(Array(stars.enumerated()), id: \.offset) { rank, id in
                        let star = starInfo(id, live: live)
                        NavigationLink {
                            PlayerScreen(player: star.player, store: store, prefersGoalieStats: star.isGoalie)
                        } label: {
                            GameStarRow(rank: rank + 1, name: star.player.name, slug: star.player.teamSlug, stats: star.stats)
                        }
                        .accessibilityIdentifier("game-star-\(rank + 1)")
                        .accessibilityHint("Opens player stats")
                        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                    }
                }
            }
        }
        playsContent
        Section {
            DisclosureGroup("Game details") {
                LabeledContent("Date", value: current.dateLabel)
                LabeledContent("Time", value: current.time)
                if let detail {
                    ForEach(Array(detail.officials.enumerated()), id: \.offset) { _, official in LabeledContent(official.role.capitalized, value: official.name) }
                    if let notes = detail.notes, !notes.isEmpty { Text(notes).font(.subheadline).foregroundStyle(.secondary) }
                }
                Link("Replay on the web", destination: current.url)
            }.font(.subheadline)
        }
    }
    @ViewBuilder private var statsContent: some View {
        Section {
            Picker("Team", selection: $homeSelected) {
                Text(current.awayTeam).tag(false)
                Text(current.homeTeam).tag(true)
            }.pickerStyle(.segmented).accessibilityIdentifier("boxTeam")
        }.listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
        Section {
            if skaters.isEmpty {
                Text(current.status == "upcoming" ? "Player stats will appear when the game starts." : "Player stats have not been posted yet.")
                .font(.subheadline).foregroundStyle(.secondary)
            } else {
                HStack { Text("Player"); Spacer(); columns(["G", "A", "PTS", "PIM"]).padding(.trailing, 22) }.font(.caption).foregroundStyle(.secondary)
                ForEach(skaters) { player in
                    NavigationLink { PlayerScreen(player: player.player(team: team, slug: slug), store: store) } label: {
                        HStack(spacing: 6) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(player.name).font(.subheadline.weight(.semibold))
                                if player.isSub { Text("Sub").font(.caption2).foregroundStyle(.secondary) }
                            }
                            Spacer(minLength: 4)
                            columns(["\(player.goals)", "\(player.assists)", "\(player.points)", "\(player.pim)"])
                        }.font(.subheadline).foregroundStyle(.primary)
                    }.alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                }
            }
        }
        Section("Goalies") {
            if goalies.isEmpty {
                Text("Goalie stats have not been posted yet.").font(.subheadline).foregroundStyle(.secondary)
            } else {
                HStack(spacing: 6) {
                    Text("Player")
                    Spacer(minLength: 4)
                    goalieColumns(["SV", "SA", "GA", "SV%", "TOI"]).padding(.trailing, 22)
                }.font(.caption).foregroundStyle(.secondary)
            }
            ForEach(goalies) { goalie in
                let time = goalie.seconds.map { String(format: "%d:%02d", $0 / 60, $0 % 60) } ?? "–"
                let saves = goalie.saves.map(String.init) ?? "–"
                let shotsAgainst = goalie.shotsAgainst.map(String.init) ?? "–"
                NavigationLink {
                    PlayerScreen(player: Skater(teamSlug: slug, id: goalie.id, name: goalie.name, team: team, gp: 1, goals: 0, assists: 0, points: 0), store: store, prefersGoalieStats: true)
                } label: {
                    HStack(spacing: 6) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(goalie.name).font(.subheadline.weight(.semibold))
                            if goalie.isSub { Text("Sub").font(.caption2).foregroundStyle(.secondary) }
                        }
                        Spacer(minLength: 4)
                        goalieColumns([saves, shotsAgainst, "\(goalie.goalsAgainst)", goalie.savePercentage, time])
                    }.font(.subheadline).foregroundStyle(.primary)
                }
                .accessibilityIdentifier("goalie-stats-\(goalie.id)")
                .accessibilityLabel("\(goalie.name), \(goalie.saves.map(String.init) ?? "unavailable") saves, \(goalie.shotsAgainst.map(String.init) ?? "unavailable") shots against, \(goalie.goalsAgainst) goals against, save percentage \(goalie.savePercentage), time played \(goalie.seconds == nil ? "unavailable" : time)")
                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            }
        }
    }
    private func goalieColumns(_ values: [String]) -> some View {
        HStack(spacing: 3) {
            ForEach(values.indices, id: \.self) { index in
                Text(values[index]).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.8)
                    .frame(width: index < 3 ? 24 : 42, alignment: .trailing)
            }
        }.fixedSize(horizontal: true, vertical: false)
    }
    @ViewBuilder private var playsContent: some View {
        if let live {
            if current.status == "upcoming" {
                Text("The game has not started yet.").font(.subheadline).foregroundStyle(.secondary)
            } else {
                eventSummary(live, scoring: true)
                eventSummary(live, scoring: false)
            }
            if let shootout = live.state.shootout, !shootout.homeAttempts.isEmpty || !shootout.awayAttempts.isEmpty {
                Section("Shootout") {
                    attempts(shootout.awayAttempts, team: current.awayTeam, live: live)
                    attempts(shootout.homeAttempts, team: current.homeTeam, live: live)
                }
            }
        } else if !loading {
            ContentUnavailableView("No play-by-play", systemImage: "list.bullet.rectangle", description: Text("Recorded goals and penalties will appear here when available."))
        }
        if eventsError { Text("Couldn't refresh plays. Pull down to retry.").font(.caption).foregroundStyle(.secondary) }
    }
    private func eventSummary(_ live: GameLive, scoring: Bool) -> some View {
        Section {
            ForEach(live.summaryPeriods(isPlayoff: current.isPlayoff), id: \.self) { period in
                let events = live.events.filter { $0.period == period && (scoring ? $0.goal != nil : $0.penalty != nil) }
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text(period >= 4 ? (period == 4 ? "Overtime" : "Overtime \(period - 3)") : "\(period == 1 ? "1st" : period == 2 ? "2nd" : "3rd") period")
                            .font(.caption.weight(.semibold))
                        Spacer()
                        if events.isEmpty {
                            Text(scoring ? "No scoring" : "No penalties").font(.caption)
                        }
                    }.foregroundStyle(.secondary)
                    ForEach(events) { event in
                        HStack(alignment: .center, spacing: 10) {
                            TeamLogo(slug: event.team, size: 30)
                            VStack(alignment: .leading, spacing: 3) {
                                if let goal = event.goal {
                                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                                        Text(live.name(goal.scorerId)).font(.subheadline.weight(.semibold))
                                        if !goal.flags.isEmpty {
                                            Text(goal.flags.joined(separator: " · ")).font(.caption2.weight(.medium)).foregroundStyle(.secondary)
                                        }
                                    }
                                    let assists = [goal.assist1Id, goal.assist2Id].compactMap { $0 }.map { live.name($0) }
                                    Text(assists.isEmpty ? "Unassisted" : assists.joined(separator: ", "))
                                        .font(.caption).foregroundStyle(.secondary)
                                } else if let penalty = event.penalty {
                                    Text(live.name(penalty.playerId)).font(.subheadline.weight(.semibold))
                                    Text("\(penalty.infraction) · \(penalty.minutes) min").font(.caption).foregroundStyle(.secondary)
                                }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            Text(event.elapsedClock(isPlayoff: current.isPlayoff)).font(.caption).monospacedDigit().foregroundStyle(.secondary)
                                .frame(width: 38, alignment: .trailing)
                        }.padding(.vertical, 2)
                    }
                }
                .padding(.vertical, 4)
                .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            }
        } header: {
            Text(scoring ? "Scoring summary" : "Penalty summary")
                .font(.headline).foregroundStyle(.primary).textCase(nil)
                .padding(.bottom, 4)
        }
    }
    private func starInfo(_ id: Int, live: GameLive) -> (player: Skater, stats: String?, isGoalie: Bool) {
        for home in [false, true] {
            let slug = home ? current.homeSlug : current.awaySlug
            let team = home ? current.homeTeam : current.awayTeam
            let goalies = goalies(home: home)
            if let goalie = goalies.first(where: { $0.id == id }) {
                let player = Skater(teamSlug: slug, id: id, name: goalie.name, team: team, gp: 1, goals: 0, assists: 0, points: 0)
                return (player, "\(goalie.saves.map(String.init) ?? "–") SV · \(goalie.goalsAgainst) GA · \(goalie.savePercentage) SV%", true)
            }
            let players = current.status == "live" ? live.skaters(home: home, slug: slug, isPlayoff: current.isPlayoff) : ((home ? detail?.homePlayers : detail?.awayPlayers) ?? [])
            if let player = players.first(where: { $0.id == id }) {
                return (player.player(team: team, slug: slug), "\(player.goals) G · \(player.assists) A · \(player.points) PTS", false)
            }
        }
        let home = live.state.homeAttendance.contains(id)
        let away = live.state.awayAttendance.contains(id)
        let eventTeam = live.state.goals.first { $0.scorerId == id || $0.assist1Id == id || $0.assist2Id == id }?.team
        let slug = home ? current.homeSlug : away ? current.awaySlug : eventTeam
        let team = slug == nil ? "" : slug == current.homeSlug ? current.homeTeam : slug == current.awaySlug ? current.awayTeam : ""
        let player = Skater(teamSlug: slug, id: id, name: live.name(id), team: team, gp: 1, goals: 0, assists: 0, points: 0)
        return (player, nil, live.allGoalieIds.contains(id))
    }
    private func columns(_ values: [String]) -> some View {
        HStack(spacing: 6) { ForEach(Array(values.enumerated()), id: \.offset) { _, value in Text(value).frame(width: 28, alignment: .trailing) } }.monospacedDigit()
    }
    private func periodTable(_ live: GameLive, shots: Bool) -> some View {
        let count = min(4, max(3, live.summaryPeriods(isPlayoff: current.isPlayoff).count, live.state.homeShots.count, live.state.awayShots.count))
        return VStack(spacing: 16) {
            HStack {
                Text("Team"); Spacer()
                ForEach(1...count, id: \.self) { Text($0 == 4 ? "OT" : "\($0)").frame(width: 28) }
                Text("Total").frame(width: 36)
            }.font(.caption).foregroundStyle(.secondary)
            periodRow(current.awayTeam, slug: current.awaySlug, shots: shots ? live.state.awayShots : nil, count: count, live: live, total: current.awayScore)
            periodRow(current.homeTeam, slug: current.homeSlug, shots: shots ? live.state.homeShots : nil, count: count, live: live, total: current.homeScore)
        }.padding(.vertical, 6)
    }
    private func periodRow(_ name: String, slug: String?, shots: [Int]?, count: Int, live: GameLive, total: Int?) -> some View {
        HStack(spacing: 6) {
            TeamLogo(slug: slug, size: 26)
            Text(name).font(.subheadline.weight(.medium)).lineLimit(1).minimumScaleFactor(0.8)
            Spacer(minLength: 2)
            ForEach(1...count, id: \.self) { p in
                Text(shots.map { p <= $0.count ? "\($0[p - 1])" : "–" } ?? "\(live.goals(inColumn: p, slug: slug, isPlayoff: current.isPlayoff))")
                    .frame(width: 28)
            }
            Text(shots.map { "\($0.reduce(0, +))" } ?? total.map(String.init) ?? "–").fontWeight(.semibold).frame(width: 36)
        }.font(.subheadline).monospacedDigit()
    }
    private func attempts(_ values: [GameLive.Attempt], team: String, live: GameLive) -> some View {
        ForEach(Array(values.enumerated()), id: \.offset) { _, attempt in
            LabeledContent("\(live.name(attempt.playerId)) · \(team)", value: attempt.scored ? "Goal" : "No goal").font(.subheadline)
        }
    }
    @MainActor private func load(force: Bool = false) async {
        guard !loading else { return }
        loading = true
        defer { loading = false; hasLoaded = true }
        async let events = fetchEvents(maxAge: force ? 0 : (current.status == "live" ? 10 : 45))
        do {
            let result: GameDetail = try await LeagueAPI.fetch("/game/\(game.id)", maxAge: force ? 0 : (current.status == "live" ? 10 : 45))
            detail = result
            error = nil
        } catch { self.error = detail == nil ? "Couldn't load the box score. Please try again." : "Couldn't refresh. Showing the last loaded box score." }
        do { live = try await events; eventsError = false }
        catch { eventsError = true }
    }
    static func prefetch(_ game: Game) async {
        let age: TimeInterval = game.status == "live" ? 10 : 45
        async let detail: GameDetail? = try? LeagueAPI.fetch("/game/\(game.id)", maxAge: age)
        async let events: GameLive? = try? LeagueAPI.fetch("/game/\(game.id)/live", maxAge: age)
        _ = await (detail, events)
    }
    private func fetchEvents(maxAge: TimeInterval) async throws -> GameLive? {
        do { return try await LeagueAPI.fetch("/game/\(game.id)/live", maxAge: maxAge) }
        catch let error as URLError where error.code == .fileDoesNotExist { return nil }
    }
}

private struct GameStarRow: View {
    let rank: Int
    let name: String
    let slug: String?
    let stats: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var badgeWidth = 44
    @ScaledMetric(relativeTo: .subheadline) private var badgeHeight = 30

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 12))

        layout {
            HStack(spacing: 12) {
                HStack(spacing: 4) {
                    Image(systemName: "star.fill").font(.caption2.weight(.semibold))
                    Text("\(rank)").font(.system(.subheadline, design: .rounded, weight: .bold))
                }
                .foregroundStyle(.primary)
                .frame(width: badgeWidth, height: badgeHeight)
                .background(Color.primary.opacity(0.06), in: Capsule())

                TeamLogo(slug: slug, size: 40)
            }

            VStack(alignment: .leading, spacing: 5) {
                Text(name).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                if let stats {
                    Text(stats).font(.caption).foregroundStyle(.secondary).monospacedDigit()
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 6)
        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(rank == 1 ? "First" : rank == 2 ? "Second" : "Third") star, \(name)\(stats.map { ", " + $0 } ?? "")")
    }
}

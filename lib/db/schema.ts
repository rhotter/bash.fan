import {
  pgTable,
  pgSequence,
  text,
  boolean,
  integer,
  doublePrecision,
  serial,
  jsonb,
  timestamp,
  primaryKey,
  index,
  unique,
  uniqueIndex,
  uuid,
  bigint,
  foreignKey,
  check,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import type { FantasyConfig } from "@/lib/fantasy/config"

// Game IDs are "g<n>", allocated from this sequence by lib/db/game-id.ts. Declared here so
// `drizzle-kit push` doesn't drop it.
export const gamesGenSeq = pgSequence("games_gen_seq")

// ─── Seasons ────────────────────────────────────────────────────────────────

export const seasons = pgTable("seasons", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  leagueId: text("league_id"),
  isCurrent: boolean("is_current").notNull().default(false),
  seasonType: text("season_type").notNull().default("fall"),
  status: text("status").notNull().default("active"),
  standingsMethod: text("standings_method").notNull().default("pts-pbla"),
  gameLength: integer("game_length").notNull().default(60),
  defaultLocation: text("default_location"),
  adminNotes: text("admin_notes"),
  statsOnly: boolean("stats_only").notNull().default(false),
  playoffTeams: integer("playoff_teams").default(4),
  enableSync: boolean("enable_sync").notNull().default(true),
})

// ─── Franchises ─────────────────────────────────────────────────────────────
// Persistent franchise identity across seasons. In BASH, franchises are
// identified by color (e.g., the "red" franchise has been Cherry Bombs,
// Red Army, No Regretzkys). Color is used for draft board theming and team pages.

export const franchises = pgTable("franchises", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  color: text("color"),
})

// ─── Teams ──────────────────────────────────────────────────────────────────

export const teams = pgTable("teams", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
})

// ─── Season Teams ───────────────────────────────────────────────────────────

export const seasonTeams = pgTable(
  "season_teams",
  {
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id),
    teamSlug: text("team_slug")
      .notNull()
      .references(() => teams.slug),
    franchiseSlug: text("franchise_slug")
      .references(() => franchises.slug),
    color: text("color"),  // Per-season team color (overrides franchise color when set)
  },
  (t) => [primaryKey({ columns: [t.seasonId, t.teamSlug] })]
)

// ─── Games ──────────────────────────────────────────────────────────────────

export const games = pgTable(
  "games",
  {
    id: text("id").primaryKey(),
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id),
    date: text("date").notNull(),
    time: text("time").notNull(),
    homeTeam: text("home_team")
      .notNull()
      .references(() => teams.slug),
    awayTeam: text("away_team")
      .notNull()
      .references(() => teams.slug),
    homeScore: integer("home_score"),
    awayScore: integer("away_score"),
    status: text("status").notNull().default("upcoming"),
    isOvertime: boolean("is_overtime").notNull().default(false),
    isPlayoff: boolean("is_playoff").notNull().default(false),
    isForfeit: boolean("is_forfeit").notNull().default(false),
    location: text("location").default("The Lick"),
    hasBoxscore: boolean("has_boxscore").notNull().default(false),
    notes: text("notes"),
    title: text("title"),
    // ─── Schedule Management (additive) ─────────────────────────────────
    gameType: text("game_type").notNull().default("regular"),
    hasShootout: boolean("has_shootout").notNull().default(false),
    awayNotes: text("away_notes"),
    homeNotes: text("home_notes"),
    homePlaceholder: text("home_placeholder"),
    awayPlaceholder: text("away_placeholder"),
    nextGameId: text("next_game_id"),
    nextGameSlot: text("next_game_slot"),
    bracketRound: text("bracket_round"),
    seriesId: text("series_id"),
    seriesGameNumber: integer("series_game_number"),
  },
  (t) => [
    index("idx_games_season").on(t.seasonId),
    index("idx_games_status").on(t.status),
  ]
)

// ─── Players ────────────────────────────────────────────────────────────────

export const players = pgTable("players", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
})

// ─── Player Seasons ─────────────────────────────────────────────────────────

export const playerSeasons = pgTable(
  "player_seasons",
  {
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id),
    teamSlug: text("team_slug")
      .notNull()
      .references(() => teams.slug),
    isGoalie: boolean("is_goalie").notNull().default(false),
    isCaptain: boolean("is_captain").notNull().default(false),
    isRookie: boolean("is_rookie").notNull().default(false),
    registrationMeta: jsonb("registration_meta"),  // Sportability CSV import snapshot (skill, positions, age, etc.)
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.seasonId, t.teamSlug] }),
    index("idx_player_seasons_season").on(t.seasonId),
    index("idx_player_seasons_player").on(t.playerId),
  ]
)

// ─── Player Game Stats ──────────────────────────────────────────────────────

export const playerGameStats = pgTable(
  "player_game_stats",
  {
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    teamSlug: text("team_slug").references(() => teams.slug),
    goals: integer("goals").notNull().default(0),
    assists: integer("assists").notNull().default(0),
    points: integer("points").notNull().default(0),
    gwg: integer("gwg").notNull().default(0),
    ppg: integer("ppg").notNull().default(0),
    shg: integer("shg").notNull().default(0),
    eng: integer("eng").notNull().default(0),
    hatTricks: integer("hat_tricks").notNull().default(0),
    pen: integer("pen").notNull().default(0),
    pim: integer("pim").notNull().default(0),
    isSub: boolean("is_sub").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.gameId] }),
    index("idx_player_game_stats_game").on(t.gameId),
    index("idx_player_game_stats_player").on(t.playerId),
    index("idx_player_game_stats_team").on(t.teamSlug),
  ]
)

// ─── Goalie Game Stats ──────────────────────────────────────────────────────

export const goalieGameStats = pgTable(
  "goalie_game_stats",
  {
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    teamSlug: text("team_slug").references(() => teams.slug),
    seconds: integer("seconds").notNull().default(0),
    goalsAgainst: integer("goals_against").notNull().default(0),
    shotsAgainst: integer("shots_against").notNull().default(0),
    saves: integer("saves").notNull().default(0),
    shutouts: integer("shutouts").notNull().default(0),
    goalieAssists: integer("goalie_assists").notNull().default(0),
    result: text("result"),
    isSub: boolean("is_sub").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.gameId] }),
    index("idx_goalie_game_stats_game").on(t.gameId),
    index("idx_goalie_game_stats_player").on(t.playerId),
    index("idx_goalie_game_stats_team").on(t.teamSlug),
  ]
)

// ─── Game Officials ─────────────────────────────────────────────────────────

export const gameOfficials = pgTable(
  "game_officials",
  {
    id: serial("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    name: text("name").notNull(),
    role: text("role").notNull().default("ref"),
  },
  (t) => [index("idx_game_officials_game").on(t.gameId)]
)

// ─── Sync Metadata ──────────────────────────────────────────────────────────

export const syncMetadata = pgTable("sync_metadata", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
})

// ─── Player Awards ──────────────────────────────────────────────────────────

export const playerAwards = pgTable(
  "player_awards",
  {
    id: serial("id").primaryKey(),
    playerName: text("player_name").notNull(),
    playerId: integer("player_id").references(() => players.id),
    seasonId: text("season_id").notNull(),
    awardType: text("award_type").notNull(),
  },
  (t) => [
    unique().on(t.playerName, t.seasonId, t.awardType),
    index("idx_player_awards_player").on(t.playerId),
    index("idx_player_awards_season").on(t.seasonId),
  ]
)

// ─── Hall of Fame ───────────────────────────────────────────────────────────

export const hallOfFame = pgTable(
  "hall_of_fame",
  {
    id: serial("id").primaryKey(),
    playerName: text("player_name").notNull(),
    playerId: integer("player_id").references(() => players.id),
    classYear: integer("class_year").notNull(),
    wing: text("wing").notNull().default("players"),
    yearsActive: text("years_active"),
    achievements: text("achievements"),
  },
  (t) => [
    unique().on(t.playerName, t.classYear),
    index("idx_hall_of_fame_player").on(t.playerId),
  ]
)

// ─── Player Season Stats (historical) ───────────────────────────────────────

export const playerSeasonStats = pgTable(
  "player_season_stats",
  {
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id),
    teamSlug: text("team_slug")
      .notNull()
      .references(() => teams.slug),
    isPlayoff: boolean("is_playoff").notNull().default(false),
    gp: integer("gp").notNull().default(0),
    goals: integer("goals").notNull().default(0),
    assists: integer("assists").notNull().default(0),
    points: integer("points").notNull().default(0),
    gwg: integer("gwg").notNull().default(0),
    ppg: integer("ppg").notNull().default(0),
    shg: integer("shg").notNull().default(0),
    eng: integer("eng").notNull().default(0),
    hatTricks: integer("hat_tricks").notNull().default(0),
    pen: integer("pen").notNull().default(0),
    pim: integer("pim").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.seasonId, t.teamSlug, t.isPlayoff] }),
    index("idx_player_season_stats_season").on(t.seasonId),
    index("idx_player_season_stats_player").on(t.playerId),
  ]
)

// ─── Game Live ──────────────────────────────────────────────────────────────

export const gameLive = pgTable(
  "game_live",
  {
    gameId: text("game_id")
      .primaryKey()
      .references(() => games.id),
    state: jsonb("state").notNull().default({}),
    pinHash: text("pin_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [index("idx_game_live_updated").on(t.updatedAt)]
)

// Private, append-only observations for video alignment. Retries deduplicate by game + entry ID.
export const gameTimingEvents = pgTable("game_timing_events", {
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  entryId: text("entry_id").notNull(),
  kind: text("kind").notNull(),
  action: text("action").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  source: text("source").notNull(),
  period: integer("period").notNull(),
  clockSeconds: doublePrecision("clock_seconds").notNull(),
  details: jsonb("details").notNull(),
}, (t) => [
  primaryKey({ columns: [t.gameId, t.entryId] }),
  index("idx_game_timing_events_capture").on(t.gameId, t.capturedAt),
])

// Short-lived diagnostic metadata only. Do not expose it through public game reads.
export const scorekeeperSessionAudit = pgTable("scorekeeper_session_audit", {
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull(),
  mutationId: uuid("mutation_id").notNull(),
  operation: text("operation").notNull(),
  outcome: text("outcome").notNull(),
  expectedRevision: bigint("expected_revision", { mode: "number" }),
  savedRevision: bigint("saved_revision", { mode: "number" }),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.gameId, t.sessionId, t.mutationId, t.operation, t.outcome] }),
  index("idx_scorekeeper_session_audit_game_recorded").on(t.gameId, t.recordedAt),
  index("idx_scorekeeper_session_audit_expiry").on(t.recordedAt),
  check("scorekeeper_session_audit_operation", sql`${t.operation} IN ('save', 'finalize')`),
  check("scorekeeper_session_audit_outcome", sql`${t.outcome} IN ('accepted', 'conflict')`),
])

// ─── Auth (NextAuth Drizzle Adapter) ────────────────────────────────────────
// Tables: users, accounts, sessions, verification_tokens — match the
// adapter's expected shape exactly. See https://authjs.dev/reference/adapter/drizzle.

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("email_verified", { withTimezone: true }),
  image: text("image"),
  passwordHash: text("password_hash"),
  playerId: integer("player_id").references(() => players.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const accounts = pgTable(
  "accounts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    expiresAt: integer("expires_at"),
    tokenType: text("token_type"),
    scope: text("scope"),
    idToken: text("id_token"),
    sessionState: text("session_state"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })]
)

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { withTimezone: true }).notNull(),
})

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })]
)

// ─── Registration Periods ───────────────────────────────────────────────────

export const registrationPeriods = pgTable("registration_periods", {
  id: text("id").primaryKey(),
  seasonId: text("season_id")
    .notNull()
    .references(() => seasons.id),
  status: text("status").notNull().default("draft"), // draft | open | closed
  dateOpen: timestamp("date_open", { withTimezone: true }),
  dateClose: timestamp("date_close", { withTimezone: true }),
  baseFee: integer("base_fee").notNull().default(0), // cents
  maxPlayers: integer("max_players"),
  ageMinimum: integer("age_minimum"),
  ageAsOfDate: text("age_as_of_date"),
  earlybirdDeadline: timestamp("earlybird_deadline", { withTimezone: true }),
  earlybirdDiscount: integer("earlybird_discount").default(0),
  lateFeeDate: timestamp("late_fee_date", { withTimezone: true }),
  lateFeeAmount: integer("late_fee_amount").default(0),
  requiresEmergencyInfo: boolean("requires_emergency_info").notNull().default(true),
  requiresJerseySize: boolean("requires_jersey_size").notNull().default(false),
  confirmationEmailBody: text("confirmation_email_body"),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ─── Custom Questions (per period) ──────────────────────────────────────────

export const registrationQuestions = pgTable(
  "registration_questions",
  {
    id: serial("id").primaryKey(),
    periodId: text("period_id")
      .notNull()
      .references(() => registrationPeriods.id, { onDelete: "cascade" }),
    questionText: text("question_text").notNull(),
    questionType: text("question_type").notNull().default("text"), // text | select
    options: jsonb("options"),
    sortOrder: integer("sort_order").notNull().default(0),
    isRequired: boolean("is_required").notNull().default(false),
  },
  (t) => [index("idx_registration_questions_period").on(t.periodId)]
)

// ─── Legal Notices / Waivers ────────────────────────────────────────────────

export const legalNotices = pgTable("legal_notices", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  ackType: text("ack_type").notNull().default("basic"), // basic | legal
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

export const registrationPeriodNotices = pgTable(
  "registration_period_notices",
  {
    periodId: text("period_id")
      .notNull()
      .references(() => registrationPeriods.id, { onDelete: "cascade" }),
    noticeId: integer("notice_id")
      .notNull()
      .references(() => legalNotices.id),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.noticeId] })]
)

// ─── Registrations ──────────────────────────────────────────────────────────
// NOTE: rookie status is NOT stored here — it's derived from prior `paid`
// registrations + prior fall `player_seasons` rows. See PRD §3.9.

export const registrations = pgTable(
  "registrations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    periodId: text("period_id")
      .notNull()
      .references(() => registrationPeriods.id),
    status: text("status").notNull().default("draft"),
    // draft | pending_payment | registered_unpaid | paid | cancelled | waitlisted
    registrationType: text("registration_type").notNull().default("individual"),
    teamSlug: text("team_slug").references(() => teams.slug),

    // Contact snapshot
    phone: text("phone"),
    address: text("address"),

    // Personal
    birthdate: text("birthdate"),
    gender: text("gender"),
    tshirtSize: text("tshirt_size"),

    // Emergency / Medical
    emergencyName: text("emergency_name"),
    emergencyPhone: text("emergency_phone"),
    healthPlan: text("health_plan"),
    healthPlanId: text("health_plan_id"),
    doctorName: text("doctor_name"),
    doctorPhone: text("doctor_phone"),
    medicalNotes: text("medical_notes"),

    // Experience
    yearsPlayed: integer("years_played"),
    skillLevel: text("skill_level"),
    positions: text("positions"),
    lastLeague: text("last_league"),
    lastTeam: text("last_team"),
    miscNotes: text("misc_notes"),

    // Payment
    amountPaid: integer("amount_paid"),
    discountCodeId: integer("discount_code_id"), // soft ref; FK added below if needed
    stripeSessionId: text("stripe_session_id"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    manualPayment: boolean("manual_payment").notNull().default(false),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [
    index("idx_registrations_user").on(t.userId),
    index("idx_registrations_period").on(t.periodId),
    unique().on(t.userId, t.periodId),
  ]
)

// ─── Custom Answers ─────────────────────────────────────────────────────────

export const registrationAnswers = pgTable(
  "registration_answers",
  {
    registrationId: text("registration_id")
      .notNull()
      .references(() => registrations.id, { onDelete: "cascade" }),
    questionId: integer("question_id")
      .notNull()
      .references(() => registrationQuestions.id),
    answer: text("answer"),
  },
  (t) => [primaryKey({ columns: [t.registrationId, t.questionId] })]
)

// ─── Notice Acknowledgements ────────────────────────────────────────────────

export const noticeAcknowledgements = pgTable(
  "notice_acknowledgements",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    noticeId: integer("notice_id")
      .notNull()
      .references(() => legalNotices.id),
    noticeVersion: integer("notice_version").notNull(),
    registrationId: text("registration_id").references(() => registrations.id),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [index("idx_notice_ack_user").on(t.userId)]
)

// ─── Discount Codes ─────────────────────────────────────────────────────────

export const discountCodes = pgTable("discount_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  reason: text("reason"),
  amountOff: integer("amount_off").notNull(), // cents (flat dollar)
  limitation: text("limitation").notNull().default("unlimited"),
  // unlimited | once_per_family | once_per_registrant
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const registrationPeriodDiscounts = pgTable(
  "registration_period_discounts",
  {
    periodId: text("period_id")
      .notNull()
      .references(() => registrationPeriods.id, { onDelete: "cascade" }),
    discountId: integer("discount_id")
      .notNull()
      .references(() => discountCodes.id),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.discountId] })]
)

// ─── Extras / Add-Ons ───────────────────────────────────────────────────────

export const extras = pgTable("extras", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  price: integer("price").notNull().default(0), // cents
  detailType: text("detail_type"), // null | text | size_dropdown
  detailLabel: text("detail_label"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

export const registrationPeriodExtras = pgTable(
  "registration_period_extras",
  {
    periodId: text("period_id")
      .notNull()
      .references(() => registrationPeriods.id, { onDelete: "cascade" }),
    extraId: integer("extra_id")
      .notNull()
      .references(() => extras.id),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.extraId] })]
)

export const registrationExtras = pgTable(
  "registration_extras",
  {
    registrationId: text("registration_id")
      .notNull()
      .references(() => registrations.id, { onDelete: "cascade" }),
    extraId: integer("extra_id")
      .notNull()
      .references(() => extras.id),
    detail: text("detail"),
  },
  (t) => [primaryKey({ columns: [t.registrationId, t.extraId] })]
)

// ─── Draft Instances ────────────────────────────────────────────────────────

export const draftInstances = pgTable("draft_instances", {
  id: text("id").primaryKey(),
  seasonId: text("season_id")
    .notNull()
    .references(() => seasons.id),
  seasonType: text("season_type").notNull().default("fall"), // snapshot from seasons.seasonType at creation
  name: text("name").notNull(),
  status: text("status").notNull().default("draft"),
  draftType: text("draft_type").notNull().default("snake"),
  rounds: integer("rounds").notNull().default(14),
  timerSeconds: integer("timer_seconds").notNull().default(120),
  maxKeepers: integer("max_keepers").notNull().default(8),
  draftDate: timestamp("draft_date", { withTimezone: true }),
  location: text("location"),
  currentRound: integer("current_round"),
  currentPick: integer("current_pick"),
  // Timer state — same pattern as LiveGameState in scorekeeper-types.ts
  // Client computes: remaining = timerCountdown - (Date.now() - timerStartedAt) / 1000
  timerCountdown: integer("timer_countdown"),
  timerRunning: boolean("timer_running").notNull().default(false),
  timerStartedAt: timestamp("timer_started_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
})

// ─── Draft Team Order ───────────────────────────────────────────────────────

export const draftTeamOrder = pgTable(
  "draft_team_order",
  {
    draftId: text("draft_id")
      .notNull()
      .references(() => draftInstances.id, { onDelete: "cascade" }),
    teamSlug: text("team_slug")
      .notNull()
      .references(() => teams.slug),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.teamSlug] }),
    index("idx_draft_team_order").on(t.draftId, t.position),
  ]
)

// ─── Draft Pool (Eligible Players) ──────────────────────────────────────────

export const draftPool = pgTable(
  "draft_pool",
  {
    draftId: text("draft_id")
      .notNull()
      .references(() => draftInstances.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    isKeeper: boolean("is_keeper").notNull().default(false),
    keeperTeamSlug: text("keeper_team_slug")
      .references(() => teams.slug),
    keeperRound: integer("keeper_round"),
    registrationMeta: jsonb("registration_meta"),  // Sportability CSV import snapshot (see prd-draft.md §5.1)
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.playerId] }),
    index("idx_draft_pool_keepers").on(t.draftId, t.keeperTeamSlug),
    index("idx_draft_pool_draft_player").on(t.draftId, t.playerId),
  ]
)

// ─── Draft Picks ────────────────────────────────────────────────────────────
// PICK PRE-GENERATION: When the draft transitions to `live`, all pick slots
// are pre-generated as rows with `playerId = null`. For snake drafts, even
// rounds reverse the team order. Keeper picks are immediately filled.
// The "current pick" = first row where `playerId IS NULL`, ordered by `pickNumber`.

export const draftPicks = pgTable(
  "draft_picks",
  {
    id: text("id").primaryKey(),
    draftId: text("draft_id")
      .notNull()
      .references(() => draftInstances.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    pickNumber: integer("pick_number").notNull(),
    teamSlug: text("team_slug")
      .notNull()
      .references(() => teams.slug),
    originalTeamSlug: text("original_team_slug")
      .notNull()
      .references(() => teams.slug),
    playerId: integer("player_id")
      .references(() => players.id),
    pickedAt: timestamp("picked_at", { withTimezone: true }),
    isKeeper: boolean("is_keeper").notNull().default(false),
  },
  (t) => [
    index("idx_draft_picks_draft").on(t.draftId),
    index("idx_draft_picks_team").on(t.draftId, t.teamSlug),
    unique("uq_draft_picks_slot").on(t.draftId, t.round, t.pickNumber),
  ]
)

// ─── Draft Trades ───────────────────────────────────────────────────────────

export const draftTrades = pgTable("draft_trades", {
  id: text("id").primaryKey(),
  draftId: text("draft_id")
    .notNull()
    .references(() => draftInstances.id, { onDelete: "cascade" }),
  teamASlug: text("team_a_slug")
    .notNull()
    .references(() => teams.slug),
  teamBSlug: text("team_b_slug")
    .notNull()
    .references(() => teams.slug),
  tradeType: text("trade_type").notNull(),
  description: text("description"),
  tradedAt: timestamp("traded_at", { withTimezone: true }).defaultNow(),
})

// ─── Draft Trade Items (what was exchanged) ─────────────────────────────────
// For pre-draft trades (before picks are generated), `pickId` is null and
// `round` + `position` identify the pick slot. Resolved to `pickId` at draft start.

export const draftTradeItems = pgTable(
  "draft_trade_items",
  {
    id: serial("id").primaryKey(),
    tradeId: text("trade_id")
      .notNull()
      .references(() => draftTrades.id, { onDelete: "cascade" }),
    fromTeamSlug: text("from_team_slug")
      .notNull()
      .references(() => teams.slug),
    toTeamSlug: text("to_team_slug")
      .notNull()
      .references(() => teams.slug),
    pickId: text("pick_id")
      .references(() => draftPicks.id),
    round: integer("round"),
    position: integer("position"),
    playerId: integer("player_id")
      .references(() => players.id),
  }
)

// ─── Draft Activity Log ─────────────────────────────────────────────────────

export const draftLog = pgTable("draft_log", {
  id: serial("id").primaryKey(),
  draftId: text("draft_id")
    .notNull()
    .references(() => draftInstances.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  detail: jsonb("detail"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
})

// ─── Ad-Hoc Game Rosters (Exhibition / Tryout) ──────────────────────────────

export const adhocGameRosters = pgTable(
  "adhoc_game_rosters",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id),
    teamSide: text("team_side").notNull(), // "home" | "away"
    isSub: boolean("is_sub").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.playerId] }),
    index("idx_adhoc_game_rosters_game").on(t.gameId),
  ]
)

// ─── Site Banners ───────────────────────────────────────────────────────────

export const siteBanners = pgTable(
  "site_banners",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    mobileLabel: text("mobile_label"),
    href: text("href").notNull(),
    variant: text("variant").notNull().default("default"),
    isActive: boolean("is_active").notNull().default(true),
    startDate: timestamp("start_date", { withTimezone: true }),
    endDate: timestamp("end_date", { withTimezone: true }),
    countdownType: text("countdown_type").notNull().default("none"),
    countdownTarget: timestamp("countdown_target", { withTimezone: true }),
    priority: integer("priority").notNull().default(10),
    dismissVersion: integer("dismiss_version").notNull().default(1),
    hideOnPaths: text("hide_on_paths").array().notNull().default(["/admin"]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_site_banners_active_priority").on(t.isActive, t.priority, t.updatedAt),
  ]
)

export type BannerVariant = "default" | "live" | "warning"
export type CountdownType = "none" | "deadline" | "event"

export type SiteBanner = typeof siteBanners.$inferSelect
export type NewSiteBanner = typeof siteBanners.$inferInsert

// Video media lives in R2/Stream. Postgres stores sessions, credentials, and timing only.
export const videoSessions = pgTable("video_sessions", {
  id: text("id").primaryKey(),
  gameId: text("game_id").references(() => games.id),
  captureDay: text("capture_day"),
  title: text("title").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, t => [uniqueIndex("video_sessions_open_game").on(t.gameId).where(sql`${t.endedAt} IS NULL AND ${t.gameId} IS NOT NULL`),
  uniqueIndex("video_sessions_capture_day").on(t.captureDay)])
export const videoCameras = pgTable("video_cameras", {
  sessionId: text("session_id").notNull().references(() => videoSessions.id),
  side: text("side").notNull(),
  tokenHash: text("token_hash"),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  recordingQuality: text("recording_quality").notNull().default("uhd60"),
  deviceName: text("device_name"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  recording: boolean("recording").notNull().default(false),
  streaming: boolean("streaming").notNull().default(false),
  battery: doublePrecision("battery"),
  error: text("error"),
  streamInputId: text("stream_input_id"),
  offsetMs: integer("offset_ms").notNull().default(0),
}, t => [primaryKey({ columns: [t.sessionId, t.side] }), check("video_cameras_side_check", sql`${t.side} IN ('left', 'right')`)])
export const videoCameraDiagnostics = pgTable("video_camera_diagnostics", {
  sessionId: text("session_id").notNull(),
  side: text("side").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  snapshot: jsonb("snapshot").notNull(),
}, t => [primaryKey({ columns: [t.sessionId, t.side] }),
  foreignKey({ columns: [t.sessionId, t.side], foreignColumns: [videoCameras.sessionId, videoCameras.side] })])
export const videoSegments = pgTable("video_segments", {
  id: uuid("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  side: text("side").notNull(),
  objectKey: text("object_key").notNull().unique(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  duration: doublePrecision("duration").notNull(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
}, t => [
  foreignKey({ columns: [t.sessionId, t.side], foreignColumns: [videoCameras.sessionId, videoCameras.side] }),
  index("video_segments_session").on(t.sessionId, t.startedAt),
  check("video_segments_duration_check", sql`${t.duration} > 0 AND ${t.duration} <= 180`),
  check("video_segments_bytes_check", sql`${t.bytes} > 0 AND ${t.bytes} <= 536870912`),
])
export const videoMarkers = pgTable("video_markers", {
  id: uuid("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => videoSessions.id),
  label: text("label").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  source: text("source").notNull().default("manual"),
})

// ─── Season Trades ──────────────────────────────────────────────────────────

export const seasonTrades = pgTable(
  "season_trades",
  {
    id: serial("id").primaryKey(),
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id, { onDelete: "cascade" }),
    teamSlugs: text("team_slugs").array().notNull(),
    notes: text("notes"),
    tradedAt: timestamp("traded_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_season_trades_season").on(t.seasonId)]
)

export const seasonTradeItems = pgTable(
  "season_trade_items",
  {
    id: serial("id").primaryKey(),
    tradeId: integer("trade_id")
      .notNull()
      .references(() => seasonTrades.id, { onDelete: "cascade" }),
    itemType: text("item_type").notNull(), // 'player' | 'draft_pick'
    fromTeamSlug: text("from_team_slug")
      .notNull()
      .references(() => teams.slug),
    toTeamSlug: text("to_team_slug")
      .notNull()
      .references(() => teams.slug),
    // Populated when itemType === 'player'
    playerId: integer("player_id").references(() => players.id),
    // Populated when itemType === 'draft_pick'
    draftPickRound: integer("draft_pick_round"),
    draftPickOriginalTeamSlug: text("draft_pick_original_team_slug").references(() => teams.slug),
    draftPickTargetSeason: text("draft_pick_target_season"),
  },
  (t) => [
    index("idx_season_trade_items_trade").on(t.tradeId),
    index("idx_season_trade_items_player").on(t.playerId),
  ]
)

export type SeasonTrade = typeof seasonTrades.$inferSelect
export type NewSeasonTrade = typeof seasonTrades.$inferInsert
export type SeasonTradeItem = typeof seasonTradeItems.$inferSelect
export type NewSeasonTradeItem = typeof seasonTradeItems.$inferInsert


// Atomic throttling function lives in scripts/operator-security-schema.sql.
export const operatorAuthAttempts = pgTable("operator_auth_attempts", {
  bucket: text("bucket").primaryKey(),
  failures: integer("failures").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})

// ─── Fantasy ────────────────────────────────────────────────────────────────
// Deployed by scripts/deploy-fantasy-schema.ts. Real names and token hashes must
// stay out of public responses, and these tables stay off PUBLIC_STATS_TABLES in lib/mcp-query.ts.

// A season can run several contests, such as the regular season and the playoffs. Each has its
// own config, Managers and standings.
export const fantasySeasons = pgTable(
  "fantasy_seasons",
  {
    seasonId: text("season_id")
      .notNull()
      .references(() => seasons.id, { onDelete: "cascade" }),
    contest: text("contest").notNull().default("regular"),
    config: jsonb("config").$type<FantasyConfig>().notNull(),
    launchedAt: timestamp("launched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.seasonId, t.contest] }),
    check("fantasy_seasons_contest_check", sql`${t.contest} ~ '^[a-z0-9][a-z0-9-]{0,29}$'`),
  ]
)

export const fantasyManagers = pgTable(
  "fantasy_managers",
  {
    id: serial("id").primaryKey(),
    seasonId: text("season_id").notNull(),
    contest: text("contest").notNull().default("regular"),
    teamName: text("team_name").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fantasy_managers_season_fk",
      columns: [t.seasonId, t.contest],
      foreignColumns: [fantasySeasons.seasonId, fantasySeasons.contest],
    }).onDelete("cascade"),
    uniqueIndex("fantasy_managers_contest_team_name").on(t.seasonId, t.contest, sql`lower(${t.teamName})`),
    check("fantasy_managers_names_check", sql`char_length(${t.teamName}) BETWEEN 1 AND 40
      AND char_length(${t.firstName}) BETWEEN 1 AND 60 AND char_length(${t.lastName}) BETWEEN 1 AND 60`),
  ]
)

// Player ids are arrays rather than a child table so a save is one atomic statement.
export const fantasyLineups = pgTable(
  "fantasy_lineups",
  {
    managerId: integer("manager_id")
      .notNull()
      .references(() => fantasyManagers.id, { onDelete: "cascade" }),
    weekId: text("week_id").notNull(), // Local date of the Week's Lock, YYYY-MM-DD
    skaters: integer("skaters").array().notNull(),
    goalies: integer("goalies").array().notNull(),
    skaterBackups: integer("skater_backups").array().notNull(),
    goalieBackups: integer("goalie_backups").array().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.managerId, t.weekId] }),
    check("fantasy_lineups_week_id_check", sql`${t.weekId} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  ]
)

// One row per game a Manager predicted. Skipping a game means no row. No foreign key to
// games: standings read the games table, so a row for a vanished game is simply ignored.
export const fantasyPredictions = pgTable(
  "fantasy_predictions",
  {
    managerId: integer("manager_id")
      .notNull()
      .references(() => fantasyManagers.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    homeScore: integer("home_score").notNull(),
    awayScore: integer("away_score").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.managerId, t.gameId] }),
    // The upper bound lives in lib/fantasy/pickem.ts, so raising it needs no schema change.
    check("fantasy_predictions_scores_check", sql`${t.homeScore} >= 0 AND ${t.awayScore} >= 0 AND ${t.homeScore} <> ${t.awayScore}`),
  ]
)

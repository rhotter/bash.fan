CREATE TABLE IF NOT EXISTS scorekeeper_session_audit (
  game_id text NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  mutation_id uuid NOT NULL,
  operation text NOT NULL CONSTRAINT scorekeeper_session_audit_operation CHECK (operation IN ('save', 'finalize')),
  outcome text NOT NULL CONSTRAINT scorekeeper_session_audit_outcome CHECK (outcome IN ('accepted', 'conflict')),
  expected_revision bigint,
  saved_revision bigint,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, session_id, mutation_id, operation, outcome)
);
CREATE INDEX IF NOT EXISTS idx_scorekeeper_session_audit_game_recorded ON scorekeeper_session_audit (game_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_scorekeeper_session_audit_expiry ON scorekeeper_session_audit (recorded_at);
REVOKE ALL ON scorekeeper_session_audit FROM PUBLIC;

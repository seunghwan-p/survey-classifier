-- survey-classifier D1 schema (initial setup)
-- Cloudflare D1 Console에서 이 파일 전체를 한 번 실행한다. (모든 문장 IF NOT EXISTS / OR IGNORE 로 재실행 안전)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  settings_json TEXT,
  questions_json TEXT,
  skip_rules_json TEXT,
  results_json TEXT,
  haiku_summary_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  r2_key TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  rotation INTEGER NOT NULL DEFAULT 0,
  respondent_id TEXT,
  page_num INTEGER,
  preprocessed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_projects_user_updated ON projects(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON project_files(project_id);
CREATE INDEX IF NOT EXISTS idx_project_files_user ON project_files(user_id);

-- 초기 초대코드 1개 (max_uses=5, 만료 없음). 첫 가입자가 자동으로 role='admin' 이 된다.
INSERT OR IGNORE INTO invite_codes (code, max_uses, uses, created_by, created_at, expires_at, note)
VALUES ('SC-VMJ5-6GZV', 5, 0, 'system', '2026-12-26T15:30:00.000Z', NULL, '초기 관리자/본인 가입용');

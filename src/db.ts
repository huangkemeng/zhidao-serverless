import { neon, type NeonQueryFunction } from '@neondatabase/serverless'
import type { AppConfig } from './config'

export type Sql = NeonQueryFunction<false, false>

export interface App {
  sql: Sql
  cfg: AppConfig
}

export function createApp(cfg: AppConfig): App {
  if (!cfg.databaseUrl) {
    throw new Error('DATABASE_URL 未配置，请在 .env 中填写 Neon PostgreSQL 连接串')
  }
  return { sql: neon(cfg.databaseUrl), cfg }
}

export async function queryRows<T>(app: App, text: string, params: unknown[] = []): Promise<T[]> {
  return (await app.sql.query(text, params)) as unknown as T[]
}

export async function queryOne<T>(app: App, text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await queryRows<T>(app, text, params)
  return rows.length > 0 ? rows[0] : null
}

// 与 Go 版 internal/app/migrate.go 完全一致的建表与迁移语句。
export const schemaStatements: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
		id TEXT PRIMARY KEY,
		nickname TEXT NOT NULL,
		email TEXT NOT NULL UNIQUE,
		password_hash TEXT NOT NULL,
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	)`,
  `CREATE TABLE IF NOT EXISTS goals (
		id TEXT PRIMARY KEY,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		quadrant TEXT NOT NULL DEFAULT 'q2',
		due_date TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'active',
		creator_id TEXT NOT NULL REFERENCES users(id),
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		completed_at TIMESTAMPTZ
	)`,
  `CREATE TABLE IF NOT EXISTS goal_members (
		goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL REFERENCES users(id),
		role TEXT NOT NULL DEFAULT 'member',
		joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		PRIMARY KEY (goal_id, user_id)
	)`,
  `CREATE TABLE IF NOT EXISTS stages (
		id TEXT PRIMARY KEY,
		goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		quadrant TEXT NOT NULL DEFAULT 'q2',
		start_date TEXT NOT NULL DEFAULT '',
		due_date TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'active',
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		completed_at TIMESTAMPTZ
	)`,
  `CREATE TABLE IF NOT EXISTS tasks (
		id TEXT PRIMARY KEY,
		goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
		stage_id TEXT REFERENCES stages(id) ON DELETE SET NULL,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		assignee_id TEXT NOT NULL REFERENCES users(id),
		start_date TEXT NOT NULL DEFAULT '',
		due_date TEXT NOT NULL,
		is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
		rec_freq TEXT NOT NULL DEFAULT '',
		rec_weekdays TEXT NOT NULL DEFAULT '',
		rec_day INT NOT NULL DEFAULT 0,
		rec_end_date TEXT NOT NULL DEFAULT '',
		is_important BOOLEAN NOT NULL DEFAULT TRUE,
		is_urgent BOOLEAN NOT NULL DEFAULT FALSE,
		status TEXT NOT NULL DEFAULT 'pending',
		completed_at TIMESTAMPTZ,
		completed_by TEXT,
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	)`,
  `CREATE TABLE IF NOT EXISTS task_occurrences (
		id TEXT PRIMARY KEY,
		task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
		occur_date TEXT NOT NULL,
		completed_at TIMESTAMPTZ NOT NULL,
		completed_by TEXT NOT NULL,
		UNIQUE (task_id, occur_date)
	)`,
  `ALTER TABLE tasks ALTER COLUMN goal_id DROP NOT NULL`,
  `ALTER TABLE stages ADD COLUMN IF NOT EXISTS start_date TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_date TEXT NOT NULL DEFAULT ''`,
  // 象限只属于事项：目标与阶段的 quadrant 列保留但停用，补默认值以满足原有的 NOT NULL 约束。
  `ALTER TABLE goals ALTER COLUMN quadrant SET DEFAULT 'q2'`,
  `ALTER TABLE stages ALTER COLUMN quadrant SET DEFAULT 'q2'`,
  `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_important BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_urgent BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE INDEX IF NOT EXISTS idx_goal_members_user ON goal_members(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_stages_goal ON stages(goal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_goal ON tasks(goal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_stage ON tasks(stage_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id)`,
  `CREATE INDEX IF NOT EXISTS idx_occ_task ON task_occurrences(task_id)`,
  `CREATE INDEX IF NOT EXISTS idx_occ_date ON task_occurrences(occur_date)`,
  `ALTER TABLE tasks DROP COLUMN IF EXISTS plan_date`,
  // 手动排序：0 表示未排序，>0 为用户手动调整后的顺序（同组内数字越小越靠前）。
  `ALTER TABLE stages ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0`,
  `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0`,
]

const schemaReady = new Map<string, Promise<void>>()

async function migrate(app: App): Promise<void> {
  // 用事务级咨询锁避免多个冷启动实例并发执行 DDL 时在 pg_type 上冲突。
  const queries = [
    app.sql.query('SELECT pg_advisory_xact_lock($1::bigint)', [927401]),
    ...schemaStatements.map((stmt) => app.sql.query(stmt, [])),
  ]
  await app.sql.transaction(queries)
}

export function ensureSchema(app: App): Promise<void> {
  const key = app.cfg.databaseUrl
  let p = schemaReady.get(key)
  if (!p) {
    p = migrate(app).catch((err) => {
      schemaReady.delete(key)
      throw err
    })
    schemaReady.set(key, p)
  }
  return p
}

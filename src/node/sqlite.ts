/**
 * The notas in a SQLite file, on your own server. Same tables and queries as D1 (which is SQLite too), so the
 * migrations in `migrations/` serve both.
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Nota, Repo } from '../notas.ts'

const DPS_COUNTER = 'dps'

/** Opens (or creates) the database file. WAL keeps reads going while a nota is written. */
export const openDatabase = (path: string): DatabaseSync => {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
  return db
}

/** Applies the `.sql` files of `dir` not applied yet, in name order, each in its own transaction. */
export const migrate = (db: DatabaseSync, dir: string): string[] => {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
  const applied = new Set(db.prepare('SELECT name FROM _migrations').all().map((row) => String(row.name)))
  const pending = readdirSync(dir)
    .filter((name) => name.endsWith('.sql') && !applied.has(name))
    .sort()
  for (const name of pending) {
    db.exec('BEGIN')
    try {
      db.exec(readFileSync(join(dir, name), 'utf8'))
      db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(name, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return pending
}

export const createSqliteRepo = (db: DatabaseSync): Repo => {
  const selectOne = db.prepare('SELECT data FROM notas WHERE id = ?')
  const upsert = db.prepare(
    `INSERT INTO notas (id, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`,
  )
  const increment = db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET value = value + 1 RETURNING value')
  return {
    get: async (id) => {
      const row = selectOne.get(id)
      return row ? (JSON.parse(String(row.data)) as Nota) : null
    },
    save: async (nota) => {
      upsert.run(nota.id, nota.status, JSON.stringify(nota), nota.createdAt, nota.updatedAt)
    },
    nextNumber: async () => {
      const row = increment.get(DPS_COUNTER)
      if (!row) throw new Error('could not reserve a DPS number')
      return Number(row.value)
    },
    list: async ({ status, limit, before }) => {
      const filters = [status ? 'status = ?' : '', before ? 'created_at < ?' : ''].filter(Boolean)
      const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
      const params = [status, before].filter((value): value is string => Boolean(value))
      return db
        .prepare(`SELECT data FROM notas ${where} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, limit)
        .map((row) => JSON.parse(String(row.data)) as Nota)
    },
  }
}

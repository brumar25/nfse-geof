import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Nota } from '../notas.ts'
import { createSqliteRepo, migrate, openDatabase } from './sqlite.ts'

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'migrations')

const nota = (id: string, status: Nota['status'], createdAt: string): Nota => ({
  id,
  status,
  request: { id, serviceCode: '080201', description: 'Curso', valueCents: 100 },
  dpsNumber: 1,
  dpsId: '',
  createdAt,
  updatedAt: createdAt,
})

const setup = () => {
  const db = openDatabase(':memory:')
  migrate(db, MIGRATIONS)
  return { db, repo: createSqliteRepo(db) }
}

describe('migrate', () => {
  it('applies each migration once', () => {
    const db = openDatabase(':memory:')
    expect(migrate(db, MIGRATIONS)).toEqual(['0001_init.sql'])
    expect(migrate(db, MIGRATIONS)).toEqual([])
  })
})

describe('createSqliteRepo', () => {
  it('saves, reads back and updates a nota', async () => {
    const { repo } = setup()
    expect(await repo.get('a')).toBeNull()
    await repo.save(nota('a', 'pending', '2026-12-01T10:00:00Z'))
    await repo.save({ ...nota('a', 'issued', '2026-12-01T10:00:00Z'), accessKey: '1'.repeat(50) })
    expect(await repo.get('a')).toMatchObject({ status: 'issued', accessKey: '1'.repeat(50) })
  })

  it('never repeats a DPS number', async () => {
    const { repo } = setup()
    expect([await repo.nextNumber(), await repo.nextNumber(), await repo.nextNumber()]).toEqual([1, 2, 3])
  })

  it('lists the newest first, by status and page', async () => {
    const { repo } = setup()
    await repo.save(nota('old', 'issued', '2026-12-01T10:00:00Z'))
    await repo.save(nota('mid', 'rejected', '2026-12-02T10:00:00Z'))
    await repo.save(nota('new', 'issued', '2026-12-03T10:00:00Z'))
    const ids = (notas: Nota[]) => notas.map((item) => item.id)
    expect(ids(await repo.list({ limit: 10 }))).toEqual(['new', 'mid', 'old'])
    expect(ids(await repo.list({ status: 'issued', limit: 10 }))).toEqual(['new', 'old'])
    expect(ids(await repo.list({ limit: 1, before: '2026-12-03T10:00:00Z' }))).toEqual(['mid'])
  })
})

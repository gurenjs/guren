/**
 * What a seeded value is written as in a test (RFC 0048 §3): the kind of literal a column reads back as,
 * which its insert type takes. Read from a plan column's type, or from a schema column's builder and its
 * `mode` per dialect; a column whose kind cannot be read has none, and the scaffold writes no value for it.
 */

import { COLUMN_RECORD_TYPES } from '../schema-columns'
import type { SchemaColumn, SchemaDialect } from '../schema-parser'
import type { PlanColumn } from './schema'

export type SeedLiteral = 'string' | 'number' | 'boolean' | 'Date' | 'json'

const RECORD_LITERALS: Record<string, SeedLiteral> = { string: 'string', number: 'number', boolean: 'boolean', Date: 'Date', unknown: 'json' }

export function planColumnLiteral(dialect: SchemaDialect, type: PlanColumn['type']): SeedLiteral {
  return RECORD_LITERALS[COLUMN_RECORD_TYPES[dialect][type]]!
}

const TEXT_BUILDERS = new Set(['text', 'varchar', 'char', 'uuid', 'citext', 'tinytext', 'mediumtext', 'longtext', 'enum', 'mysqlEnum', 'pgEnum', 'inet', 'cidr', 'macaddr', 'interval', 'time'])
const NUMBER_BUILDERS = new Set(['integer', 'int', 'smallint', 'tinyint', 'mediumint', 'serial', 'smallserial', 'real', 'double', 'doublePrecision', 'float'])
const DECIMAL_BUILDERS = new Set(['numeric', 'decimal'])
const BIGINT_BUILDERS = new Set(['bigint', 'bigserial'])
const DATE_DEFAULT: Record<SchemaDialect, Record<string, SeedLiteral>> = {
  pg: { timestamp: 'Date', date: 'string' },
  mysql: { timestamp: 'Date', datetime: 'Date', date: 'Date' },
  sqlite: {},
}

/** The literal a schema column takes; `undefined` where the builder, its options or its mode cannot be read. */
export function schemaColumnLiteral(dialect: SchemaDialect, column: SchemaColumn): SeedLiteral | undefined {
  const builder = column.builder ?? column.type
  if (builder === undefined || column.opaqueBuilder || column.opaqueOptions || column.narrowed || column.type?.endsWith('[]')) return undefined
  const mode = column.mode
  if (dialect === 'sqlite') {
    if (builder === 'integer' || builder === 'int') {
      if (mode === undefined || mode === 'number') return 'number'
      if (mode === 'timestamp' || mode === 'timestamp_ms') return 'Date'
      return mode === 'boolean' ? 'boolean' : undefined
    }
    if (builder === 'text') return mode === 'json' ? 'json' : mode === undefined ? 'string' : undefined
    if (builder === 'real') return 'number'
    if (builder === 'numeric') return mode === undefined || mode === 'string' ? 'string' : mode === 'number' ? 'number' : undefined
    return undefined
  }
  const time = DATE_DEFAULT[dialect][builder]
  if (time !== undefined) return mode === 'string' ? 'string' : mode === 'date' ? 'Date' : mode === undefined ? time : undefined
  if (DECIMAL_BUILDERS.has(builder)) return mode === undefined || mode === 'string' ? 'string' : mode === 'number' ? 'number' : undefined
  if (BIGINT_BUILDERS.has(builder)) return mode === 'number' ? 'number' : undefined
  if (mode !== undefined) return undefined
  if (TEXT_BUILDERS.has(builder)) return 'string'
  if (NUMBER_BUILDERS.has(builder)) return 'number'
  if (builder === 'boolean') return 'boolean'
  if (builder === 'json' || builder === 'jsonb') return 'json'
  return undefined
}

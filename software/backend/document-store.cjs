const { DatabaseSync } = require('node:sqlite')
const { AsyncLocalStorage } = require('node:async_hooks')
const { randomUUID } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { recordDuration } = require('./performance-metrics.cjs')

const op = Symbol('query')
const operator = (predicate) => ({ [op]: predicate })

function field(record, path) {
  return path.split('.').reduce((value, key) => value == null ? undefined : value[key], record)
}

function matches(record, condition) {
  if (condition && condition[op]) return condition[op](record)
  return Object.entries(condition || {}).every(([key, criterion]) => {
    const value = field(record, key)
    return criterion && criterion[op] ? criterion[op](value) : isDeepStrictEqual(value, criterion)
  })
}

function jsonPath(fieldPath) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(fieldPath)) return ''
  return '$.' + fieldPath.split('.').map(part => `"${part}"`).join('.')
}

function sqlCondition(condition) {
  if (!condition || typeof condition !== 'object' || Array.isArray(condition)
    || Object.getOwnPropertySymbols(condition).length) return null
  const clauses = []
  const parameters = []
  for (const [fieldPath, value] of Object.entries(condition)) {
    const path = jsonPath(fieldPath)
    if (!path || value === null || (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) return null
    if (typeof value === 'number' && !Number.isFinite(value)) return null
    const jsonType = typeof value === 'string' ? "'text'" : typeof value === 'boolean' ? (value ? "'true'" : "'false'") : "'integer','real'"
    if (typeof value === 'number') {
      clauses.push(`json_type(body, '${path}') IN (${jsonType}) AND json_extract(body, '${path}') = ?`)
      parameters.push(value)
    } else if (typeof value === 'boolean') {
      clauses.push(`json_type(body, '${path}') = ${jsonType} AND json_extract(body, '${path}') = ${value ? 1 : 0}`)
    } else {
      clauses.push(`json_type(body, '${path}') = ${jsonType} AND json_extract(body, '${path}') = ?`)
      parameters.push(value)
    }
  }
  return { clauses, parameters }
}

function sqlFilters(filters) {
  const clauses = []
  const parameters = []
  for (const filter of filters) {
    const condition = sqlCondition(filter)
    if (!condition) return null
    clauses.push(...condition.clauses)
    parameters.push(...condition.parameters)
  }
  return { clauses, parameters }
}

function createDocumentStore(filename) {
  const sql = new DatabaseSync(filename)
  sql.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS documents (collection TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(collection,id));
    CREATE INDEX IF NOT EXISTS documents_collection_village_idx ON documents(collection, json_extract(body, '$."villageId"'));
    CREATE INDEX IF NOT EXISTS documents_collection_document_idx ON documents(collection, json_extract(body, '$."documentId"'));
    CREATE INDEX IF NOT EXISTS documents_collection_status_idx ON documents(collection, json_extract(body, '$."status"'));
    CREATE INDEX IF NOT EXISTS documents_collection_scope_idx ON documents(collection, json_extract(body, '$."userScopeId"'));
    CREATE INDEX IF NOT EXISTS documents_collection_village_active_idx ON documents(collection, json_extract(body, '$."villageId"'), json_extract(body, '$."active"'));
    CREATE INDEX IF NOT EXISTS documents_collection_document_stage_idx ON documents(collection, json_extract(body, '$."documentId"'), json_extract(body, '$."indexStatus"'));`)
  const list = sql.prepare('SELECT body FROM documents WHERE collection=? ORDER BY rowid')
  const load = sql.prepare('SELECT body FROM documents WHERE collection=? AND id=?')
  const insert = sql.prepare('INSERT INTO documents(collection,id,body) VALUES(?,?,?)')
  const write = sql.prepare('INSERT INTO documents(collection,id,body) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET body=excluded.body')
  const erase = sql.prepare('DELETE FROM documents WHERE collection=? AND id=?')
  const transaction = new AsyncLocalStorage()
  let queue = Promise.resolve()

  function serial(action) {
    if (transaction.getStore()?.active) return Promise.resolve().then(action)
    const scheduled = queue.then(action)
    queue = scheduled.catch(() => {})
    return scheduled
  }

  function collection(name) {
    const find = (id) => {
      const row = load.get(name, id)
      return row ? JSON.parse(row.body) : null
    }
    const replace = (id, data, statement = write) => {
      statement.run(name, id, JSON.stringify({ ...data, _id: id }))
    }
    function query({ filters = [], orders = [], offset = 0, size = 100 } = {}) {
      const compiled = sqlFilters(filters)
      const whereSql = compiled && compiled.clauses.length ? ' AND ' + compiled.clauses.join(' AND ') : ''
      const baseParameters = compiled ? compiled.parameters : []
      const sqlOrder = compiled && orders.every(([fieldPath]) => jsonPath(fieldPath))
        ? orders.map(([fieldPath, direction]) => `json_extract(body, '${jsonPath(fieldPath)}') ${direction === 'desc' ? 'DESC' : 'ASC'}`).join(', ')
        : ''
      const canUseSql = Boolean(compiled && (orders.length === 0 || sqlOrder))
      const result = () => list.all(name).map(({ body }) => JSON.parse(body)).filter(row =>
        filters.every(condition => matches(row, condition)))
      const execute = (operation, action) => {
        const startedAt = performance.now()
        const value = action()
        recordDuration(`db.${name}.${operation}.${canUseSql ? 'sql' : 'scan'}`, performance.now() - startedAt)
        return value
      }
      const withOptions = (changes) => query({ filters, orders, offset, size, ...changes })
      return {
        where: (condition) => withOptions({ filters: filters.concat(condition) }),
        orderBy: (key, direction = 'asc') => withOptions({ orders: orders.concat([[key, direction]]) }),
        skip: (value) => withOptions({ offset: Math.max(0, Number(value) || 0) }),
        limit: (value) => withOptions({ size: Math.max(0, Number(value) || 0) }),
        count: () => serial(() => execute('count', () => canUseSql
          ? sql.prepare('SELECT COUNT(*) AS total FROM documents WHERE collection=?' + whereSql).get(name, ...baseParameters).total
          : result().length)).then(total => ({ total })),
        get: () => serial(() => {
          if (canUseSql) {
            const orderSql = sqlOrder ? ' ORDER BY ' + sqlOrder : ''
            return execute('get', () => ({
              data: sql.prepare('SELECT body FROM documents WHERE collection=?' + whereSql + orderSql + ' LIMIT ? OFFSET ?')
                .all(name, ...baseParameters, size, offset)
                .map(({ body }) => JSON.parse(body))
            }))
          }
          return execute('get', () => {
            const rows = result().sort((left, right) => {
              for (const [key, direction] of orders) {
                const a = field(left, key)
                const b = field(right, key)
                if (a === b) continue
                const sign = a == null ? -1 : b == null || a > b ? 1 : -1
                return direction === 'desc' ? -sign : sign
              }
              return 0
            })
            return { data: rows.slice(offset, offset + size) }
          })
        }),
        remove: () => serial(() => execute('remove', () => {
          const ids = canUseSql
            ? sql.prepare('SELECT id FROM documents WHERE collection=?' + whereSql).all(name, ...baseParameters).map(row => row.id)
            : result().map(row => row._id)
          const removed = ids.reduce((count, id) => count + erase.run(name, id).changes, 0)
          return { stats: { removed } }
        }))
      }
    }
    return {
      ...query(),
      doc(value) {
        const id = String(value)
        return {
          get: () => serial(() => ({ data: find(id) })),
          set: ({ data }) => serial(() => {
            const exists = Boolean(find(id))
            replace(id, data)
            return { _id: id, stats: { updated: Number(exists), created: Number(!exists) } }
          }),
          update: ({ data }) => serial(() => {
            const existing = find(id)
            if (!existing) return { stats: { updated: 0 } }
            replace(id, { ...existing, ...data })
            return { stats: { updated: 1 } }
          }),
          remove: () => serial(() => ({ stats: { removed: erase.run(name, id).changes } }))
        }
      },
      add: ({ data }) => serial(() => {
        const id = String(data._id || randomUUID())
        replace(id, data, insert)
        return { _id: id }
      })
    }
  }

  const db = {
    collection,
    createCollection: async () => ({}),
    Regexp({ regexp, options = '' }) {
      // Search text comes from the visitor. Match it literally like the UI search field.
      const term = String(regexp || '').slice(0, 160)
      return operator(value => {
        const text = String(value ?? '')
        return options.includes('i') ? text.toLocaleLowerCase().includes(term.toLocaleLowerCase()) : text.includes(term)
      })
    },
    command: {
      and: (conditions) => operator(row => conditions.every(condition => matches(row, condition))),
      or: (conditions) => operator(row => conditions.some(condition => matches(row, condition))),
      gte: (minimum) => operator(value => value >= minimum),
      lt: (maximum) => operator(value => value < maximum),
      neq: (other) => operator(value => !isDeepStrictEqual(value, other))
    },
    runTransaction: (action) => serial(async () => {
      if (transaction.getStore()?.active) throw new Error('NESTED_TRANSACTION')
      sql.exec('BEGIN IMMEDIATE')
      const state = { active: true }
      try {
        const result = await transaction.run(state, () => action({ collection }))
        sql.exec('COMMIT')
        return result
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      } finally {
        state.active = false
      }
    }),
    close: () => sql.close()
  }
  return db
}

module.exports = { createDocumentStore }

// Re-export point for drizzle-kit and for `db.query`. This is the ONE sanctioned barrel in
// the codebase: drizzle-kit needs a single schema entry, and ADR-0001's no-barrel rule
// targets `domain/`, not the schema definition.

export * from './accounting'
export * from './auth'
export * from './crews'
export * from './crew-people'
export * from './divisions'
export * from './customers'
export * from './leads'
export * from './quotes'
export * from './invoices'
export * from './messages'
export * from './properties'
export * from './visits'
export * from './equipment'
export * from './equipment-logs'
export * from './photos'
export * from './info'

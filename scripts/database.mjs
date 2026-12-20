import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// Only the D1 methods used by the Pages Function. Keep the same SQL and
// transaction boundary locally and in tests, without writing notes to disk.
export function localDatabase() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const DB = {
    prepare(query) {
      return { query, args: [], bind: (...args) => ({ query, args }) };
    },
    async batch(commands) {
      sql.exec('BEGIN');
      try {
        const values = commands.map(({ query, args }) => ({ results: sql.prepare(query).all(...args) }));
        sql.exec('COMMIT');
        return values;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { DB, sql };
}

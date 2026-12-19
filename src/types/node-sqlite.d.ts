// Tipos mínimos de node:sqlite (Node 22.13+), que @types/node 20 aún no trae.
// Solo lo que usa el Asistente del admin (src/lib/assistant/snapshot.ts).
declare module "node:sqlite" {
  type SQLValue = null | number | bigint | string | Uint8Array;
  export class StatementSync {
    run(...params: SQLValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    all(...params: SQLValue[]): Record<string, unknown>[];
    iterate(...params: SQLValue[]): IterableIterator<Record<string, unknown>>;
  }
  export class DatabaseSync {
    constructor(path: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}

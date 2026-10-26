import { describe, expect, it } from "vitest";
import { MIGRATIONS, migrate, runStartupMigrations, type MigrationClient, type MigrationPool } from "./db.js";

interface Recorder {
  pool: MigrationPool;
  statements: string[];
  released: () => number;
}

/** Pool falso: `schemaExists` simula pg_namespace y `applied` los ids ya registrados en mail.schema_migrations. */
function fakePool(options: { schemaExists: boolean; applied?: string[]; failOn?: string }): Recorder {
  const statements: string[] = [];
  const applied = new Set(options.applied ?? []);
  let released = 0;
  const client: MigrationClient = {
    async query(text, values = []) {
      statements.push(text);
      if (options.failOn && text.includes(options.failOn)) throw new Error("fallo simulado");
      if (text.includes("FROM pg_namespace")) return { rows: [], rowCount: options.schemaExists ? 1 : 0 };
      if (text.startsWith("SELECT 1 FROM mail.schema_migrations")) {
        return { rows: [], rowCount: applied.has(values[0] as string) ? 1 : 0 };
      }
      if (text.startsWith("INSERT INTO mail.schema_migrations")) applied.add(values[0] as string);
      return { rows: [], rowCount: 0 };
    },
    release() {
      released += 1;
    },
  };
  return { pool: { connect: async () => client }, statements, released: () => released };
}

describe("migrate", () => {
  it("no crea el esquema si ya existe y no toca public", async () => {
    const { pool, statements } = fakePool({ schemaExists: true });
    await migrate(pool);
    expect(statements.some((sql) => /CREATE SCHEMA/i.test(sql))).toBe(false);
    expect(statements.some((sql) => /\bpublic\b/i.test(sql))).toBe(false);
  });

  it("crea el esquema solo cuando falta, antes de cualquier tabla", async () => {
    const { pool, statements } = fakePool({ schemaExists: false });
    await migrate(pool);
    const schemaIndex = statements.findIndex((sql) => /CREATE SCHEMA/i.test(sql));
    const tableIndex = statements.findIndex((sql) => /CREATE TABLE/i.test(sql));
    expect(schemaIndex).toBeGreaterThan(-1);
    expect(schemaIndex).toBeLessThan(tableIndex);
    expect(statements[schemaIndex]).not.toMatch(/IF NOT EXISTS/i);
  });

  it("registra las migraciones en mail.schema_migrations y las aplica en orden", async () => {
    const { pool, statements } = fakePool({ schemaExists: true });
    await migrate(pool);
    expect(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS mail.schema_migrations"))).toBe(true);
    const inserts = statements.filter((sql) => sql.startsWith("INSERT INTO mail.schema_migrations"));
    expect(inserts).toHaveLength(MIGRATIONS.length);
    expect(MIGRATIONS.map((migration) => migration.id)).toEqual(["001_init", "002_sessions"]);
    expect(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS mail.sessions"))).toBe(true);
  });

  it("omite las migraciones ya aplicadas", async () => {
    const { pool, statements } = fakePool({ schemaExists: true, applied: ["001_init", "002_sessions"] });
    await migrate(pool);
    expect(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS mail.sessions"))).toBe(false);
    expect(statements.some((sql) => sql.startsWith("INSERT INTO mail.schema_migrations"))).toBe(false);
  });

  it("la migración de sesiones guarda el hash del token y caduca", () => {
    const sql = MIGRATIONS.find((migration) => migration.id === "002_sessions")?.sql ?? "";
    expect(sql).toMatch(/token_hash text PRIMARY KEY/);
    expect(sql).toMatch(/mailbox_id uuid NOT NULL REFERENCES mail\.mailboxes/);
    expect(sql).toMatch(/expires_at timestamptz NOT NULL/);
    expect(sql).toMatch(/created_at timestamptz NOT NULL/);
  });

  it("hace ROLLBACK, propaga el error y libera la conexión si falla", async () => {
    const { pool, statements, released } = fakePool({ schemaExists: true, failOn: "CREATE TABLE IF NOT EXISTS mail.sessions" });
    await expect(migrate(pool)).rejects.toThrow("fallo simulado");
    expect(statements).toContain("ROLLBACK");
    expect(statements).not.toContain("COMMIT");
    expect(released()).toBe(1);
  });
});

describe("runStartupMigrations", () => {
  function dedicatedPool() {
    const recorder = fakePool({ schemaExists: true });
    let ended = 0;
    return { recorder, pool: { ...recorder.pool, end: async () => void (ended += 1) }, ended: () => ended };
  }

  it("modo auto sin migrador: migra con el pool de ejecución y sigue sirviendo", async () => {
    const runtime = fakePool({ schemaExists: true });
    expect(await runStartupMigrations({ mode: "auto", runtime: runtime.pool })).toBe(true);
    expect(runtime.statements.some((sql) => sql.startsWith("INSERT INTO mail.schema_migrations"))).toBe(true);
  });

  it("con migrador aparte migra con él, lo cierra y no toca el pool de ejecución", async () => {
    const runtime = fakePool({ schemaExists: true });
    const dedicated = dedicatedPool();
    const urls: string[] = [];
    const serve = await runStartupMigrations({
      mode: "auto",
      runtime: runtime.pool,
      migratorUrl: "postgres://mail_migrator@db/x",
      makePool: (url) => {
        urls.push(url);
        return dedicated.pool;
      },
    });
    expect(serve).toBe(true);
    expect(urls).toEqual(["postgres://mail_migrator@db/x"]);
    expect(dedicated.recorder.statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS mail.mailboxes"))).toBe(true);
    expect(dedicated.ended()).toBe(1);
    expect(runtime.statements).toHaveLength(0);
  });

  it("cierra el migrador aunque la migración falle", async () => {
    const failing = fakePool({ schemaExists: true, failOn: "CREATE TABLE IF NOT EXISTS mail.mailboxes" });
    let ended = 0;
    await expect(
      runStartupMigrations({
        mode: "only",
        runtime: fakePool({ schemaExists: true }).pool,
        migratorUrl: "postgres://m@db/x",
        makePool: () => ({ ...failing.pool, end: async () => void (ended += 1) }),
      }),
    ).rejects.toThrow("fallo simulado");
    expect(ended).toBe(1);
  });

  it("modo only migra y pide terminar; modo off no migra", async () => {
    const only = fakePool({ schemaExists: true });
    expect(await runStartupMigrations({ mode: "only", runtime: only.pool })).toBe(false);
    expect(only.statements.length).toBeGreaterThan(0);

    const off = fakePool({ schemaExists: true });
    expect(await runStartupMigrations({ mode: "off", runtime: off.pool, migratorUrl: "postgres://m@db/x" })).toBe(true);
    expect(off.statements).toHaveLength(0);
  });
});

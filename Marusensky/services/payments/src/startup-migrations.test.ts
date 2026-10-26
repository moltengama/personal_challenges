import { describe, expect, it, vi } from "vitest";
import { runStartupMigrations, type Db } from "./db.js";

function fakePool() {
  const end = vi.fn(async () => undefined);
  return { pool: { end } as unknown as Db, end };
}

describe("runStartupMigrations", () => {
  it("auto sin migrador: migra con el pool de ejecución y sigue sirviendo", async () => {
    const runtime = fakePool();
    const migrateFn = vi.fn(async () => undefined);
    expect(await runStartupMigrations({ mode: "auto", runtime: runtime.pool, migrateFn })).toBe(true);
    expect(migrateFn).toHaveBeenCalledWith(runtime.pool);
    expect(runtime.end).not.toHaveBeenCalled();
  });

  it("con migrador aparte migra con él, lo cierra y no usa el pool de ejecución", async () => {
    const runtime = fakePool();
    const dedicated = fakePool();
    const urls: string[] = [];
    const migrateFn = vi.fn(async () => undefined);
    const serve = await runStartupMigrations({
      mode: "auto",
      runtime: runtime.pool,
      migratorUrl: "postgres://payments_migrator@db/x",
      makePool: (url) => {
        urls.push(url);
        return dedicated.pool;
      },
      migrateFn,
    });
    expect(serve).toBe(true);
    expect(urls).toEqual(["postgres://payments_migrator@db/x"]);
    expect(migrateFn).toHaveBeenCalledWith(dedicated.pool);
    expect(dedicated.end).toHaveBeenCalledTimes(1);
    expect(runtime.end).not.toHaveBeenCalled();
  });

  it("cierra el migrador aunque falle la migración", async () => {
    const dedicated = fakePool();
    await expect(
      runStartupMigrations({
        mode: "only",
        runtime: fakePool().pool,
        migratorUrl: "postgres://m@db/x",
        makePool: () => dedicated.pool,
        migrateFn: async () => {
          throw new Error("fallo simulado");
        },
      }),
    ).rejects.toThrow("fallo simulado");
    expect(dedicated.end).toHaveBeenCalledTimes(1);
  });

  it("only migra y pide terminar; off no migra", async () => {
    const migrateFn = vi.fn(async () => undefined);
    expect(await runStartupMigrations({ mode: "only", runtime: fakePool().pool, migrateFn })).toBe(false);
    expect(migrateFn).toHaveBeenCalledTimes(1);

    migrateFn.mockClear();
    expect(
      await runStartupMigrations({ mode: "off", runtime: fakePool().pool, migratorUrl: "postgres://m@db/x", migrateFn }),
    ).toBe(true);
    expect(migrateFn).not.toHaveBeenCalled();
  });
});

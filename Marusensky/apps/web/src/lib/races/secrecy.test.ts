import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../../app");

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

// Comprobaciones estáticas: la semilla de la carrera no debe poder llegar a páginas ni a la API.
describe("secreto de la semilla", () => {
  it("ninguna página ni ruta de app importa seed-store ni nombra la semilla", () => {
    const files = listFiles(appDir).filter((file) => /\.(ts|tsx)$/.test(file));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/seed-store/);
      expect(source, file).not.toMatch(/\bseed\b/);
    }
  });

  it("las consultas de lectura de repo.ts nunca seleccionan la semilla", () => {
    expect(readFileSync(path.join(here, "repo.ts"), "utf8")).not.toMatch(/\bseed\b/);
  });

  it("los DTO públicos no mencionan la semilla", () => {
    expect(readFileSync(path.join(here, "dto.ts"), "utf8")).not.toMatch(/\bseed\b/);
  });

  it("seed-store solo lee la semilla de carreras cerradas o terminadas", () => {
    const store = readFileSync(path.join(here, "seed-store.ts"), "utf8");
    const queries = (store.match(/SELECT[\s\S]*?(?=`)/g) ?? []).filter((query) => /\bseed\b/.test(query));
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) expect(query).toMatch(/status = '(closed|finished)'/);
  });
});

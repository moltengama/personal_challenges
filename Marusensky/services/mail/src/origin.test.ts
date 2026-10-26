import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "./origin.js";

describe("isSameOriginRequest", () => {
  const host = "mail.ejemplo.test:4001";

  it("acepta un Origin que coincide con el Host", () => {
    expect(isSameOriginRequest({ host, origin: "http://mail.ejemplo.test:4001" })).toBe(true);
    expect(isSameOriginRequest({ host, origin: "https://MAIL.ejemplo.test:4001" })).toBe(true);
  });

  it("rechaza un Origin de otro sitio, otro puerto o con valor inválido", () => {
    expect(isSameOriginRequest({ host, origin: "https://evil.test" })).toBe(false);
    expect(isSameOriginRequest({ host, origin: "http://mail.ejemplo.test:3000" })).toBe(false);
    expect(isSameOriginRequest({ host, origin: "http://mail.ejemplo.test:4001.evil.test" })).toBe(false);
    expect(isSameOriginRequest({ host, origin: "javascript:alert(1)" })).toBe(false);
    expect(isSameOriginRequest({ host, origin: "no es una url" })).toBe(false);
    expect(isSameOriginRequest({ origin: "http://mail.ejemplo.test:4001" })).toBe(false);
  });

  it("trata Origin: null como válido solo si el navegador declara same-origin", () => {
    expect(isSameOriginRequest({ host, origin: "null" })).toBe(false);
    expect(isSameOriginRequest({ host, origin: "null", "sec-fetch-site": "same-origin" })).toBe(true);
  });

  it("usa Sec-Fetch-Site cuando está presente", () => {
    expect(isSameOriginRequest({ host, "sec-fetch-site": "cross-site", origin: "http://mail.ejemplo.test:4001" })).toBe(false);
    expect(isSameOriginRequest({ host, "sec-fetch-site": "same-site" })).toBe(false);
    expect(isSameOriginRequest({ host, "sec-fetch-site": "same-origin" })).toBe(true);
  });

  it("recurre al Referer si no hay Origin", () => {
    expect(isSameOriginRequest({ host, referer: "http://mail.ejemplo.test:4001/messages/1" })).toBe(true);
    expect(isSameOriginRequest({ host, referer: "https://evil.test/ataque" })).toBe(false);
  });

  it("acepta clientes sin Origin ni Referer (no son navegadores)", () => {
    expect(isSameOriginRequest({ host })).toBe(true);
  });

  it("acepta orígenes de la lista permitida (proxy inverso)", () => {
    const headers = { host: "interno:4001", origin: "https://correo.ejemplo.test" };
    expect(isSameOriginRequest(headers)).toBe(false);
    expect(isSameOriginRequest(headers, ["https://correo.ejemplo.test"])).toBe(true);
  });
});

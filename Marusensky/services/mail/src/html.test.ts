import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  formatDate,
  linkifyToHtml,
  renderInbox,
  renderLogin,
  renderMessage,
  renderNotice,
  toSafeHttpUrl,
} from "./html.js";

describe("escapeHtml", () => {
  it("escapa los caracteres con significado en HTML y en atributos", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'y' \`z\``)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39; &#96;z&#96;",
    );
  });

  it("no altera el texto inocuo ni escapa dos veces", () => {
    expect(escapeHtml("Hola, mundo")).toBe("Hola, mundo");
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });
});

describe("toSafeHttpUrl", () => {
  it("acepta http y https", () => {
    expect(toSafeHttpUrl("https://ejemplo.test/a?b=1")).toBe("https://ejemplo.test/a?b=1");
    expect(toSafeHttpUrl("http://localhost:3000/reset")).toBe("http://localhost:3000/reset");
  });

  it("rechaza otros esquemas, credenciales incrustadas y basura", () => {
    expect(toSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(toSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(toSafeHttpUrl("ftp://ejemplo.test/")).toBeNull();
    expect(toSafeHttpUrl("https://usuario:clave@ejemplo.test/")).toBeNull();
    expect(toSafeHttpUrl("http://")).toBeNull();
    expect(toSafeHttpUrl("")).toBeNull();
    expect(toSafeHttpUrl(`https://ejemplo.test/${"a".repeat(3000)}`)).toBeNull();
  });
});

describe("linkifyToHtml", () => {
  it("convierte URLs http(s) en enlaces seguros", () => {
    const html = linkifyToHtml("Entra en https://ejemplo.test/ruta?x=1&y=2 ahora");
    expect(html).toBe(
      'Entra en <a href="https://ejemplo.test/ruta?x=1&amp;y=2" rel="noopener noreferrer" target="_blank">https://ejemplo.test/ruta?x=1&amp;y=2</a> ahora',
    );
  });

  it("deja fuera la puntuación final de la URL", () => {
    expect(linkifyToHtml("Mira https://ejemplo.test/a.")).toContain('href="https://ejemplo.test/a"');
    expect(linkifyToHtml("Mira https://ejemplo.test/a.")).toMatch(/<\/a>\.$/);
    expect(linkifyToHtml("(ver https://ejemplo.test/a)")).toMatch(/<\/a>\)$/);
    expect(linkifyToHtml("https://es.wikipedia.org/wiki/Uma_(juego)")).toContain(
      'href="https://es.wikipedia.org/wiki/Uma_(juego)"',
    );
  });

  it("nunca enlaza javascript: ni data: ni otros esquemas", () => {
    for (const payload of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(document.cookie)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.test/x",
    ]) {
      const html = linkifyToHtml(`pulsa ${payload} ya`);
      expect(html).not.toContain("<a");
      expect(html).not.toContain("href");
    }
  });

  it("no puede romper el atributo href con comillas ni etiquetas", () => {
    const html = linkifyToHtml('https://ejemplo.test/"onmouseover="alert(1)');
    expect(html).toBe(
      '<a href="https://ejemplo.test/" rel="noopener noreferrer" target="_blank">https://ejemplo.test/</a>&quot;onmouseover=&quot;alert(1)',
    );
    const tags = linkifyToHtml("https://ejemplo.test/<img src=x onerror=alert(1)>");
    expect(tags).not.toContain("<img");
    expect(tags).toContain("&lt;img");
  });

  it("escapa el HTML del texto circundante", () => {
    const html = linkifyToHtml("<b>negrita</b> https://ejemplo.test/");
    expect(html.startsWith("&lt;b&gt;negrita&lt;/b&gt; <a ")).toBe(true);
  });

  it("no enlaza URLs con credenciales incrustadas (suplantación) pero sí las muestra escapadas", () => {
    const html = linkifyToHtml("https://banco.test@evil.test/login");
    expect(html).not.toContain("<a");
    expect(html).toContain("https://banco.test@evil.test/login");
  });

  it("enlaza varias URLs sin perder el texto intermedio", () => {
    const html = linkifyToHtml("uno http://a.test/ dos https://b.test/ tres");
    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html).toContain("</a> dos <a ");
    expect(html.endsWith("</a> tres")).toBe(true);
  });
});

describe("formatDate", () => {
  it("formatea en UTC de forma determinista", () => {
    expect(formatDate("2026-10-24T13:05:59.000Z")).toBe("2026-10-24 13:05 UTC");
    expect(formatDate("no es una fecha")).toBe("");
  });
});

describe("plantillas", () => {
  const hostile = '<img src=x onerror=alert(1)>"\'';

  function expectNoActiveContent(source: string): void {
    // Los valores de atributo escapados no pueden cerrar la etiqueta: se vacían para no dar falsos positivos.
    const html = source.replace(/"[^"]*"/g, '""');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    // Solo importan los atributos dentro de etiquetas reales: el texto escapado puede contener "onerror=".
    expect(html).not.toMatch(/<[a-z][^>]*\sstyle\s*=/i);
    expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
    expect(html).not.toContain("<img");
  }

  it("la página de acceso es un formulario sin scripts ni estilos en línea", () => {
    const html = renderLogin("credentials");
    expect(html).toContain('<form method="post" action="/login"');
    expect(html).toContain('<link rel="stylesheet" href="/static/mail.css">');
    expect(html).toContain('role="alert"');
    expectNoActiveContent(html);
  });

  it("la bandeja escapa asunto, dirección e identificadores", () => {
    const html = renderInbox(`a${hostile}@uma.test`, [
      { id: `id${hostile}`, subject: `Asunto ${hostile}`, createdAt: "2026-10-24T10:00:00.000Z", read: false },
      { id: "2", subject: "Leído", createdAt: "2026-10-24T09:00:00.000Z", read: true },
    ]);
    expectNoActiveContent(html);
    expect(html).toContain("Asunto &lt;img src=x onerror=alert(1)&gt;&quot;&#39;");
    expect(html).toContain("msg--unread");
    expect(html).toContain("2 mensajes, 1 sin leer");
  });

  it("la bandeja vacía muestra un aviso", () => {
    expect(renderInbox("a@uma.test", [])).toContain("Aún no tienes mensajes");
  });

  it("la vista de lectura escapa el cuerpo y solo enlaza URLs seguras", () => {
    const html = renderMessage("a@uma.test", {
      id: "1",
      subject: `Hola ${hostile}`,
      body: `Código 1234 ${hostile}\njavascript:alert(1)\nhttps://ejemplo.test/ok`,
      createdAt: "2026-10-24T10:00:00.000Z",
    });
    expectNoActiveContent(html);
    expect(html).not.toMatch(/href="javascript/i);
    expect(html).toContain('<a href="https://ejemplo.test/ok" rel="noopener noreferrer" target="_blank">');
    expect(html.match(/<a href="https?:/g)).toHaveLength(1);
  });

  it("los avisos escapan el título y el mensaje", () => {
    const html = renderNotice(hostile, hostile);
    expectNoActiveContent(html);
  });
});

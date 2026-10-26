/** Hoja de estilos de Umamail (rosa y menta pastel, adaptable y con modo oscuro). Se sirve en /static/mail.css. */
export const MAIL_CSS = `
:root {
  color-scheme: light dark;
  --bg: #fff3f8;
  --bg-accent: #e6f8f1;
  --card: #ffffff;
  --text: #3a2a35;
  --muted: #6e5a67;
  --border: #f3cfe0;
  --pink: #c13a73;
  --pink-soft: #ffd9e8;
  --mint: #2c8a6c;
  --mint-soft: #c9f2e2;
  --danger-bg: #ffe3e6;
  --danger-text: #8a1f33;
  --focus: #2c8a6c;
  --radius: 16px;
  --shadow: 0 6px 24px rgba(193, 58, 115, 0.12);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1c1520;
    --bg-accent: #14211e;
    --card: #2a2030;
    --text: #f4e8ef;
    --muted: #c3aebb;
    --border: #46344d;
    --pink: #ff9cc4;
    --pink-soft: #4a2a3c;
    --mint: #7fdcb8;
    --mint-soft: #1f4034;
    --danger-bg: #4a1f2a;
    --danger-text: #ffc2cc;
    --focus: #7fdcb8;
    --shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
  }
}

* { box-sizing: border-box; }

html { -webkit-text-size-adjust: 100%; }

body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  line-height: 1.55;
  color: var(--text);
  background: var(--bg);
  background-image: linear-gradient(160deg, var(--bg) 0%, var(--bg) 55%, var(--bg-accent) 100%);
  background-attachment: fixed;
}

a { color: var(--pink); }
a:hover { text-decoration-thickness: 2px; }

:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
  border-radius: 6px;
}

.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  background: var(--card);
  border-bottom: 3px solid var(--mint-soft);
}

.brand {
  font-size: 1.4rem;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: var(--pink);
  text-decoration: none;
}

.brand::before {
  content: "";
  display: inline-block;
  width: 0.7em;
  height: 0.7em;
  margin-right: 0.45em;
  border-radius: 50%;
  background: var(--mint);
  box-shadow: 0.55em 0 0 var(--pink-soft);
}

.account {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.account__address {
  color: var(--muted);
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}

.inline { display: inline; margin: 0; }

.page {
  flex: 1;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 24px 16px;
}

.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  padding: 24px 20px;
}

.card--narrow { max-width: 440px; margin: 24px auto 0; }

h1 { margin: 0 0 8px; font-size: 1.5rem; line-height: 1.25; overflow-wrap: anywhere; }

.muted { color: var(--muted); margin: 0 0 16px; }

.form { display: grid; gap: 8px; margin-top: 16px; }
.form label { font-weight: 600; }

.form input {
  width: 100%;
  padding: 12px 14px;
  font: inherit;
  color: var(--text);
  background: var(--bg);
  border: 2px solid var(--border);
  border-radius: 12px;
}

.form input:focus-visible { border-color: var(--focus); outline-offset: 0; }

.btn {
  display: inline-block;
  margin-top: 8px;
  padding: 12px 20px;
  font: inherit;
  font-weight: 700;
  color: #ffffff;
  background: var(--pink);
  border: 2px solid var(--pink);
  border-radius: 999px;
  cursor: pointer;
}

.btn:hover { filter: brightness(1.08); }

.btn--ghost {
  margin: 0;
  padding: 6px 14px;
  color: var(--pink);
  background: transparent;
}

@media (prefers-color-scheme: dark) {
  .btn { color: #2a1020; }
  .btn--ghost { color: var(--pink); }
}

.alert {
  margin: 12px 0 0;
  padding: 10px 14px;
  color: var(--danger-text);
  background: var(--danger-bg);
  border-radius: 12px;
  font-weight: 600;
}

.msglist { list-style: none; margin: 16px 0 0; padding: 0; display: grid; gap: 10px; }

.msg { border: 1px solid var(--border); border-radius: 14px; background: var(--bg); }
.msg--unread { border-color: var(--mint); background: var(--mint-soft); }

.msg__link {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  padding: 12px 14px;
  color: var(--text);
  text-decoration: none;
}

.msg__subject { font-weight: 600; overflow-wrap: anywhere; min-width: 0; }
.msg--unread .msg__subject { font-weight: 800; }
.msg__meta { color: var(--muted); font-size: 0.85rem; }

.badge {
  display: inline-block;
  padding: 0 8px;
  margin-right: 4px;
  font-size: 0.75rem;
  font-weight: 800;
  color: var(--text);
  background: var(--pink-soft);
  border-radius: 999px;
}

.empty { margin: 16px 0 0; padding: 20px; text-align: center; color: var(--muted); background: var(--bg); border-radius: 14px; }

.back { font-weight: 600; }

.msgbody {
  margin-top: 16px;
  padding: 16px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 14px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.footer { padding: 16px; text-align: center; color: var(--muted); font-size: 0.85rem; }

@media (max-width: 480px) {
  .card { padding: 18px 14px; }
  h1 { font-size: 1.3rem; }
  .topbar { padding: 12px; }
}

@media (prefers-reduced-motion: no-preference) {
  .btn, .msg { transition: filter 0.15s ease, transform 0.15s ease; }
  .msg:hover { transform: translateY(-1px); }
}
`;

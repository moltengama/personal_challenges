/**
 * Todas las consultas del servicio, parametrizadas ($n) y con esquema explícito.
 * Los dobles de prueba reconocen cada consulta por identidad de cadena.
 */
export const SQL = {
  insertMailbox:
    "INSERT INTO mail.mailboxes (address, password_hash) VALUES ($1, $2) ON CONFLICT (address) DO NOTHING RETURNING id",
  rotateMailboxPassword: "UPDATE mail.mailboxes SET password_hash = $2 WHERE address = $1 RETURNING id",
  findMailboxByAddress: "SELECT id, address, password_hash FROM mail.mailboxes WHERE address = $1",
  deliverMessage:
    "INSERT INTO mail.messages (mailbox_id, subject, body) SELECT id, $2, $3 FROM mail.mailboxes WHERE address = $1 RETURNING id",
  listMessages:
    "SELECT id, subject, created_at, (read_at IS NOT NULL) AS read FROM mail.messages WHERE mailbox_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2",
  // Comprobación de propiedad y marca de lectura en una sola sentencia atómica.
  readMessage:
    "UPDATE mail.messages SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND mailbox_id = $2 RETURNING id, subject, body, created_at",
  insertSession: "INSERT INTO mail.sessions (token_hash, mailbox_id, expires_at) VALUES ($1, $2, $3)",
  findSession:
    "SELECT m.id AS mailbox_id, m.address FROM mail.sessions s JOIN mail.mailboxes m ON m.id = s.mailbox_id WHERE s.token_hash = $1 AND s.expires_at > $2",
  deleteSession: "DELETE FROM mail.sessions WHERE token_hash = $1",
  purgeSessions: "DELETE FROM mail.sessions WHERE expires_at <= $1",
} as const;

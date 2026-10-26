-- 004: marca de recuperación de buzón pendiente. El restablecimiento de contraseña invalida la
-- contraseña del buzón de correo de la cuenta (se rota, pero no se revela en esa respuesta); solo
-- se entrega una contraseña de buzón nueva cuando la cuenta vuelve a superar el acceso con OTP de
-- login, igual que un restablecimiento de contraseña legítimo normalmente exige volver a entrar.

ALTER TABLE web.users ADD COLUMN mailbox_recovery_pending boolean NOT NULL DEFAULT false;

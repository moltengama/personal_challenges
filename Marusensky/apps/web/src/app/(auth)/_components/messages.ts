// Mensajes de error mostrados en los formularios de autenticación (genéricos a propósito).

export type AuthContext = "login" | "otp" | "register" | "reset-request" | "reset-confirm";

export function authErrorMessage(status: number, context: AuthContext): string {
  if (status === 429) return "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.";
  if (status === 503) return "El servicio de correo no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.";
  if (status === 400) {
    return context === "reset-confirm"
      ? "El enlace no es válido o ha caducado. Solicita uno nuevo."
      : "Revisa los datos introducidos.";
  }
  if (status === 401) {
    return context === "otp"
      ? "Código incorrecto o caducado. Si lo necesitas, vuelve a empezar para recibir uno nuevo."
      : "Usuario o contraseña incorrectos.";
  }
  if (status === 409 && context === "register") return "Ese nombre de usuario no está disponible.";
  if (status === 403) return "No se pudo verificar el origen de la petición. Recarga la página e inténtalo otra vez.";
  return "Ha ocurrido un error. Inténtalo de nuevo.";
}

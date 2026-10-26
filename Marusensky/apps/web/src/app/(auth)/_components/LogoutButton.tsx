"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client-fetch";

export default function LogoutButton() {
  const [pending, setPending] = useState(false);

  async function logout() {
    if (pending) return;
    setPending(true);
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Aunque falle la red, se sale de las páginas autenticadas.
    }
    window.location.assign("/login");
  }

  return (
    <button className="btn btn-ghost" type="button" onClick={logout} disabled={pending}>
      {pending ? "Saliendo..." : "Cerrar sesión"}
    </button>
  );
}

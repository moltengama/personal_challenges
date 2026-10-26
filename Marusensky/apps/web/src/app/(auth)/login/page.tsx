import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getEnv } from "@/lib/env";
import { getOptionalSession } from "@/lib/session";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage() {
  if (await getOptionalSession()) redirect("/races");
  return <LoginForm mailUrl={getEnv().MAIL_PUBLIC_URL} />;
}

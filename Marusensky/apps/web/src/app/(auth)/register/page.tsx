import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getEnv } from "@/lib/env";
import { getOptionalSession } from "@/lib/session";
import RegisterForm from "./RegisterForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crear cuenta" };

export default async function RegisterPage() {
  if (await getOptionalSession()) redirect("/races");
  const { MAIL_PUBLIC_URL, MAIL_DOMAIN } = getEnv();
  return <RegisterForm mailUrl={MAIL_PUBLIC_URL} mailDomain={MAIL_DOMAIN} />;
}

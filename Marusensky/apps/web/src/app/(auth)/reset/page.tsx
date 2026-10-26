import type { Metadata } from "next";
import { getEnv } from "@/lib/env";
import ResetRequestForm from "./ResetRequestForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recuperar contraseña" };

export default function ResetPage() {
  return <ResetRequestForm mailUrl={getEnv().MAIL_PUBLIC_URL} />;
}

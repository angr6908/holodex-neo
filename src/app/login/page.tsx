import { redirect } from "next/navigation";
import { LoginPage } from "./login-page";

// Discord's login returns here with its token in the URL fragment, which only the browser sees, so
// that login completes in the page (see LoginPage). Any other visit has nothing to complete: the
// server sends it home at once, rather than the page loading to send it there.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ service?: string | string[] }>;
}) {
  const { service } = await searchParams;
  if (service !== "discord") redirect("/");
  return <LoginPage />;
}

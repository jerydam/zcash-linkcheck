import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { env } from "./server.ts";

/** Accounts are optional. Without these settings the website offers scans only. */
export const signInReady = (): boolean => !!process.env["SUPABASE_URL"] && !!process.env["SUPABASE_PUBLISHABLE_KEY"];

export async function authClient() {
  const jar = await cookies();
  return createServerClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: env("SITE_URL").startsWith("https:"), path: "/" },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (all) => {
        try {
          for (const c of all) jar.set(c.name, c.value, c.options);
        } catch {
          // Pages can't set cookies. proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

export interface Person {
  id: string;
  email: string;
}

/** Who is signed in, checked with the auth server and not just read from the cookie. */
export const currentUser = cache(async (): Promise<Person | null> => {
  if (!signInReady()) return null;
  const jar = await cookies();
  if (!jar.getAll().some((c) => c.name.startsWith("sb-"))) return null;
  const { data } = await (await authClient()).auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? "" } : null;
});

export async function requireUser(): Promise<Person> {
  return (await currentUser()) ?? redirect("/login");
}

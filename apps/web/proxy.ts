import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

/** Adds a content security policy with a fresh nonce to every page, and keeps sessions alive. */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const https = (process.env["SITE_URL"] ?? "").startsWith("https:");
  const csp = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Scripts are what matters here; Next puts small styles in the page.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  let response = NextResponse.next({ request: { headers } });

  if (process.env["SUPABASE_URL"] && process.env["SUPABASE_PUBLISHABLE_KEY"] && request.cookies.getAll().some((c) => c.name.startsWith("sb-"))) {
    const auth = createServerClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_PUBLISHABLE_KEY"]!, {
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: https, path: "/" },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (all) => {
          for (const c of all) request.cookies.set(c.name, c.value);
          headers.set("cookie", request.cookies.toString());
          response = NextResponse.next({ request: { headers } });
          for (const c of all) response.cookies.set(c.name, c.value, c.options);
        },
      },
    });
    await auth.auth.getUser().catch(() => {});
  }
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|badge/|api/|favicon.ico|icon.svg|robots.txt).*)"] };

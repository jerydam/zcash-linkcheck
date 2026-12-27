import { APP } from "@zcash-linkcheck/core/config";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { currentUser, signInReady } from "../lib/auth.ts";
import { m } from "../lib/messages.ts";
import "./globals.css";

export const metadata: Metadata = { title: { default: `${m.name}: ${m.tagline}`, template: `%s | ${m.name}` }, description: m.description };
export const viewport: Viewport = { width: "device-width", initialScale: 1, colorScheme: "light dark" };

export default async function Layout({ children }: { children: ReactNode }) {
  await headers(); // each page is made on request, so that its security nonce is fresh
  const user = await currentUser();
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          {m.skip}
        </a>
        <header className="top">
          <div className="wrap">
            <Link href="/" className="brand">
              {m.name}
            </Link>
            <nav aria-label={m.nav.label}>
              <Link href="/upgrades">{m.nav.upgrades}</Link>
              <Link href="/rules">{m.nav.rules}</Link>
              <Link href="/docs">{m.nav.docs}</Link>
              {signInReady() && <Link href={user ? "/dashboard" : "/login"}>{user ? m.nav.dashboard : m.nav.signIn}</Link>}
            </nav>
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer>
          <div className="wrap">
            <p>{m.footer.independent}</p>
            <nav aria-label={m.footer.label}>
              <Link href="/privacy">{m.footer.privacy}</Link>
              <Link href="/responsible-use">{m.footer.responsible}</Link>
              <a href="/api/v1/openapi.json">{m.footer.api}</a>
              <a href={APP.homepage}>{m.footer.source}</a>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}

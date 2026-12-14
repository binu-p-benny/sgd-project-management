"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/Spinner";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Login failed");
        setLoading(false);
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setError(
        "Could not reach the server. Check your connection and try again.",
      );
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      {/* Brand side — for clients landing here, the way to raise a service request. */}
      <section className="relative flex flex-col justify-between gap-10 overflow-hidden bg-gradient-to-br from-accent to-accent-2 px-6 py-8 text-white sm:px-10 sm:py-10 lg:w-1/2 lg:py-14">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-[360px] w-[360px] rounded-full opacity-30 blur-3xl"
          style={{
            background:
              "radial-gradient(circle, rgba(255,255,255,0.7), transparent 70%)",
          }}
        />
        <Image
          src="/logo-wt.png"
          alt="SGD Group of Companies"
          width={138}
          height={54}
          priority
          className="relative"
        />
        <div className="relative max-w-md">
          <p className="text-[32px] font-semibold leading-[1.15] tracking-tight sm:text-[40px]">
            Clear views,
            <br />
            built to last.
          </p>
          <p className="mt-4 text-sm leading-relaxed text-white/80 sm:text-base">
            Something not right with your windows or glazing? Tell us what
            happened and our service team will take it from there.
          </p>
          <Link
            href="/request"
            className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-white px-5 text-base font-medium text-accent shadow-lg transition-transform hover:-translate-y-0.5"
          >
            Raise a new service request
            <svg
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth={2.2}
              className="h-4 w-4 stroke-current"
            >
              <path
                d="M5 12h14M13 6l6 6-6 6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
        </div>
        <p className="relative hidden text-[11px] uppercase tracking-[0.2em] text-white/60 lg:block">
          Expert glass &amp; window solutions
        </p>
      </section>

      {/* Staff sign-in side. */}
      <section className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6 lg:py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent-2 text-lg font-bold text-white shadow-[var(--shadow-accent)]">
              S
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">
              SGD Project Connect
            </h1>
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-4 rounded-2xl border border-edge bg-surface p-5 shadow-[var(--shadow-lg)] sm:p-6"
          >
            {error && (
              <div className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600 ring-1 ring-inset ring-red-500/25 dark:text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="email"
                className="text-sm font-medium text-fg-muted"
              >
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-12 w-full rounded-lg border border-edge bg-bg px-3 text-base text-fg outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/30"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="password"
                className="text-sm font-medium text-fg-muted"
              >
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-12 w-full rounded-lg border border-edge bg-bg px-3 text-base text-fg outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/30"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex h-12 w-full items-center justify-center rounded-lg bg-accent text-base font-medium text-white shadow-[var(--shadow-accent)] transition-colors hover:bg-accent-2 disabled:opacity-50"
            >
              {loading ? <Spinner className="h-4 w-4" /> : "Sign in"}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}

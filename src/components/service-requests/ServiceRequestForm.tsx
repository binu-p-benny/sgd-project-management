"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Spinner } from "@/components/ui/Spinner";

const MAX_FILES = 5;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf";

const inputCls =
  "w-full rounded-lg border border-edge bg-bg px-3 text-base text-fg outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/30";
const labelCls = "text-sm font-medium text-fg-muted";

/** Shrinks a phone photo to at most 1920px on its long side, as JPEG — a 12 MP photo goes from
 *  ~5 MB to a few hundred KB, under the 4 MB upload limit. Anything else is sent as it is. */
async function prepare(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || (file.type === "image/png" && file.size < MAX_BYTES / 4)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    // The browser can't read this image (an iPhone HEIC photo outside Safari, say) — send it as is
    // and let the server say if it can't take it.
    return file;
  }
}

export function ServiceRequestForm({ issueTypes }: { issueTypes: { id: string; name: string }[] }) {
  const [form, setForm] = useState({ name: "", phone: "", location: "", issueTypeId: "", description: "", website: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; failedFiles: string[] } | null>(null);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  function addFiles(list: FileList | null) {
    if (!list) return;
    setError(null);
    const next = [...files, ...Array.from(list)];
    if (next.length > MAX_FILES) setError(`You can attach up to ${MAX_FILES} files`);
    setFiles(next.slice(0, MAX_FILES));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus("Sending your request…");
    try {
      const res = await fetch("/api/public/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, issueTypeId: form.issueTypeId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Something went wrong — please try again.");
        setStatus(null);
        return;
      }

      // The request itself is saved now; files follow one at a time. One that fails doesn't
      // undo the request — the success screen says which didn't go through.
      const failedFiles: string[] = [];
      if (data.id && data.uploadToken) {
        for (const [i, original] of files.entries()) {
          setStatus(`Uploading file ${i + 1} of ${files.length}…`);
          const file = await prepare(original);
          if (file.size > MAX_BYTES) {
            failedFiles.push(original.name);
            continue;
          }
          const body = new FormData();
          body.append("file", file);
          const up = await fetch(`/api/public/service-requests/${data.id}/attachments`, {
            method: "POST",
            headers: { "x-upload-token": data.uploadToken },
            body,
          }).catch(() => null);
          if (!up?.ok) failedFiles.push(original.name);
        }
      }
      setDone({ reference: data.reference, failedFiles });
    } catch {
      setError("Could not reach us. Check your connection and try again.");
    } finally {
      setStatus(null);
    }
  }

  if (done) {
    return (
      <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-edge bg-surface p-6 shadow-[var(--shadow-lg)]">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={2.2} className="h-5 w-5 stroke-current">
            <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2 className="text-lg font-semibold text-fg">Request received</h2>
        <p className="text-sm text-fg-muted">
          Your reference is <span className="font-mono font-semibold text-fg">{done.reference}</span>. Our service team
          will call you on {form.phone} soon. Please quote this reference if you call us.
        </p>
        {done.failedFiles.length > 0 && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
            These files couldn&apos;t be attached: {done.failedFiles.join(", ")}. Your request was still sent — you can
            show them to our team when they call.
          </p>
        )}
        <Link href="/login" className="mt-2 text-sm font-medium text-accent hover:underline">
          Done
        </Link>
      </div>
    );
  }

  const busy = status !== null;
  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 flex flex-col gap-4 rounded-2xl border border-edge bg-surface p-5 shadow-[var(--shadow-lg)] sm:p-6"
    >
      {error && (
        <div role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600 ring-1 ring-inset ring-red-500/25 dark:text-red-400">
          {error}
        </div>
      )}

      <fieldset disabled={busy} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>Your name</span>
            <input required autoComplete="name" value={form.name} onChange={set("name")} className={`${inputCls} h-12`} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>Phone number</span>
            <input
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={form.phone}
              onChange={set("phone")}
              className={`${inputCls} h-12`}
            />
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Site address or location</span>
          <input required autoComplete="street-address" value={form.location} onChange={set("location")} className={`${inputCls} h-12`} />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>
            What&apos;s the problem? <span className="font-normal text-fg-subtle">(optional)</span>
          </span>
          <select value={form.issueTypeId} onChange={set("issueTypeId")} className={`${inputCls} h-12`}>
            <option value="">Choose one…</option>
            {issueTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Describe the issue</span>
          <textarea
            required
            rows={4}
            value={form.description}
            onChange={set("description")}
            placeholder="E.g. the bedroom window won't lock and water comes in when it rains"
            className={`${inputCls} py-2.5`}
          />
        </label>

        {/* Hidden from people, irresistible to bots — see serviceRequestSchema.website. */}
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={form.website}
          onChange={set("website")}
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
        />

        <div className="flex flex-col gap-2">
          <span className={labelCls}>
            Photos or documents <span className="font-normal text-fg-subtle">(optional, up to {MAX_FILES})</span>
          </span>
          {files.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-3 rounded-lg border border-edge px-3 py-2 text-sm">
                  <span className="truncate text-fg">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                    className="shrink-0 text-xs font-medium text-fg-muted hover:text-red-600"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          {files.length < MAX_FILES && (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-edge-2 px-3 py-4 text-sm font-medium text-accent hover:bg-overlay">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} className="h-4 w-4 stroke-current">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
              Add photos or a PDF
              <input
                type="file"
                multiple
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          )}
        </div>

        <p className="text-xs leading-relaxed text-fg-subtle">
          By sending this you agree that SGD may contact you about this request and keep these details for that purpose.
        </p>

        <button
          type="submit"
          className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-accent text-base font-medium text-white shadow-[var(--shadow-accent)] transition-colors hover:bg-accent-2 disabled:opacity-50"
        >
          {busy ? (
            <>
              <Spinner className="h-4 w-4" />
              {status}
            </>
          ) : (
            "Send request"
          )}
        </button>
      </fieldset>
    </form>
  );
}

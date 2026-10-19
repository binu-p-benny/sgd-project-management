"use client";

import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/Spinner";

interface Option {
  id: string;
  name: string;
}

const ADD_NEW = "__add_new__";

/**
 * "Who attended (labour)" — the shared contractor list (managed on /contractors) as a plain
 * dropdown. Empty value means not assigned yet; the list loads once on mount.
 */
export function ContractorSelect({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id?: string;
  value: string;
  onChange: (contractorId: string) => void;
  disabled?: boolean;
  className: string;
}) {
  const [contractors, setContractors] = useState<Option[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/contractors")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setContractors(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setContractors([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <select
      id={id}
      value={value}
      disabled={disabled || contractors === null}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      <option value="">{contractors === null ? "Loading…" : "Not assigned yet"}</option>
      {contractors?.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

/**
 * "Issue type" — the options behind the services' common-issues report (see ServiceIssueType).
 * The last option, "+ Add new issue type…", swaps the dropdown for a small inline input: whatever
 * is typed is created (or matched case-insensitively to an existing option, see POST
 * /api/service-issue-types) and selected straight away, without leaving the form.
 */
export function IssueTypeSelect({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id?: string;
  value: string;
  onChange: (issueTypeId: string) => void;
  disabled?: boolean;
  className: string;
}) {
  const [issueTypes, setIssueTypes] = useState<Option[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/service-issue-types")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setIssueTypes(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setIssueTypes([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function addIssueType() {
    const name = newName.trim();
    if (!name) {
      setError("Type a name first");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/service-issue-types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.id !== "string") {
        setError(typeof data.error === "string" ? data.error : "Could not add the issue type");
        setSaving(false);
        return;
      }
      const created = data as Option;
      setIssueTypes((prev) => {
        const list = prev ?? [];
        return list.some((t) => t.id === created.id)
          ? list
          : [...list, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      onChange(created.id);
      setAdding(false);
      setNewName("");
      setSaving(false);
    } catch {
      setError("Could not reach the server");
      setSaving(false);
    }
  }

  if (adding) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-2">
          <input
            id={id}
            autoFocus
            value={newName}
            disabled={saving}
            placeholder="New issue type, e.g. Handle loose"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              // Enter would otherwise submit the surrounding form instead of adding the option.
              if (e.key === "Enter") {
                e.preventDefault();
                void addIssueType();
              }
              if (e.key === "Escape") setAdding(false);
            }}
            className={className}
          />
          <button
            type="button"
            onClick={addIssueType}
            disabled={saving}
            className="flex shrink-0 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-white transition-colors hover:bg-accent-2 disabled:opacity-50"
          >
            {saving ? <Spinner className="h-4 w-4" /> : "Add"}
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setNewName("");
              setError(null);
            }}
            disabled={saving}
            className="shrink-0 rounded-lg border border-edge px-3 text-sm text-fg-muted transition-colors hover:bg-overlay disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </div>
    );
  }

  return (
    <select
      id={id}
      value={value}
      disabled={disabled || issueTypes === null}
      onChange={(e) => {
        if (e.target.value === ADD_NEW) {
          setAdding(true);
          return;
        }
        onChange(e.target.value);
      }}
      className={className}
    >
      <option value="">{issueTypes === null ? "Loading…" : "Not specified"}</option>
      {issueTypes?.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
      {issueTypes !== null && <option value={ADD_NEW}>+ Add new issue type…</option>}
    </select>
  );
}

/** Parses the amount input's text — "" is "no amount", anything else must be a non-negative
 *  number. Returns undefined for invalid input so the caller can show its own message. */
export function parseAmountInput(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : undefined;
}

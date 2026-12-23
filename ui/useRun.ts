// The one transport. In development, ask the dev server to execute the real verification
// pipeline. In a static build, read the result the same pipeline wrote at build time.
// Honest by construction — a failed request never reads as a result, an unreachable
// service is reported as unreachable, and a superseded request is aborted, not applied.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunOutput } from "../application/index.js";
import { describeRunFailure, describeSnapshotFailure, type RunFailure } from "./present.js";

export interface RunResponse {
  output: RunOutput;
  /** null when the server has no frozen expectations to diff against */
  expectations_problems: string[] | null;
}

/** True in a static build: what is shown was computed at build time, not now. */
export const PRECOMPUTED = !import.meta.env.DEV;

async function fetchSnapshot(signal: AbortSignal): Promise<{ data: RunResponse } | { failure: RunFailure }> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}audit-snapshot.json`, { cache: "no-store", signal });
    if (!res.ok) return { failure: describeSnapshotFailure() };
    const data = (await res.json()) as RunResponse;
    if (!Array.isArray(data?.output?.claims)) return { failure: describeSnapshotFailure() };
    return { data };
  } catch {
    return { failure: describeSnapshotFailure() };
  }
}

async function fetchRun(signal: AbortSignal): Promise<{ data: RunResponse } | { failure: RunFailure }> {
  let res: Response;
  try {
    res = await fetch("/api/fixture", { cache: "no-store", signal });
  } catch {
    return { failure: describeRunFailure(null, null) };
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { failure: describeRunFailure(res.status, body?.error ?? null) };
  }
  try {
    return { data: (await res.json()) as RunResponse };
  } catch {
    // Something answered with a page, not a run (e.g. a static file server): not our service.
    return { failure: describeRunFailure(null, null) };
  }
}

export function useRun() {
  const [data, setData] = useState<RunResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<RunFailure | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    const outcome = await (PRECOMPUTED ? fetchSnapshot : fetchRun)(controller.signal);
    if (controller.signal.aborted) return;
    if ("data" in outcome) {
      setData(outcome.data);
      setFailure(null);
    } else {
      setFailure(outcome.failure);
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    void run();
    return () => inFlight.current?.abort();
  }, [run]);

  return { data, busy, failure, run };
}

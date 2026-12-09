// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { PromptStatus } from "@/types/prompts";

const INITIAL_NONCE = -1;

interface FetchResult {
  // The nonce of the request this result answers. Resolution applies
  // latest-wins via a functional updater against this field, so an older
  // response can never overwrite fresher status when nonce N and N+1
  // overlap and resolve out of order. (State is used instead of a ref
  // because the vendored react-hooks/refs rule forbids ref writes during
  // render, and the fetch trigger below must stay render-time.)
  nonce: number;
  status: PromptStatus | null;
  error: boolean;
}

interface PendingFetch {
  nonce: number;
  promise: Promise<Response>;
}

function isPromptStatus(data: unknown): data is PromptStatus {
  return typeof data === "object" && data !== null && "active" in data;
}

export function PromptVersionBadge({ nonce }: { nonce: number }) {
  const [prevNonce, setPrevNonce] = useState(INITIAL_NONCE);
  const [pending, setPending] = useState<PendingFetch | null>(null);
  const [result, setResult] = useState<FetchResult>({
    nonce: INITIAL_NONCE,
    status: null,
    error: false,
  });
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Subscribes to the fetch requested during render. Refs are read only in
  // these effect-registered callbacks (never during render), and the
  // response is discarded when a newer nonce has already been applied or
  // the component has unmounted.
  useEffect(() => {
    if (pending === null) return;
    const requestedNonce = pending.nonce;
    pending.promise
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("bad response"))))
      .then((data: unknown) => {
        if (!mountedRef.current) return;
        const next: FetchResult = isPromptStatus(data)
          ? { nonce: requestedNonce, status: data, error: false }
          : { nonce: requestedNonce, status: null, error: true };
        setResult((prev) => (prev.nonce > requestedNonce ? prev : next));
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setResult((prev) =>
          prev.nonce > requestedNonce
            ? prev
            : { nonce: requestedNonce, status: null, error: true }
        );
      })
      .finally(() => {
        // Clear only if no newer request has replaced this one.
        setPending((p) => (p === pending ? null : p));
      });
  }, [pending]);

  // Render-time compare-and-reset trigger (kept out of effects per the
  // vendored react-hooks/set-state-in-effect rule): kick off the fetch
  // fire-and-forget; resolution happens in the effect above.
  if (prevNonce !== nonce) {
    setPrevNonce(nonce);
    setPending({ nonce, promise: fetch("/api/prompts") });
  }

  const { status, error } = result;

  if (status === null && error) {
    return (
      <Badge variant="outline" title="prompt status unavailable">
        prompt status unavailable
      </Badge>
    );
  }

  if (status === null) {
    return (
      <Badge variant="secondary" title="loading prompt status">
        prompt …
      </Badge>
    );
  }

  const { active, staging, lastEval } = status;
  const evalVariant =
    lastEval === null ? "secondary" : lastEval.passed ? "success" : "destructive";
  const evalTitle = `production prompt · last eval ${
    lastEval ? (lastEval.passed ? "passed" : "failed") + " " + lastEval.ts : "none run yet"
  }`;

  return (
    <div className="flex items-center gap-1.5">
      <Badge variant={evalVariant} title={evalTitle}>
        prompt {active ? active.id : "none"}
      </Badge>
      {staging !== null && (
        <Badge variant="info" title="staging candidate — promotion requires a full eval pass">
          staging {staging.id}
        </Badge>
      )}
    </div>
  );
}

// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
"use client";

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { GatewayStateChip } from "@/components/editor/GatewayStateChip";
import { CHECK_LABELS } from "@/lib/gateway-shared";
import type { GatewayState } from "@/types/gateway";

export interface GatewayView {
  state: GatewayState;
  checks: boolean[];
  notes: { id: string; slideId: string | null; actor: string; text: string; ts: string }[];
  canExport: boolean;
}

interface GatewayRailProps {
  carouselId: string;
  slides: { id: string; order: number }[];
  entry: GatewayView;
  pendingStagedActions: number;
  onTransition: (to: GatewayState, checks?: boolean[]) => Promise<void>;
  onAddNote: (slideId: string | null, text: string) => Promise<void>;
}

export function GatewayRail({
  slides,
  entry,
  pendingStagedActions,
  onTransition,
  onAddNote,
}: GatewayRailProps) {
  const [checks, setChecks] = useState<boolean[]>(entry.checks);
  const [prevEntryChecks, setPrevEntryChecks] = useState(entry.checks);
  if (
    prevEntryChecks.length !== entry.checks.length ||
    prevEntryChecks.some((c, i) => c !== entry.checks[i])
  ) {
    setPrevEntryChecks(entry.checks);
    setChecks(entry.checks);
  }
  const [noteSlide, setNoteSlide] = useState("");
  const [noteText, setNoteText] = useState("");
  const [busy, setBusy] = useState(false);

  const allChecked = CHECK_LABELS.every((_, i) => Boolean(checks[i]));

  const handleAction = async (to: GatewayState, checksToSend?: boolean[]) => {
    setBusy(true);
    try {
      await onTransition(to, checksToSend);
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async () => {
    const text = noteText.trim();
    if (!text) return;
    setBusy(true);
    try {
      await onAddNote(noteSlide || null, text);
      setNoteText("");
    } finally {
      setBusy(false);
    }
  };

  const notesNewestFirst = [...entry.notes].reverse();
  const slideLabel = (slideId: string | null) => {
    const slide = slides.find((s) => s.id === slideId);
    return slide ? `Slide ${slide.order + 1}` : "General";
  };

  return (
    <div className="w-72 border-l border-border bg-surface min-h-0 overflow-y-auto flex flex-col">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
        <ShieldCheck className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium flex-1">Approval</span>
        <GatewayStateChip state={entry.state} />
      </div>

      {/* Action */}
      <div className="px-4 py-3 border-b border-border flex flex-col gap-2">
        {entry.state === "draft" && (
          <Button size="sm" disabled={busy} onClick={() => handleAction("staged")}>
            Stage for review
          </Button>
        )}
        {entry.state === "staged" && (
          <>
            <Button
              size="sm"
              disabled={busy || !allChecked}
              title={allChecked ? undefined : "Complete the pre-posting checklist first"}
              onClick={() => handleAction("approved", checks)}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => handleAction("draft")}
            >
              Back to draft
            </Button>
          </>
        )}
        {entry.state === "approved" && (
          <>
            <p className="text-[11px] text-muted-foreground leading-snug">
              Ready to export — use the Export button in the toolbar.
            </p>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => handleAction("staged")}
            >
              Revoke to staged
            </Button>
          </>
        )}
        {entry.state === "exported" && (
          <p className="text-[11px] text-muted-foreground leading-snug">
            Exported ✓ Re-export is allowed (file regeneration).
          </p>
        )}
        {pendingStagedActions > 0 && (
          <p className="text-[10px] text-muted-foreground">
            {pendingStagedActions} staged PNG action(s) awaiting execution
          </p>
        )}
      </div>

      {/* Checklist */}
      <div className="px-4 py-3 border-b border-border">
        <h3 className="text-xs font-medium mb-2">Pre-posting checklist</h3>
        <div className="flex flex-col gap-2">
          {CHECK_LABELS.map((label, i) => (
            <div key={label} className="flex items-start gap-2">
              <Checkbox
                id={`gateway-check-${i}`}
                checked={Boolean(checks[i])}
                onCheckedChange={(value) =>
                  setChecks((prev) => prev.map((c, j) => (j === i ? value === true : c)))
                }
                className="mt-0.5"
              />
              <label
                htmlFor={`gateway-check-${i}`}
                className="text-[11px] text-muted-foreground leading-snug"
              >
                {label}
              </label>
            </div>
          ))}
        </div>
      </div>

      {/* Notes */}
      <div className="px-4 py-3 flex flex-col gap-2">
        <h3 className="text-xs font-medium">Notes</h3>
        <div className="flex gap-2">
          <select
            value={noteSlide}
            onChange={(e) => setNoteSlide(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2 text-[11px] text-foreground"
            aria-label="Note target"
          >
            <option value="">General</option>
            {slides.map((s) => (
              <option key={s.id} value={s.id}>
                Slide {s.order + 1}
              </option>
            ))}
          </select>
          <Input
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAddNote();
              }
            }}
            placeholder="Add a note…"
            className="h-8 text-[11px]"
            disabled={busy}
          />
        </div>
        <Button
          size="sm"
          disabled={busy || noteText.trim().length === 0}
          onClick={() => void handleAddNote()}
        >
          Add
        </Button>
        <div className="flex flex-col gap-2 mt-1">
          {notesNewestFirst.map((note) => (
            <div key={note.id} className="border border-border rounded p-2">
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>{slideLabel(note.slideId)}</span>
                <span>{note.actor}</span>
                <span>{new Date(note.ts).toLocaleString()}</span>
              </div>
              <p className="text-[11px] leading-snug mt-1">{note.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

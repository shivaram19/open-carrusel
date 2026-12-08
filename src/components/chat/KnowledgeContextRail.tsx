// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
"use client";

import { useState } from "react";
import { BookOpen, ChevronDown, ChevronRight } from "lucide-react";

export interface RunMeta {
  promptVersion: string;
  plugins: string[];
  knowledge: string[];
}

export function KnowledgeContextRail({ meta }: { meta: RunMeta | null }) {
  const [open, setOpen] = useState(false);
  if (!meta) return null;
  return (
    <div className="border-b border-border px-4 py-2">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
        aria-expanded={open}
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        <BookOpen className="h-3 w-3" />
        <span>
          Sources used in this run: {meta.knowledge.length} doc(s)
          {meta.plugins.length > 0 ? ` · ${meta.plugins.length} plugin(s) active` : ""}
          {" · prompt "}{meta.promptVersion}
        </span>
      </button>
      {open && (
        <ul className="mt-1.5 space-y-0.5 pl-5">
          {meta.knowledge.map((p) => (
            <li key={p} className="text-[10px] text-muted-foreground font-mono">{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

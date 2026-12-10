// GitHub links footer — the repos behind the studio, reachable from every
// screen. Research basis: Nielsen #4 (consistency) + visibility of system
// provenance — a customer trying the tool can always find the source.
import { GitBranch } from "lucide-react";

const REPOS = [
  {
    label: "adinath-growth-platform",
    description: "docs · specs · research · component registry",
    href: "https://github.com/shivaram19/adinath-growth-platform",
  },
  {
    label: "open-carrusel",
    description: "studio code · verify doctors · eval harness",
    href: "https://github.com/shivaram19/open-carrusel",
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-border mt-8">
      <div className="max-w-6xl mx-auto px-6 py-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="text-xs text-muted-foreground">Open source:</span>
        {REPOS.map((r) => (
          <a
            key={r.href}
            href={r.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            title={r.description}
          >
            <GitBranch className="h-3.5 w-3.5" />
            {r.label}
          </a>
        ))}
      </div>
    </footer>
  );
}

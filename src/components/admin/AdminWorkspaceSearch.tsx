"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Activity, Clock, Search, Server, Users, X } from "lucide-react";
import { useAdminBehavioralSection } from "@/components/admin/AdminBehavioralObserver";
import type { AdminSearchResults } from "@/lib/adminSearchResults";

const categories = ["All", "Pages", "Users", "Searches", "Providers"] as const;
type Category = typeof categories[number];
const groups = [
  { name: "Pages", key: "pages", icon: Search },
  { name: "Users", key: "users", icon: Users },
  { name: "Searches", key: "searches", icon: Activity },
  { name: "Providers", key: "providers", icon: Server },
] as const;

export function AdminWorkspaceSearch({ account }: { account: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestionsId = useId();
  const key = `admin-search-recent:${account}`;

  useAdminBehavioralSection("workspace-search", open);
  useLayoutEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    }
    function dismissWithEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("keydown", dismissWithEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("keydown", dismissWithEscape, true);
    };
  }, [open]);

  function show() {
    setQuery("");
    try {
      const value: unknown = JSON.parse(sessionStorage.getItem(key) || "[]");
      setRecent(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 5) : []);
    } catch {
      setRecent([]);
    }
    setOpen(true);
  }

  function saveRecent(next: string[]) {
    setRecent(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch { /* Search still works when storage is blocked. */ }
  }

  function rememberQuery() {
    const term = query.trim();
    if (term) saveRecent([term, ...recent.filter(item => item !== term)].slice(0, 5));
  }

  function focusInput() {
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!open || event.nativeEvent.isComposing) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const input = inputRef.current;
    if (!input) return;
    const suggestions = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-admin-search-suggestion]"));
    if (!suggestions.length) return;
    const items = [input, ...suggestions];
    const current = items.findIndex(item => item === event.target);
    if (current < 0) return;
    const direction = event.key === "ArrowDown" ? 1 : -1;
    event.preventDefault();
    items[(current + direction + items.length) % items.length].focus();
  }

  return (
    <div ref={rootRef} data-admin-search
      className={`relative max-w-[var(--admin-search-expanded-width)] shrink-0 transition-[width] duration-200 ease-out motion-reduce:transition-none [--admin-search-expanded-width:clamp(7rem,calc(100vw-14rem),25rem)] ${open
        ? "w-[var(--admin-search-expanded-width)]"
        : "w-11 sm:w-52 lg:w-60"}`}
      onKeyDown={handleKeyDown}
      onBlur={event => {
        if (open && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      {open ? (
        <form role="search" aria-label="Admin search"
          onSubmit={event => { event.preventDefault(); rememberQuery(); }}
          className="flex h-10 w-full items-center gap-2 rounded-xl border border-white/20 bg-[#243447] px-3 text-white focus-within:ring-2 focus-within:ring-[#60A5FA]">
          <Search size={17} aria-hidden="true" className="shrink-0 text-[#CBD5E1]" />
          <input ref={inputRef} type="text" value={query} onChange={event => setQuery(event.target.value)}
            aria-label="Search admin workspaces and records" aria-controls={suggestionsId} placeholder="Search admin"
            autoComplete="off" maxLength={120} className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[#CBD5E1] sm:text-sm" />
        </form>
      ) : (
        <button ref={triggerRef} data-admin-search-trigger type="button" onClick={show} aria-label="Search Kurioticket admin" aria-expanded={false}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-[#243447] px-3 text-sm font-medium text-[#CBD5E1] transition-colors hover:border-[#60A5FA] hover:bg-[#30445A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] sm:justify-start">
          <Search size={17} aria-hidden="true" className="shrink-0" />
          <span className="hidden truncate sm:inline">Search admin</span>
        </button>
      )}
      {open && (
        // The field starts 12px into the header. Offset from its top to 4px below the measured navbar.
        <section id={suggestionsId} aria-label="Search suggestions"
          className="absolute right-0 z-50 w-full min-w-[min(13.5rem,calc(100vw-8.5rem))] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-2 text-slate-900 shadow-xl"
          style={{ top: "calc(var(--admin-header-height, 7.375rem) - 0.5rem)", maxHeight: "min(26rem, calc(100dvh - var(--admin-header-height, 7.375rem) - 0.75rem))" }}>
          <SearchSuggestions query={query.trim()} recent={recent}
            onRecent={term => { setQuery(term); focusInput(); }}
            onClearRecent={term => {
              saveRecent(term ? recent.filter(item => item !== term) : []);
              focusInput();
            }}
            onRetry={focusInput}
            onSelect={() => { rememberQuery(); setOpen(false); }} />
        </section>
      )}
    </div>
  );
}

function SearchSuggestions({ query, recent, onRecent, onClearRecent, onRetry, onSelect }: {
  query: string;
  recent: string[];
  onRecent: (term: string) => void;
  onClearRecent: (term?: string) => void;
  onRetry: () => void;
  onSelect: () => void;
}) {
  const [chosenCategory, setCategory] = useState<Category | null>(null);
  const category = chosenCategory ?? "All";
  useAdminBehavioralSection(`workspace-search-${category.toLowerCase()}`, chosenCategory !== null);

  const [response, setResponse] = useState<{ query: string; data?: AdminSearchResults; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await fetch(`/api/admin/search?q=${encodeURIComponent(query)}`, { signal: controller.signal, cache: "no-store" });
        if (!result.ok) throw new Error(result.status === 403 ? "Your admin session has expired. Sign in again to search." : "Search is temporarily unavailable. Try again.");
        const data: AdminSearchResults = await result.json();
        if (!controller.signal.aborted) setResponse({ query, data });
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ query, error: error instanceof Error ? error.message : "Search unavailable." });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, retry]);

  if (!query) return (
    <section aria-label="Recent searches">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 border-b border-slate-100 px-2 py-1.5">
        <h2 className="text-sm font-semibold">Recent searches</h2>
        {recent.length > 0 && <button type="button" onClick={() => onClearRecent()} className="focus-ring rounded text-xs text-slate-600">Clear recent</button>}
      </div>
      {recent.length > 0 ? (
        <ul>
          {recent.map(term => (
            <li key={term} className="flex items-center gap-1">
              <button type="button" data-admin-search-suggestion onClick={() => onRecent(term)}
                className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-slate-50">
                <Clock size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
                <span className="min-w-0 break-words">{term}</span>
              </button>
              <button type="button" onClick={() => onClearRecent(term)} aria-label={`Remove recent search ${term}`}
                className="focus-ring shrink-0 rounded-md p-2 text-slate-600 hover:bg-slate-50">
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="px-2 py-3 text-sm text-slate-600">Search by name, email, route, product, provider or status. Your recent searches will appear here.</p>}
    </section>
  );

  const data = response?.query === query ? response.data : undefined;
  const error = response?.query === query ? response.error : undefined;
  const shown = groups.filter(group => category === "All" || category === group.name);
  const count = data ? shown.reduce((total, group) => total + (data[group.key]?.length ?? 0), 0) : 0;
  return (
    <section aria-label="Admin search results">
      <div role="group" aria-label="Search categories" className="mb-2 flex flex-wrap gap-1 border-b border-slate-100 pb-2">
        {categories.map(name => (
          <button key={name} type="button" onClick={() => { if (category !== name) setCategory(name); }} aria-pressed={category === name}
            className={`focus-ring rounded-md px-2 py-1.5 text-xs font-medium ${category === name ? "bg-blue-50 text-[#004BB8]" : "text-slate-600 hover:bg-slate-50"}`}>
            <span className="text-xs">{name}</span>
          </button>
        ))}
      </div>
      <p role="status" className="sr-only">{error || (!data ? "Searching" : `${count} results`)}</p>
      {!data && !error && <p className="px-2 py-2 text-sm text-slate-600">Searching…</p>}
      {error && (
        <div className="px-2 py-2 text-sm text-slate-700">{error}{" "}
          <button type="button" className="focus-ring rounded font-medium text-[#004BB8]"
            onClick={() => { onRetry(); setResponse(null); setRetry(value => value + 1); }}>Retry</button>
        </div>
      )}
      {data?.databaseUnavailable && <p className="px-2 py-2 text-sm text-amber-800">User and search-log results are temporarily unavailable. Available workspace and provider results are shown below.</p>}
      {data && count === 0 && <p className="px-2 py-2 text-sm text-slate-600">No matches for “{query}”{category === "All" ? "" : ` in ${category.toLowerCase()}`}.</p>}
      {data && shown.map(({ name, key, icon: Icon }) => data[key]?.length ? (
        <section key={key} className="mb-2 last:mb-0">
          <h2 className="px-2 py-1 text-xs font-semibold text-slate-600">{name} · {data[key].length}</h2>
          <ul>
            {data[key].map(item => (
              <li key={item.id}>
                <Link href={item.href} prefetch={false} onClick={onSelect} data-admin-search-suggestion
                  className="focus-ring flex items-start gap-2 rounded-md px-2 py-2 text-sm hover:bg-blue-50">
                  <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-[#004BB8]" />
                  <span className="flex min-w-0 flex-1 flex-col gap-x-2 md:flex-row md:items-baseline">
                    <span className="min-w-0 flex-1 break-words font-medium">{item.title}</span>
                    <span className="hidden max-w-[35%] truncate text-xs text-slate-600 md:block">{item.detail}</span>
                    <span className="break-words text-xs text-slate-600 md:max-w-[35%] md:text-right">{item.status}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null)}
    </section>
  );
}

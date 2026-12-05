"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyIdentityId({
  id,
  kind,
}: {
  id: string;
  kind: "user" | "guest" | "visitor" | "session";
}) {
  const [message, setMessage] = useState("");
  const label = kind === "user" ? "User ID" : kind === "guest" ? "Guest ID" : kind === "session" ? "Session ID" : "Visitor ID";
  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        type="button"
        aria-label={`Copy ${kind} ID: ${id}`}
        title={`${label}: ${id}`}
        className="focus-ring inline-flex size-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(id);
            setMessage("ID copied.");
          } catch {
            setMessage(`Could not copy. ${label}: ${id}`);
          }
        }}
      >
        {message === "ID copied." ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <Copy size={14} aria-hidden="true" />
        )}
      </button>
      <span role="status" className="sr-only">
        {message}
      </span>
    </span>
  );
}

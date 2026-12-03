"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";

export function ActivityDataInfo({ children, label = "About activity data", behavioralSection, align = "start", pinOnClick = true }: {
  children: React.ReactNode;
  label?: string;
  behavioralSection?: string;
  align?: "start" | "end";
  pinOnClick?: boolean;
}) {
  const tooltipId = useId();
  const [interaction, setInteraction] = useState<"hover" | "focus" | "tap" | "pinned" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pointerType = useRef<string | null>(null);
  const open = interaction !== null;
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setInteraction(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setInteraction(null);
    };
    document.addEventListener("keydown", onEscape);
    document.addEventListener("pointerdown", dismiss);
    return () => { document.removeEventListener("keydown", onEscape); document.removeEventListener("pointerdown", dismiss); };
  }, [open]);
  return <div ref={root} className={"relative inline-flex items-center" + (align === "end" ? " h-10" : "")}
    onPointerLeave={event => {
      if (event.pointerType !== "mouse" || (pinOnClick && event.currentTarget.contains(document.activeElement))) return;
      setInteraction(current => current === "hover" ? null : current);
    }}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setInteraction(current => current === "pinned" ? current : null);
      }
    }}>
    <button type="button" aria-label={label} aria-describedby={tooltipId}
      data-admin-behavioral-control={behavioralSection}
      aria-expanded={open}
      onPointerEnter={event => {
        if (event.pointerType === "mouse") setInteraction(current => current === "pinned" ? current : "hover");
      }}
      onPointerDown={event => { pointerType.current = event.pointerType; }}
      onFocus={event => {
        if (pinOnClick || event.currentTarget.matches(":focus-visible")) {
          setInteraction(current => current === "pinned" ? current : "focus");
        }
      }}
      onClick={event => {
        if (pinOnClick) setInteraction("pinned");
        else if (event.detail === 0) setInteraction("focus");
        else if (pointerType.current === "mouse") setInteraction("hover");
        else setInteraction(current => current === "tap" ? null : "tap");
      }}
      className="focus-ring inline-flex h-6 w-6 items-center justify-center rounded-full text-[#475569] hover:text-[#004BB8]">
      <Info size={16} aria-hidden="true" />
    </button>
    <div id={tooltipId} role="tooltip" hidden={!open}
      className={"z-20 rounded-lg border border-[#D8E1EC] bg-white p-3 text-xs font-normal leading-5 text-[#334155] shadow-lg " +
        (align === "end"
          ? "absolute right-0 top-full w-72 max-w-[calc(100vw-2rem)]"
          : "fixed inset-x-4 top-1/3 mx-auto w-auto max-w-80 lg:absolute lg:inset-x-auto lg:left-0 lg:top-full lg:mx-0 lg:w-64")}>
      {children}
    </div>
  </div>;
}

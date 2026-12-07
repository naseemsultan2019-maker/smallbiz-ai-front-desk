"use client";

import { useEffect, useState } from "react";

/** Shows the operator's own local time (default Asia/Manila) so cross-timezone client work stays clear. */
export function OperatorClock({ timezone }: { timezone: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!now) return null;
  let label: string;
  try {
    label = now.toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", weekday: "short" });
  } catch {
    label = now.toLocaleTimeString();
  }
  return (
    <span className="hidden text-xs text-slate-500 md:inline" title={`Operator timezone: ${timezone}`}>
      You: {label}
    </span>
  );
}

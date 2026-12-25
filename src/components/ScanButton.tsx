"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { handOver, startScan, type ScanJob } from "@/components/scan";

type Props = {
  /** What to do with it. Without this it opens on the New entry page. */
  onScan?: (job: ScanJob) => void;
  className?: string;
  children?: React.ReactNode;
};

/** Pick or take a photo of a bill. On a phone this offers the camera as well as your photos. */
export function ScanButton({ onScan, className = "icon-button", children = <Camera size={20} /> }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);

  function pick() {
    const file = input.current?.files?.[0];
    if (!file) return;
    input.current!.value = ""; // so the same photo can be picked again
    // Without a connection the next page can't load, and the browser would show its own error page.
    if (!onScan && !navigator.onLine) return window.alert("You're offline. The bill is read on the server, so try again when you're back online.");
    const job = startScan(file);
    if (onScan) return onScan(job);
    handOver(job);
    router.push("/add");
  }
  // On a slow phone you can pick a photo before the page is ready to notice.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(pick, []);

  return (
    <label className={`scan-button ${className}`} title="Scan a bill">
      {children}
      <input ref={input} type="file" accept="image/*" aria-label="Scan a bill" onChange={pick} />
    </label>
  );
}

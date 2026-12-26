"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Camera, Images } from "lucide-react";
import { handOver, startScan, type ScanJob } from "@/components/scan";

type Props = {
  /** Opens the camera straight away. Without this you choose a picture you already have. */
  camera?: boolean;
  /** Pick a picture, on a computer too (there the camera button already does that, so this one is hidden). */
  any?: boolean;
  /** What to do with it. Without this it opens on the New entry page. */
  onScan?: (job: ScanJob) => void;
  className?: string;
  children?: React.ReactNode;
};

/**
 * Take a photo of a bill, or pick one. Those are two buttons, because since Android 14 a phone only offers the camera when
 * it's asked for it, and then it doesn't offer your pictures. A computer always lets you pick a file, so there one is enough.
 */
export function ScanButton({ camera, any, onScan, className = "icon-button", children = camera ? <Camera size={20} /> : <Images size={19} /> }: Props) {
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

  const label = camera ? "Scan a bill" : any ? "Pick a screenshot of the list in your bank app" : "Scan a picture or screenshot you have";
  return (
    <label className={`scan-button ${camera || any ? "" : "scan-saved"} ${className}`} title={label}>
      {children}
      <input ref={input} type="file" accept="image/*" capture={camera ? "environment" : undefined} aria-label={label} onChange={pick} />
    </label>
  );
}

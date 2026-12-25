"use client";

import type { ScanResult } from "@/app/api/scan/route";
import type { Bill } from "@/lib/bill";
import type { Claim, Person } from "@/lib/claims";
import type { Box } from "@/lib/textlines";

/** The copy of the photo that was read. It stays on this device. */
export type Photo = { url: string; width: number; height: number };
/** A photo on its way to becoming a bill. Both promises fail with a message to show. */
export type ScanJob = { photo: Promise<Photo>; result: Promise<ScanResult> };
/** A read bill and who had what. areas: where each printed line is in the photo. */
export type Scan = { bill: Bill; areas: Box[]; photo: Photo; people: Person[]; claims: Claim[] };

const MAX_PIXELS = 4_000_000; // sharp enough for small print, and small enough to send quickly
const MAX_SIDE = 3600;
const MAX_BYTES = 4_000_000; // Vercel refuses anything over 4.5 MB

/** Makes the photo smaller, turned the right way up and as a JPEG, whatever the phone made. */
async function shrink(file: File): Promise<{ jpeg: Blob; photo: Photo }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, no) => {
      img.onload = ok;
      img.onerror = no;
      img.src = url;
    });
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)), MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // behind a see-through screenshot
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const save = (quality: number) => new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error())), "image/jpeg", quality));
    let jpeg = await save(0.86);
    if (jpeg.size > MAX_BYTES) jpeg = await save(0.6);
    return { jpeg, photo: { url: URL.createObjectURL(jpeg), width: canvas.width, height: canvas.height } };
  } catch {
    throw new Error("This photo can't be opened here. Try a screenshot of it, or a JPG or PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function send(jpeg: Blob): Promise<ScanResult> {
  if (!navigator.onLine) throw new Error("You're offline. The bill is read on the server, so try again when you're back online.");
  let res: Response;
  try {
    res = await fetch("/api/scan", { method: "POST", headers: { "content-type": "image/jpeg" }, body: jpeg });
  } catch {
    throw new Error("No answer from the server. Check your connection and try again.");
  }
  const body = (await res.json().catch(() => null)) as (ScanResult & { error?: string }) | null;
  if (!res.ok || !body?.bill) throw new Error(body?.error ?? "The bill couldn't be read. Try again, or type it in.");
  return body;
}

export function startScan(file: File): ScanJob {
  const small = shrink(file);
  const job = { photo: small.then((s) => s.photo), result: small.then((s) => send(s.jpeg)) };
  // Whoever shows the job handles these; this only stops the browser from reporting them twice.
  job.photo.catch(() => {});
  job.result.catch(() => {});
  return job;
}

// A bill scanned on Home is picked up by the New entry page. The reading has already started by then.
let waiting: ScanJob | null = null;
export const handOver = (job: ScanJob | null) => void (waiting = job);
export const handedOver = () => waiting;

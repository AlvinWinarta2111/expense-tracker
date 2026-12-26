"use client";

import { useEffect, useRef } from "react";
import type { Photo } from "@/components/scan";
import type { Box } from "@/lib/textlines";

/** The part of the photo a line was read from, straightened. */
export function PhotoStrip({ photo, areas }: { photo: Photo; areas: Box[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tall = areas.reduce((s, a) => s + a.h * 1.9, 0);
  const wide = Math.max(...areas.map((a) => a.w * 1.04), 1);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !areas.length) return;
    let current = true;
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx || !current) return;
      const scale = canvas.width / wide;
      let y = 0;
      for (const a of areas) {
        const h = a.h * 1.9 * scale;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, y, canvas.width, h);
        ctx.clip();
        // Photo → strip: move the middle of the line to the middle of the strip, then turn it level.
        ctx.translate(canvas.width / 2, y + h / 2);
        ctx.scale(scale, scale);
        ctx.transform(a.ux, -a.uy, a.uy, a.ux, 0, 0);
        ctx.drawImage(img, -a.cx, -a.cy, photo.width, photo.height);
        ctx.restore();
        y += h;
      }
    };
    img.src = photo.url;
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return areas.length ? <canvas ref={ref} className="scan-strip" width={680} height={Math.round((680 / wide) * tall)} aria-hidden /> : null;
}

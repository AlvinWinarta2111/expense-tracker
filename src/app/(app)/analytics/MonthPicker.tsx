"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { monthLabel } from "@/lib/format";

export function MonthPicker({ months, value }: { months: string[]; value: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <select
      className="month-select"
      aria-label="Month"
      value={value}
      disabled={pending}
      onChange={(e) => start(() => router.push(`/analytics?month=${e.target.value}`))}
    >
      {months.map((m) => (
        <option key={m} value={m}>{monthLabel(m)}</option>
      ))}
    </select>
  );
}

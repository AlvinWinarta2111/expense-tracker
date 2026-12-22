"use client";

import { useRef, useState } from "react";
import { addEntryAction, type SavedSummary } from "@/app/actions";
import { EntryForm, type BudgetInfo, type Draft } from "@/components/EntryForm";
import { QuickAdd } from "@/components/QuickAdd";
import { SavedCard } from "@/components/SavedCard";
import type { FormContext } from "@/lib/context";
import type { AccountsState, Category } from "@/lib/types";

type Props = {
  user: string;
  categories: Category[];
  accounts: AccountsState;
  today: string;
  budgetInfo: BudgetInfo;
  balances: Record<number, number>;
  context: FormContext;
  draft?: Draft; // from quick add on Home, or "log again"
};

export function AddEntryPanel({ user, categories, accounts, today, budgetInfo, balances, context, draft: first }: Props) {
  const [saved, setSaved] = useState<SavedSummary | null>(null);
  const [draft, setDraft] = useState<{ n: number; d?: Draft }>({ n: 0, d: first });
  const formRef = useRef<HTMLElement>(null);

  return (
    <>
      <div className="add-column">
        {!draft.d && (
          <QuickAdd
            user={user}
            categories={categories}
            accounts={accounts}
            today={today}
            context={context}
            onMore={(d) => {
              setDraft((x) => ({ n: x.n + 1, d }));
              formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          />
        )}
        <section className="panel form-card" ref={formRef}>
          <div className="panel-body">
            <EntryForm
              key={draft.n}
              user={user}
              categories={categories}
              accounts={accounts}
              today={today}
              action={addEntryAction}
              budgetInfo={budgetInfo}
              balances={balances}
              people={context.people}
              memory={context.memory}
              defaultAccountId={context.defaultAccountId}
              draft={draft.d}
              onDone={(r) => {
                setSaved(r.saved ?? null);
                if (!draft.d) return;
                // The next entry starts clean: not with this one's date, note or dinas tick.
                setDraft((x) => ({ n: x.n + 1 }));
                window.history.replaceState(null, "", "/add");
              }}
            />
          </div>
        </section>
      </div>
      {saved && <SavedCard user={user} saved={saved} onClose={() => setSaved(null)} />}
    </>
  );
}

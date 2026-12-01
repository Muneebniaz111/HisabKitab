"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Check, Link2, X } from "lucide-react";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { apiErrorMessage, cn } from "@/lib/utils";
import { formatDate } from "@/lib/dates";
import { MAX_AMOUNT } from "@/lib/validations/money";
import type { PendingRow } from "@/lib/pending";

type Option = { id: string; name: string };
type Options = { accounts: Option[]; incomeCategories: Option[]; expenseCategories: Option[] };

/** Sends one review decision; resolves to an error message, or null on success. */
async function review(id: string, body: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch(`/api/pending/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    return apiErrorMessage(await res.json().catch(() => null), "Something went wrong. Try again.");
  } catch {
    return "Couldn't reach the server. Check your connection and try again.";
  }
}

export function PendingList({ rows, ...options }: { rows: PendingRow[] } & Options) {
  if (rows.length === 0) {
    return (
      <p className="px-4 sm:px-6 lg:px-10 py-16 text-center text-sm text-ink-muted">
        Nothing to review. Bank emails picked up by your Gmail script will wait here until you approve them.
      </p>
    );
  }

  return (
    <div className="px-4 sm:px-6 lg:px-10 py-6 sm:py-8">
      <div className="border border-rule rounded-sm divide-y divide-rule/60">
        {rows.map((row) => (
          <PendingItem key={row.id} row={row} {...options} />
        ))}
      </div>
    </div>
  );
}

function PendingItem({ row, ...options }: { row: PendingRow } & Options) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const Icon = row.type === "INCOME" ? ArrowDownLeft : ArrowUpRight;
  const accountName = options.accounts.find((a) => a.id === row.accountId)?.name;

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError(await review(row.id, body));
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="px-4 sm:px-6 py-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Icon
            className={cn("size-[18px] mt-0.5 shrink-0", row.type === "INCOME" ? "text-credit" : "text-debit")}
            strokeWidth={1.75}
          />
          <div className="min-w-0">
            <p className="text-sm truncate">{row.description || row.subject || "Bank email"}</p>
            <p className="text-xs text-ink-muted">
              {formatDate(row.date, { day: "numeric", month: "short", year: "numeric" })}
              {" · "}
              {accountName ?? "Account not matched"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <Amount value={row.amount} className="ledger-amount text-sm" />
          <ApproveDialog row={row} {...options} />
          <Button
            variant="ghost"
            size="icon"
            disabled={busy}
            onClick={() => confirm("Discard this email? It won't be added to your ledger.") && act({ action: "reject" })}
            aria-label="Discard"
            title="Discard"
          >
            <X className="size-4 text-debit" strokeWidth={1.75} />
          </Button>
        </div>
      </div>

      {row.duplicate && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-accent-surface px-3 py-2">
          <p className="text-xs text-ink min-w-0">
            You may have already added this: <span className="font-medium">{row.duplicate.label}</span>
            {" · "}
            {row.duplicate.date}
            {row.duplicate.accountName && ` · ${row.duplicate.accountName}`}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => act({ action: "link", transactionId: row.duplicate!.id })}
          >
            <Link2 className="size-3.5" strokeWidth={1.75} />
            Same — don&apos;t add again
          </Button>
        </div>
      )}

      {error && <p className="text-sm text-debit">{error}</p>}

      <details className="text-xs text-ink-muted">
        <summary className="cursor-pointer select-none">Show email</summary>
        <p className="mt-2">{row.sender}</p>
        <p className="mt-1 font-medium text-ink">{row.subject}</p>
        <p className="mt-1 whitespace-pre-line break-words">{row.snippet}</p>
      </details>
    </div>
  );
}

function ApproveDialog({ row, accounts, incomeCategories, expenseCategories }: { row: PendingRow } & Options) {
  const router = useRouter();
  const categoriesFor = (t: PendingRow["type"]) => (t === "INCOME" ? incomeCategories : expenseCategories);

  const [open, setOpen] = React.useState(false);
  const [type, setType] = React.useState(row.type);
  const [accountId, setAccountId] = React.useState(row.accountId ?? "");
  const [categoryId, setCategoryId] = React.useState(() =>
    categoriesFor(row.type).some((c) => c.id === row.suggestedCategoryId) ? row.suggestedCategoryId! : ""
  );
  const [amount, setAmount] = React.useState(String(row.amount));
  const [date, setDate] = React.useState(row.date);
  const [description, setDescription] = React.useState(row.description);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  function handleTypeChange(next: PendingRow["type"]) {
    setType(next);
    setCategoryId((prev) => (categoriesFor(next).some((c) => c.id === prev) ? prev : ""));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // The Selects aren't native inputs, so `required` can't cover them.
    if (!accountId || !categoryId) {
      setError("Choose an account and a category.");
      return;
    }
    setSubmitting(true);
    const failure = await review(row.id, { action: "approve", type, accountId, categoryId, amount, date, description });
    setSubmitting(false);
    setError(failure);
    if (!failure) {
      setOpen(false);
      router.refresh();
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Check className="size-3.5" strokeWidth={2} />
          Approve
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Approve Transaction</DialogTitle>
        </DialogHeader>

        {accounts.length === 0 ? (
          <p className="text-sm text-ink-muted">Add an account first — a transaction always needs somewhere to post to.</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Segmented
              value={type}
              onChange={handleTypeChange}
              options={[
                { value: "EXPENSE", label: "Expense" },
                { value: "INCOME", label: "Income" },
              ]}
            />

            <div className="space-y-1.5">
              <Label htmlFor={`account-${row.id}`}>Account</Label>
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger id={`account-${row.id}`}>
                  <SelectValue placeholder="Choose an account" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`category-${row.id}`}>Category</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id={`category-${row.id}`}>
                  <SelectValue placeholder="Choose a category" />
                </SelectTrigger>
                <SelectContent>
                  {categoriesFor(type).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`amount-${row.id}`}>Amount</Label>
                <Input
                  id={`amount-${row.id}`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  max={MAX_AMOUNT}
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`date-${row.id}`}>Date</Label>
                <Input
                  id={`date-${row.id}`}
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`description-${row.id}`}>Description</Label>
              <Input
                id={`description-${row.id}`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Grocery run"
                maxLength={120}
              />
            </div>

            {error && <p className="text-sm text-debit">{error}</p>}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Saving…" : "Approve & Add"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

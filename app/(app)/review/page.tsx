import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { getCurrentUserId } from "@/lib/session";
import { getAccounts } from "@/lib/accounts";
import { ensureDefaultCategories } from "@/lib/categories";
import { getPendingForReview } from "@/lib/pending";
import { PendingList } from "@/components/review/pending-list";
import { AutoRefresh, RefreshButton } from "@/components/review/auto-refresh";

// The queue changes whenever an email arrives or one is approved.
export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const userId = await getCurrentUserId();
  await ensureDefaultCategories(userId);

  const [rows, accounts, categories] = await Promise.all([
    getPendingForReview(userId),
    getAccounts(userId),
    db.category.findMany({ where: { userId }, orderBy: { name: "asc" } }),
  ]);

  const options = (kind: "INCOME" | "EXPENSE") =>
    categories.filter((c) => c.kind === kind).map((c) => ({ id: c.id, name: c.name }));

  return (
    <>
      <AutoRefresh intervalMs={60_000} />
      <PageHeader eyebrow="From your bank emails" title="Review" action={<RefreshButton />} />
      <PendingList
        rows={rows}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
        incomeCategories={options("INCOME")}
        expenseCategories={options("EXPENSE")}
      />
    </>
  );
}

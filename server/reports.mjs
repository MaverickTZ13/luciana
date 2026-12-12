import { activeExpense, recordedPayment, recordMonth } from "./expenses.mjs";
import { dashboard, decorate } from "./cloud-state.mjs";

export function report(state, selected) {
  const summary = dashboard(state, selected, "owner");
  const recorded = state.payments.filter(
    (p) => recordedPayment(state, p) && recordMonth(p) === selected,
  );
  const categories = [...new Set(state.suppliers.map((s) => s.category))].map(
    (category) => {
      const bills = summary.bills.filter((b) => b.category === category);
      const payments = recorded.filter((p) => {
        const bill = state.bills.find((b) => b.id === p.bill_id);
        return (
          state.suppliers.find((s) => s.id === bill?.supplier_id)?.category ===
          category
        );
      });
      return {
        category,
        count: bills.length,
        pending: bills.reduce((sum, b) => sum + (b.remaining_cents || 0), 0),
        recorded: payments.reduce((sum, p) => sum + p.amount_cents, 0),
      };
    },
  );
  const trend = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(selected + "-15T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - 5 + i);
    const month = d.toISOString().slice(0, 7);
    return {
      month,
      recorded: state.payments
        .filter((p) => recordedPayment(state, p) && recordMonth(p) === month)
        .reduce((sum, p) => sum + p.amount_cents, 0),
    };
  });
  return {
    month: selected,
    totals: summary.totals,
    categories,
    trend,
    bills: summary.bills,
    recorded_count: recorded.length,
    verified_count: recorded.filter((p) => p.review_status === "verified")
      .length,
  };
}

export function annualReport(state, selected) {
  const all = state.bills
    .filter((b) => activeExpense(state, b))
    .map((b) => decorate(state, b))
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);

  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(selected + "-15T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - 11 + i);
    const month = d.toISOString().slice(0, 7);
    const bills = all.filter((b) => b.month === month);
    const categories = {};
    for (const b of bills) {
      const cat = b.category || "Otros";
      categories[cat] ||= {
        total_cents: 0,
        paid_cents: 0,
        pending_cents: 0,
        overdue_cents: 0,
        count: 0,
      };
      categories[cat].total_cents += b.amount_cents || 0;
      categories[cat].paid_cents += b.paid_cents || 0;
      categories[cat].pending_cents += b.remaining_cents || 0;
      if (b.status === "Vencido") {
        categories[cat].overdue_cents += b.remaining_cents || 0;
      }
      categories[cat].count += 1;
    }
    return {
      month,
      total_cents: bills.reduce((sum, b) => sum + (b.amount_cents || 0), 0),
      paid_cents: bills.reduce((sum, b) => sum + (b.paid_cents || 0), 0),
      pending_cents: bills.reduce((sum, b) => sum + (b.remaining_cents || 0), 0),
      overdue_cents: bills
        .filter((b) => b.status === "Vencido")
        .reduce((sum, b) => sum + (b.remaining_cents || 0), 0),
      bill_count: bills.length,
      paid_count: bills.filter((b) => b.status === "Pagado").length,
      unpaid_count: bills.filter((b) => b.status !== "Pagado").length,
      overdue_count: bills.filter((b) => b.status === "Vencido").length,
      categories,
      bills,
    };
  });

  const totals = months.reduce(
    (acc, m) => ({
      total_cents: acc.total_cents + m.total_cents,
      paid_cents: acc.paid_cents + m.paid_cents,
      pending_cents: acc.pending_cents + m.pending_cents,
      overdue_cents: acc.overdue_cents + m.overdue_cents,
      bill_count: acc.bill_count + m.bill_count,
      paid_count: acc.paid_count + m.paid_count,
      unpaid_count: acc.unpaid_count + m.unpaid_count,
    }),
    {
      total_cents: 0,
      paid_cents: 0,
      pending_cents: 0,
      overdue_cents: 0,
      bill_count: 0,
      paid_count: 0,
      unpaid_count: 0,
    },
  );

  return {
    month: selected,
    range: { from: months[0].month, to: months[months.length - 1].month },
    totals,
    months,
    email_reports: (state.email_reports || []).slice(0, 20),
  };
}

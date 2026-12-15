export type User = {
  id: number;
  name: string;
  email: string;
  role: "owner" | "assistant";
  demo?: boolean;
};
export type Supplier = {
  id: number;
  name: string;
  category: string;
  bank: string;
  account: string;
  reference: string;
  portal: string;
  channel: "external" | "culqi";
  payment_url?: string;
  payment_methods?: string[];
  receipt_format?: string;
};
export type Bill = {
  id: number;
  title: string;
  supplier_id: number;
  supplier: string;
  category: string;
  channel: "external" | "culqi";
  amount_cents: number | null;
  paid_cents: number;
  remaining_cents: number | null;
  due_date: string;
  month: string;
  status: string;
  approval: string;
  notes: string;
  pending_attempt: string | null;
  invoice_receipt_id?: number;
  invoice_name?: string;
  invoice_number?: string;
  due_soon?: boolean;
  simulated?: boolean;
  created_by?: string;
  created_by_id?: number;
  receipt_format?: string;
  issued_date?: string;
  last_payment_date?: string | null;
  loan_id?: number;
  installment_number?: number;
  is_double?: boolean;
  opening_balance_cents?: number;
  interest_cents?: number;
  amortization_cents?: number;
  closing_balance_cents?: number;
  service_reference?: string;
  pending_reviews: number;
  observed_reviews: number;
  bank?: string;
  account?: string;
  reference?: string;
  portal?: string;
  payments?: Payment[];
};
export type Payment = {
  funding_source?: "manager_funds" | "other_funds";
  cash_holder_id?: number | null;
  kind?: "simulated" | "recorded";
  direct_payment?: boolean;
  payment_method_id?: number;
  payment_method_label?: string;
  payment_date?: string;
  id: number;
  amount_cents: number;
  method: string;
  operation: string;
  created_at: string;
  actor: string;
  receipt_id: number | null;
  receipt_name?: string;
  actor_id?: number;
  destination?: {
    supplier: string;
    bank: string;
    account: string;
    reference: string;
  };
  review_status?: "pending" | "observed" | "verified" | "simulated";
  review_revision?: number;
  review_note?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  review_events?: {
    status: string;
    note: string;
    actor: string;
    receipt_id: number | null;
    created_at: string;
  }[];
};
export type Review = Payment & {
  bill_id: number;
  title: string;
  supplier: string;
  month: string;
};
export type Member = User & { active: number; created_at: string };
export type Report = {
  month: string;
  totals: Dashboard["totals"];
  categories: {
    category: string;
    count: number;
    pending: number;
    recorded: number;
  }[];
  trend: { month: string; recorded: number }[];
  bills: Bill[];
  recorded_count: number;
  verified_count: number;
};
export type Template = {
  id: number;
  title: string;
  supplier_id: number;
  supplier: string;
  amount_cents: number | null;
  day: number;
  active: number;
};
export type Activity = {
  id: number;
  action: string;
  detail: string;
  actor: string;
  created_at: string;
};
export type Settings = { mode: "administrative" };
export type PaymentMethodConfig = {
  id: number;
  type: "wallet" | "card";
  provider: string;
  card_type?: "Débito" | "Crédito";
  label: string;
  holder: string;
  phone_masked?: string;
  last4: string;
  expiry?: string;
  active: boolean;
  is_default: boolean;
  created_by: string;
  created_at: string;
  mp_vault?: boolean;
  mp_customer_id?: string;
  mp_card_id?: string;
  mp_payment_method_id?: string;
  mp_issuer_id?: string;
  mp_issuer_name?: string;
  mp_payer_email?: string;
  mp_doc_type?: string;
  mp_doc_number?: string;
  mp_security_code_length?: number;
  culqi_vault?: boolean;
  culqi_customer_id?: string;
  culqi_card_id?: string;
  culqi_issuer_name?: string;
  culqi_payer_email?: string;
};

export type EmailReportRecord = {
  id: number;
  month: string;
  email: string;
  filename: string;
  receipt_id: number;
  bill_count: number;
  paid_count: number;
  unpaid_count: number;
  delivery_mode: "email_api" | "local_simulated";
  status: string;
  sent_by: string;
  sent_at: string;
};

export type AnnualMonthCategory = {
  total_cents: number;
  paid_cents: number;
  pending_cents: number;
  overdue_cents: number;
  count: number;
};

export type AnnualMonthEntry = {
  month: string;
  total_cents: number;
  paid_cents: number;
  pending_cents: number;
  overdue_cents: number;
  bill_count: number;
  paid_count: number;
  unpaid_count: number;
  overdue_count: number;
  categories: Record<string, AnnualMonthCategory>;
  bills: Bill[];
};

export type AnnualReport = {
  month: string;
  range: { from: string; to: string };
  totals: {
    total_cents: number;
    paid_cents: number;
    pending_cents: number;
    overdue_cents: number;
    bill_count: number;
    paid_count: number;
    unpaid_count: number;
  };
  months: AnnualMonthEntry[];
  email_reports: EmailReportRecord[];
};

export type Dashboard = {
  all_bills: Bill[];
  overview: {
    paid_cents: number;
    pending_cents: number;
    overdue_cents: number;
    receipts: number;
    paid_count: number;
    pending_count: number;
    overdue_count: number;
    previous_month: string;
    previous_cents: number | null;
    change_cents: number | null;
    previous_unpaid_count?: number;
    previous_unpaid_cents?: number;
    due_today_count?: number;
  };
  cash_summary: {
    delivered: number;
    spent: number;
    returned: number;
    balance_cents: number;
  };
  today: string;
  month: string;
  bills: Bill[];
  totals: {
    total: number;
    monthPaid: number;
    pending: number;
    week: number;
    paid: number;
    undefined: number;
    weekUndefined: number;
  };
  upcoming: Bill[];
  due_today?: Bill[];
  notifications: Bill[];
  activity: Activity[];
  settings: Omit<Settings, "payment">;
};
export type Attempt = {
  id: string;
  bill_id: number;
  amount_cents: number;
  state: string;
  charge_id: string | null;
  created_at: string;
};

export type CashData = {
  payment_activity: CashPaymentActivity[];
  people: { id: number; name: string; active: number; balance_cents: number }[];
  balance_cents: number;
  reconciliation: { opening_cents: number; closing_cents: number };
  totals: { delivered: number; spent: number; returned: number };
  movements: {
    id: number;
    kind: "delivery" | "expense" | "return";
    holder_id: number;
    amount_cents: number;
    note: string;
    actor: string;
    created_at: string;
    bill_id?: number;
    payment_id?: number;
    movement_date?: string;
    payment_method?: string;
    balance_after_cents?: number;
  }[];
};
export type CashPaymentActivity = {
  id: number;
  bill_id: number;
  title: string;
  supplier: string;
  amount_cents: number;
  method: string;
  actor: string;
  payment_date: string;
  created_at: string;
  funding_source: "manager_funds" | "other_funds" | "unassigned";
  fund_spent_cents: number;
  holder: string | null;
  balance_after_cents: number | null;
  receipt_id: number | null;
  reconciled: boolean;
};

export type Loan = {
  id: number;
  title: string;
  supplier: string;
  supplier_id: number;
  principal_cents: number;
  total_cents: number;
  paid_cents: number;
  remaining_cents: number;
  installment_count: number;
  installment_cents: number;
  last_installment_cents: number;
  calculation_method?: string;
  total_interest_percent?: number;
  annual_interest_percent?: string;
  rate_convention?: string;
  monthly_rate?: string;
  first_due_date?: string;
  interest_total_cents?: number;
  disbursement_date?: string;
  double_months?: number[];
  paid_installments: number;
  overdue_installments: number;
  next_due_date: string | null;
  reference: string;
  notes: string;
  installments: Bill[];
};
export type LoanScheduleRow = {
  installment_number: number;
  due_date: string;
  is_double: boolean;
  opening_balance_cents: number;
  interest_cents: number;
  amortization_cents: number;
  amount_cents: number;
  closing_balance_cents: number;
};
export type LoanPreview = {
  calculation_method: string;
  principal_cents: number;
  annual_interest_percent: string;
  rate_convention: string;
  monthly_rate: string;
  first_due_date: string;
  interest_total_cents: number;
  total_cents: number;
  base_installment_cents: number;
  schedule: LoanScheduleRow[];
};

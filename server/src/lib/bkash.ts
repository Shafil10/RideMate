// bKash Tokenized Checkout client — sandbox only for now.
//
// bKash (and Nagad) don't offer a self-serve production integration: going live
// needs a registered merchant account (business registration + bank account +
// bKash's approval), which is a business process, not something this codebase can
// set up on its own. What bKash *does* offer for free, with no signup, is a public
// sandbox — real API, fake money — built against the exact request/response shapes
// in their developer docs (https://developer.bka.sh) and confirmed live against
// https://tokenized.sandbox.bka.sh while building this. The credentials below are
// bKash's own published sandbox test credentials (used throughout the BD developer
// community, not a secret) — see docs/REVENUE_MODEL.md for the full picture.
//
// Swapping in real production credentials later is a config change (the env vars
// below), not a rewrite — the flow (grant → create → execute) is identical.

interface BkashConfig {
  baseUrl: string;
  username: string;
  password: string;
  appKey: string;
  appSecret: string;
}

const SANDBOX_DEFAULTS: BkashConfig = {
  baseUrl: "https://tokenized.sandbox.bka.sh/v1.2.0-beta",
  username: "sandboxTokenizedUser02",
  password: "sandboxTokenizedUser02@12345",
  appKey: "4f6o0cjiki2rfm34kfdadl1eqq",
  appSecret: "2is7hdktrekvrbljjh44ll3d9l1dtjo4pasmjvs5vl5qr3fug4b",
};

function config(): BkashConfig {
  return {
    baseUrl: process.env.BKASH_BASE_URL || SANDBOX_DEFAULTS.baseUrl,
    username: process.env.BKASH_USERNAME || SANDBOX_DEFAULTS.username,
    password: process.env.BKASH_PASSWORD || SANDBOX_DEFAULTS.password,
    appKey: process.env.BKASH_APP_KEY || SANDBOX_DEFAULTS.appKey,
    appSecret: process.env.BKASH_APP_SECRET || SANDBOX_DEFAULTS.appSecret,
  };
}

export function isSandbox(): boolean {
  return config().baseUrl.includes("sandbox");
}

export class BkashError extends Error {}

// id_token is valid for ~1 hour (expires_in, seconds) — cached in-process rather
// than re-granted on every payment. A server restart just grants a fresh one.
let cached: { idToken: string; expiresAt: number } | null = null;

async function grantToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.idToken;

  const c = config();
  const res = await fetch(`${c.baseUrl}/tokenized/checkout/token/grant`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      username: c.username,
      password: c.password,
    },
    body: JSON.stringify({ app_key: c.appKey, app_secret: c.appSecret }),
  });
  const data = (await res.json().catch(() => null)) as { id_token?: string; expires_in?: number; statusMessage?: string } | null;
  if (!res.ok || !data?.id_token) {
    throw new BkashError(`bKash grant token failed: ${data?.statusMessage ?? res.status}`);
  }

  cached = { idToken: data.id_token, expiresAt: Date.now() + (Number(data.expires_in) || 3300) * 1000 };
  return cached.idToken;
}

export interface CreatePaymentResult {
  paymentID: string;
  bkashURL: string;
}

export async function createPayment(input: {
  amount: number;
  payerReference: string;
  merchantInvoiceNumber: string;
  callbackURL: string;
}): Promise<CreatePaymentResult> {
  const c = config();
  const token = await grantToken();
  const res = await fetch(`${c.baseUrl}/tokenized/checkout/create`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: token,
      "X-App-Key": c.appKey,
    },
    body: JSON.stringify({
      // "0011" — a one-off Checkout (URL) payment. (bKash's other mode, "0001",
      // registers a standing "agreement" for future charges — not what a one-time
      // service fee needs.)
      mode: "0011",
      payerReference: input.payerReference.slice(0, 255),
      callbackURL: input.callbackURL,
      amount: String(input.amount),
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: input.merchantInvoiceNumber.slice(0, 255),
    }),
  });
  const data = (await res.json().catch(() => null)) as
    | { statusCode?: string; bkashURL?: string; paymentID?: string; statusMessage?: string; errorMessage?: string }
    | null;
  if (!res.ok || data?.statusCode !== "0000" || !data?.bkashURL || !data?.paymentID) {
    throw new BkashError(`bKash create payment failed: ${data?.statusMessage ?? data?.errorMessage ?? res.status}`);
  }
  return { paymentID: data.paymentID, bkashURL: data.bkashURL };
}

export interface ExecutePaymentResult {
  status: "paid" | "failed";
  trxID: string | null;
  statusMessage: string;
}

// Called once the payer has been through the bKash-hosted checkout (PIN + OTP) and
// bKash has redirected back to our callback. This is the one call that actually
// confirms money moved — never trust the callback's own query params for that.
export async function executePayment(paymentID: string): Promise<ExecutePaymentResult> {
  const c = config();
  const token = await grantToken();
  const res = await fetch(`${c.baseUrl}/tokenized/checkout/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: token,
      "X-App-Key": c.appKey,
    },
    body: JSON.stringify({ paymentID }),
  });
  const data = (await res.json().catch(() => null)) as
    | { transactionStatus?: string; trxID?: string; statusMessage?: string; errorMessage?: string }
    | null;
  if (!res.ok || !data) throw new BkashError(`bKash execute payment failed: ${res.status}`);

  // "Completed" is the only transactionStatus that means money actually moved.
  if (data.transactionStatus === "Completed") {
    return { status: "paid", trxID: data.trxID ?? null, statusMessage: data.statusMessage ?? "Successful" };
  }
  return {
    status: "failed",
    trxID: null,
    statusMessage: data.statusMessage ?? data.errorMessage ?? "Payment wasn't completed.",
  };
}

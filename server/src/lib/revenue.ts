// RideMate's revenue model. See docs/REVENUE_MODEL.md for the full reasoning —
// this file just holds the one number that model depends on, so it isn't
// scattered across every place a fare gets shown.
//
// Short version: RideMate is a *cost-sharing carpool* between students, not a
// commercial taxi service — a driver's fare is them recovering petrol/wear money,
// not running a business, so RideMate never takes a cut of it. What RideMate
// charges for is the service it actually provides: matching, in-app chat, free
// calls, live trip tracking, and fare negotiation. That's a flat service fee,
// paid by the rider, on top of the fare, and it never touches the driver's payout.
export const SERVICE_FEE_BDT = 10;

import { useCallback, useEffect, useState } from "react";
import { fetchBookingPayment, type Payment } from "./api";

// The status of a single booking's RideMate service fee (never the ride fare —
// see server/src/lib/revenue.ts). Used to decide what a ride card shows: nothing
// yet, "unpaid", "pending verification", or "paid".
export function useBookingPayment(bookingId: string | null | undefined, token: string | null) {
  const [payment, setPayment] = useState<Payment | null | undefined>(undefined); // undefined = not loaded yet
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(() => {
    if (!bookingId || !token) return;
    fetchBookingPayment(bookingId, token)
      .then((data) => setPayment(data.payment))
      .catch(() => {
        // leave whatever we last had — a booked ride's card shouldn't break over this
      });
  }, [bookingId, token]);

  useEffect(() => {
    setPayment(undefined);
    load();
  }, [load, refreshKey]);

  return { payment, refresh: () => setRefreshKey((k) => k + 1) };
}

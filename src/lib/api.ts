import { Capacitor } from "@capacitor/core";

// On the web, "/api" relies on Vite's dev-server proxy (vite.config.ts) and only
// works when the frontend and backend are on the same origin — true in local dev,
// not true once the frontend is a static deploy (Vercel) talking to a separately
// hosted backend (Render). VITE_API_BASE_URL overrides it with the real backend
// URL for that case; unset in local dev, so "/api" + the proxy keeps working there.
//
// On native (Android), there's no dev-server proxy and no same-origin relationship
// at all, so it always needs an absolute URL. A release APK built for distribution
// sets VITE_API_BASE_URL to the deployed Render backend so it works on any network.
// If that's unset (local Capacitor dev/testing only), it falls back to the dev
// machine's LAN IP on port 4000 — "localhost" doesn't reach the dev machine from a
// real phone (only the emulator, via `adb reverse`), so VITE_API_HOST must be set
// in .env for that case, and changes per network.
const API_BASE = Capacitor.isNativePlatform()
  ? import.meta.env.VITE_API_BASE_URL || `http://${import.meta.env.VITE_API_HOST || "localhost"}:4000/api`
  : import.meta.env.VITE_API_BASE_URL || "/api";

export type RideStatus = "scheduled" | "in-progress" | "completed" | "cancelled";

export interface Ride {
  id: string;
  type: "shared-taxi" | "student-driver";
  origin: string;
  originLat: number | null;
  originLng: number | null;
  destination: string;
  destLat: number | null;
  destLng: number | null;
  university: string;
  departureTime: string;
  seatsTotal: number;
  seatsTaken: number;
  farePerSeat: number;
  driverId: string;
  driverName: string;
  // Only ever populated once you have a booking on this ride — never shown
  // while just browsing/searching, so it's null until myBooking is set.
  driverPhone: string | null;
  driverRating: {
    average: number;
    count: number;
    ridesCompleted: number;
    label: string | null;
    // Expert-system trust assessment (certainty factor in [-1, 1]).
    trust?: DriverTrust;
  } | null;
  driverVehicle: { make: string | null; model: string | null; color: string | null; plate: string | null; seats: number | null } | null;
  createdAt: string;
  status: RideStatus;
  startedAt: string | null;
  myBooking: {
    id: string;
    pickupPoint: string;
    pickupLat: number | null;
    pickupLng: number | null;
    dropoffPoint?: string | null;
    dropoffLat?: number | null;
    dropoffLng?: number | null;
    fare?: number | null;
  } | null;
  isFavorited: boolean;
}

export interface RideHistoryEntry {
  id: string;
  origin: string;
  destination: string;
  departureTime: string;
  type: "shared-taxi" | "student-driver";
  isDriver: boolean;
  counterparts: { userId: string; name: string; alreadyRated: boolean }[];
}

export interface NewRideInput {
  type: Ride["type"];
  origin: string;
  originLat?: number | null;
  originLng?: number | null;
  destination: string;
  destLat?: number | null;
  destLng?: number | null;
  university: string;
  departureTime: string;
  seatsTotal: number;
  farePerSeat: number;
}

// Dispatched when the server rejects a session that was actually sent (expired or
// revoked) — AuthContext listens and signs the user out, instead of every screen
// showing its own confusing "Invalid or expired session" error.
export const UNAUTHORIZED_EVENT = "ridemate:unauthorized";

async function request<T>(path: string, options?: RequestInit, token?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...options,
    });
  } catch {
    // fetch only rejects when the request never got an answer (offline, DNS, server down).
    throw new Error("Can't reach RideMate. Check your internet connection and try again.");
  }

  if (!res.ok) {
    if (res.status === 401 && token) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed with status ${res.status}`);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export function fetchRides(token?: string | null): Promise<{ rides: Ride[] }> {
  return request("/rides", undefined, token);
}

export function fetchRecommendedRides(token: string): Promise<{ rides: Ride[] }> {
  return request("/rides/recommended", undefined, token);
}

export function fetchNearbyRides(
  route: { originLat: number; originLng: number; destLat: number; destLng: number; university?: string; desiredTime?: string },
  token: string,
): Promise<{ rides: Ride[] }> {
  const qs = new URLSearchParams({
    originLat: String(route.originLat),
    originLng: String(route.originLng),
    destLat: String(route.destLat),
    destLng: String(route.destLng),
    ...(route.university ? { university: route.university } : {}),
    ...(route.desiredTime ? { desiredTime: route.desiredTime } : {}),
  });
  return request(`/rides/nearby?${qs.toString()}`, undefined, token);
}

export interface RideBooking {
  id: string;
  riderId: string;
  riderName: string;
  riderEmail: string;
  riderUniversity: string;
  riderPhone: string | null;
  pickupPoint: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffPoint: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  fare: number;
}

export interface DriverRide extends Ride {
  bookings: RideBooking[];
}

export function fetchMyOfferedRides(token: string): Promise<{ rides: DriverRide[] }> {
  return request("/rides/mine", undefined, token);
}

export function fetchRideHistory(token: string): Promise<{ history: RideHistoryEntry[] }> {
  return request("/rides/history", undefined, token);
}

export interface PickupSuggestion {
  pickupPoint: string;
  count: number;
  lat: number | null;
  lng: number | null;
}

export function fetchPickupSuggestions(token: string): Promise<{ suggestions: PickupSuggestion[] }> {
  return request("/rides/pickup-suggestions", undefined, token);
}

export interface RecurringPattern {
  origin: string;
  destination: string;
  university: string;
  count: number;
  typicalHour: number;
}

export function fetchRecurringPatterns(token: string): Promise<{ patterns: RecurringPattern[] }> {
  return request("/rides/recurring", undefined, token);
}

export interface FrequentPlace {
  label: string;
  count: number;
  lat: number | null;
  lng: number | null;
}

export function fetchFrequentPlaces(token: string): Promise<{ places: FrequentPlace[] }> {
  return request("/rides/frequent-places", undefined, token);
}

export interface GeocodeResult {
  label: string;
  lat: number;
  lng: number;
}

export function searchPlaces(query: string): Promise<{ results: GeocodeResult[] }> {
  return request(`/geocode/search?q=${encodeURIComponent(query)}`);
}

export function reverseGeocode(lat: number, lng: number): Promise<{ label: string | null }> {
  return request(`/geocode/reverse?lat=${lat}&lng=${lng}`);
}

export function submitRating(
  rideId: string,
  ratedUserId: string,
  score: number,
  comment: string | undefined,
  token: string,
): Promise<{ rating: unknown }> {
  return request(
    `/rides/${rideId}/ratings`,
    { method: "POST", body: JSON.stringify({ ratedUserId, score, comment }) },
    token,
  );
}

export function createRide(input: NewRideInput, token: string): Promise<{ ride: Ride }> {
  return request("/rides", { method: "POST", body: JSON.stringify(input) }, token);
}

export interface JoinRideInput {
  pickupPoint: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffPoint?: string | null;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
}

export function joinRide(id: string, input: JoinRideInput, token: string): Promise<{ ride: Ride }> {
  return request(`/rides/${id}/join`, { method: "POST", body: JSON.stringify(input) }, token);
}

export function cancelBooking(id: string, token: string): Promise<{ ride: Ride; cancellationFee: number }> {
  return request(`/rides/${id}/cancel`, { method: "POST" }, token);
}

export function toggleFavorite(id: string, token: string): Promise<{ isFavorited: boolean }> {
  return request(`/rides/${id}/favorite`, { method: "POST" }, token);
}

export interface RideRequestParticipant {
  id: string;
  riderId: string;
  riderName: string;
  pickupPoint: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffPoint: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
}

export interface RideRequest {
  id: string;
  origin: string;
  originLat: number | null;
  originLng: number | null;
  destination: string;
  destLat: number | null;
  destLng: number | null;
  university: string;
  desiredTime: string;
  status: "open" | "fulfilled" | "cancelled";
  createdAt: string;
  initiatorId: string;
  initiatorName: string;
  fulfilledByRideId: string | null;
  seatsNeeded: number;
  maxParticipants: number;
  participants: RideRequestParticipant[];
}

export interface NewRideRequestInput {
  origin: string;
  originLat?: number | null;
  originLng?: number | null;
  destination: string;
  destLat?: number | null;
  destLng?: number | null;
  university: string;
  desiredTime: string;
  pickupPoint: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffPoint: string;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
}

export function createRideRequest(input: NewRideRequestInput, token: string): Promise<{ request: RideRequest }> {
  return request("/ride-requests", { method: "POST", body: JSON.stringify(input) }, token);
}

export function fetchRideRequests(university?: string): Promise<{ requests: RideRequest[] }> {
  const qs = university ? `?university=${encodeURIComponent(university)}` : "";
  return request(`/ride-requests${qs}`);
}

export function fetchMyRideRequests(token: string): Promise<{ requests: RideRequest[] }> {
  return request("/ride-requests/mine", undefined, token);
}

export function fetchNearbyRideRequests(
  route: { originLat: number; originLng: number; destLat: number; destLng: number; university?: string },
  token: string,
): Promise<{ requests: RideRequest[] }> {
  const qs = new URLSearchParams({
    originLat: String(route.originLat),
    originLng: String(route.originLng),
    destLat: String(route.destLat),
    destLng: String(route.destLng),
    ...(route.university ? { university: route.university } : {}),
  });
  return request(`/ride-requests/nearby?${qs.toString()}`, undefined, token);
}

export function fetchJoinablePoolRequests(
  route: { originLat: number; originLng: number; destLat: number; destLng: number; university?: string },
  token: string,
): Promise<{ requests: RideRequest[] }> {
  const qs = new URLSearchParams({
    originLat: String(route.originLat),
    originLng: String(route.originLng),
    destLat: String(route.destLat),
    destLng: String(route.destLng),
    ...(route.university ? { university: route.university } : {}),
  });
  return request(`/ride-requests/joinable?${qs.toString()}`, undefined, token);
}

export interface JoinRideRequestInput {
  pickupPoint: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffPoint: string;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
}

export function joinRideRequest(
  id: string,
  input: JoinRideRequestInput,
  token: string,
): Promise<{ request: RideRequest }> {
  return request(`/ride-requests/${id}/join`, { method: "POST", body: JSON.stringify(input) }, token);
}

export function fulfillRideRequest(
  id: string,
  input: { rideId?: string; type?: Ride["type"]; seatsTotal?: number; farePerSeat?: number },
  token: string,
): Promise<{ request: RideRequest; rideId: string }> {
  return request(`/ride-requests/${id}/fulfill`, { method: "POST", body: JSON.stringify(input) }, token);
}

export function cancelRideRequest(id: string, token: string): Promise<{ request: RideRequest }> {
  return request(`/ride-requests/${id}/cancel`, { method: "POST" }, token);
}

export function sendChatMessage(
  message: string,
  sessionId: string,
  token?: string | null,
): Promise<{ reply: string; topicId: string }> {
  return request("/chatbot/message", { method: "POST", body: JSON.stringify({ message, sessionId }) }, token);
}

export type UserRole = "passenger" | "driver";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  university: string;
  defaultRole: UserRole;
  phoneNumber: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleColor: string | null;
  vehiclePlate: string | null;
  vehicleSeats: number | null;
}

export interface VehicleInput {
  make: string;
  model: string;
  color: string;
  plate: string;
  seats: number;
}

export function login(email: string, password: string): Promise<{ token: string; user: AuthUser }> {
  return request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function startSignup(input: {
  name: string;
  email: string;
  password: string;
  phoneNumber: string;
  defaultRole: UserRole;
  vehicle?: VehicleInput;
}): Promise<{ message: string; email: string }> {
  return request("/auth/signup/start", { method: "POST", body: JSON.stringify(input) });
}

export function verifySignup(email: string, code: string): Promise<{ token: string; user: AuthUser }> {
  return request("/auth/signup/verify", { method: "POST", body: JSON.stringify({ email, code }) });
}

export function startPasswordReset(email: string): Promise<{ message: string; email: string }> {
  return request("/auth/reset-password/start", { method: "POST", body: JSON.stringify({ email }) });
}

export function verifyPasswordReset(
  email: string,
  code: string,
  newPassword: string,
): Promise<{ token: string; user: AuthUser }> {
  return request("/auth/reset-password/verify", {
    method: "POST",
    body: JSON.stringify({ email, code, newPassword }),
  });
}

export function updateDefaultRole(defaultRole: UserRole, token: string): Promise<{ user: AuthUser }> {
  return request("/auth/me", { method: "PATCH", body: JSON.stringify({ defaultRole }) }, token);
}

export function updateVehicle(vehicle: VehicleInput, token: string): Promise<{ user: AuthUser }> {
  return request("/auth/vehicle", { method: "PATCH", body: JSON.stringify({ vehicle }) }, token);
}

export const hasVehicle = (u: Pick<AuthUser, "vehiclePlate" | "vehicleSeats">) => Boolean(u.vehiclePlate && u.vehicleSeats);

export function updateProfile(
  input: { name?: string; phoneNumber?: string; email?: string },
  token: string,
): Promise<{ token: string; user: AuthUser }> {
  return request("/auth/profile", { method: "PATCH", body: JSON.stringify(input) }, token);
}

export function deleteAccount(password: string, token: string): Promise<{ message: string }> {
  return request("/auth/me", { method: "DELETE", body: JSON.stringify({ password }) }, token);
}

export interface ChatMessage {
  id: string;
  body: string;
  senderId: string;
  isMine: boolean;
  createdAt: string;
  // Set once the recipient has opened the thread — drives the "Seen" receipt.
  readAt: string | null;
}

export interface ChatPeer {
  id: string;
  name: string;
  phoneNumber: string | null;
}

export interface ChatThread {
  other: ChatPeer;
  ride: { origin: string; destination: string; departureTime: string };
  messages: ChatMessage[];
}

export function fetchThread(rideId: string, otherUserId: string, token: string): Promise<ChatThread> {
  return request(`/messages/${rideId}/${otherUserId}`, undefined, token);
}

export function sendMessage(
  rideId: string,
  otherUserId: string,
  body: string,
  token: string,
): Promise<{ message: ChatMessage }> {
  return request(`/messages/${rideId}/${otherUserId}`, { method: "POST", body: JSON.stringify({ body }) }, token);
}

export interface Conversation {
  rideId: string;
  otherUser: ChatPeer;
  ride: { origin: string; destination: string; departureTime: string };
  lastMessage: { body: string; createdAt: string; isMine: boolean } | null;
  unreadCount: number;
}

export function fetchConversations(token: string): Promise<{ conversations: Conversation[]; unreadTotal: number }> {
  return request("/messages/conversations", undefined, token);
}

export type CallStatus = "ringing" | "active" | "declined" | "cancelled" | "missed" | "ended";

export interface IncomingCall {
  id: string;
  rideId: string;
  callerId: string;
  callerName: string;
  offer: string;
}

export function fetchIceServers(token: string): Promise<{ iceServers: RTCIceServer[] }> {
  return request("/calls/ice", undefined, token);
}

export function startCallRequest(
  rideId: string,
  calleeId: string,
  offer: string,
  token: string,
): Promise<{ call: { id: string; status: CallStatus } }> {
  return request("/calls", { method: "POST", body: JSON.stringify({ rideId, calleeId, offer }) }, token);
}

export function fetchIncomingCall(token: string): Promise<{ call: IncomingCall | null }> {
  return request("/calls/incoming", undefined, token);
}

export function fetchCall(
  id: string,
  token: string,
): Promise<{ call: { id: string; status: CallStatus; answer: string | null } }> {
  return request(`/calls/${id}`, undefined, token);
}

export function answerCallRequest(id: string, answer: string, token: string): Promise<{ call: { id: string; status: CallStatus } }> {
  return request(`/calls/${id}/answer`, { method: "POST", body: JSON.stringify({ answer }) }, token);
}

export function declineCallRequest(id: string, token: string): Promise<{ call: { id: string; status: CallStatus } }> {
  return request(`/calls/${id}/decline`, { method: "POST" }, token);
}

export function endCallRequest(id: string, token: string): Promise<{ call: { id: string; status: CallStatus } }> {
  return request(`/calls/${id}/end`, { method: "POST" }, token);
}

export interface Stat {
  value: string;
  label: string;
}

export function fetchStats(): Promise<{ stats: Stat[] }> {
  return request("/content/stats");
}

export function fetchUniversities(): Promise<{ universities: string[] }> {
  return request("/content/universities");
}

export interface Testimonial {
  name: string;
  text: string;
}

export function fetchTestimonials(): Promise<{ testimonials: Testimonial[] }> {
  return request("/content/testimonials");
}

// ---- Live trips ------------------------------------------------------------

export interface TripStop {
  bookingId: string;
  riderId: string;
  riderName: string;
  riderPhone: string | null;
  pickupPoint: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffPoint: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
}

export interface TripTrack {
  ride: {
    id: string;
    status: RideStatus;
    origin: string;
    originLat: number | null;
    originLng: number | null;
    destination: string;
    destLat: number | null;
    destLng: number | null;
    departureTime: string;
    startedAt: string | null;
    endedAt: string | null;
  };
  driver: {
    id: string;
    name: string;
    phoneNumber: string | null;
    vehicle: { make: string | null; model: string | null; color: string | null; plate: string | null };
  };
  location: { lat: number; lng: number; heading: number | null; speedKmh: number | null; updatedAt: string } | null;
  stops: TripStop[];
}

export function fetchTrip(rideId: string, token: string): Promise<TripTrack> {
  return request(`/trips/${rideId}/track`, undefined, token);
}

export function startTrip(rideId: string, token: string): Promise<{ status: RideStatus }> {
  return request(`/trips/${rideId}/start`, { method: "POST" }, token);
}

export function endTrip(rideId: string, token: string): Promise<{ status: RideStatus }> {
  return request(`/trips/${rideId}/end`, { method: "POST" }, token);
}

export function cancelRideAsDriver(rideId: string, token: string): Promise<{ status: RideStatus }> {
  return request(`/trips/${rideId}/cancel`, { method: "POST" }, token);
}

export function postDriverLocation(
  rideId: string,
  position: { lat: number; lng: number; heading?: number | null; speedKmh?: number | null },
  token: string,
): Promise<void> {
  return request(`/trips/${rideId}/location`, { method: "POST", body: JSON.stringify(position) }, token);
}

// ---- Fare offers -----------------------------------------------------------

export type OfferStatus = "pending" | "countered" | "accepted" | "declined" | "withdrawn";

export interface FareOffer {
  id: string;
  rideId: string;
  status: OfferStatus;
  amount: number;
  counterAmount: number | null;
  listedFare: number;
  pickupPoint: string;
  dropoffPoint: string | null;
  createdAt: string;
  updatedAt: string;
  rider: { id: string; name: string; university: string };
  ride: { origin: string; destination: string; departureTime: string; driverId: string; driverName: string; farePerSeat: number };
}

export interface NewOfferInput {
  rideId: string;
  amount: number;
  pickupPoint: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffPoint?: string | null;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
}

export function createOffer(input: NewOfferInput, token: string): Promise<{ offer: FareOffer }> {
  return request("/offers", { method: "POST", body: JSON.stringify(input) }, token);
}

export function fetchMyOffers(token: string): Promise<{ offers: FareOffer[] }> {
  return request("/offers/mine", undefined, token);
}

export function fetchIncomingOffers(token: string): Promise<{ offers: FareOffer[] }> {
  return request("/offers/incoming", undefined, token);
}

export function acceptOffer(id: string, token: string): Promise<{ offer: FareOffer; fare: number }> {
  return request(`/offers/${id}/accept`, { method: "POST" }, token);
}

export function declineOffer(id: string, token: string): Promise<{ offer: FareOffer }> {
  return request(`/offers/${id}/decline`, { method: "POST" }, token);
}

export function counterOffer(id: string, amount: number, token: string): Promise<{ offer: FareOffer }> {
  return request(`/offers/${id}/counter`, { method: "POST", body: JSON.stringify({ amount }) }, token);
}

export function withdrawOffer(id: string, token: string): Promise<{ offer: FareOffer }> {
  return request(`/offers/${id}/withdraw`, { method: "POST" }, token);
}

// ---- Push ------------------------------------------------------------------

export function registerPushToken(deviceToken: string, token: string): Promise<void> {
  return request("/push/register", { method: "POST", body: JSON.stringify({ token: deviceToken }) }, token);
}

export function unregisterPushToken(deviceToken: string, token: string): Promise<void> {
  return request("/push/unregister", { method: "POST", body: JSON.stringify({ token: deviceToken }) }, token);
}

// ---- Payments (RideMate's own service fee — never the ride fare) ----------

export type PaymentMethod = "bkash_sandbox" | "manual_bkash" | "manual_nagad";
export type PaymentStatus = "pending" | "paid" | "failed" | "cancelled";

export interface Payment {
  id: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  reference: string | null;
  trxId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface PaymentConfig {
  serviceFeeBdt: number;
  sandbox: boolean;
  bkashCollectionNumber: string | null;
  nagadCollectionNumber: string | null;
}

export function fetchPaymentConfig(token: string): Promise<PaymentConfig> {
  return request("/payments/config", undefined, token);
}

export function fetchBookingPayment(bookingId: string, token: string): Promise<{ payment: Payment | null; amount: number }> {
  return request(`/payments/booking/${bookingId}`, undefined, token);
}

export function startBkashPayment(bookingId: string, token: string): Promise<{ bkashURL: string; sandbox: boolean }> {
  return request(`/payments/${bookingId}/bkash`, { method: "POST" }, token);
}

export function submitManualPayment(
  bookingId: string,
  input: { method: "manual_bkash" | "manual_nagad"; reference: string },
  token: string,
): Promise<{ payment: Payment }> {
  return request(`/payments/${bookingId}/manual`, { method: "POST", body: JSON.stringify(input) }, token);
}

// ---- AI journey & ride insights ----------------------------------------------

export interface JourneyPointInput {
  lat: number;
  lng: number;
  label?: string;
}

export interface JourneyRoute {
  // [lat, lng] pairs along the real road route.
  coordinates: [number, number][];
  distanceKm: number;
  // Traffic-adjusted estimate for the departure time; freeFlowMin is empty roads.
  durationMin: number;
  freeFlowMin: number;
  traffic: "light" | "moderate" | "heavy";
  source: "osrm" | "straight-line";
}

export interface JourneyLandmark {
  id: string;
  name: string;
  hint: string;
  lat: number;
  lng: number;
  kmFromStart: number;
  minutesFromStart: number;
}

export interface JourneyRoad {
  name: string;
  kmFromStart: number;
  lengthKm: number;
  lat: number;
  lng: number;
}

export interface JourneyGuide {
  route: JourneyRoute;
  roads: JourneyRoad[];
  landmarks: JourneyLandmark[];
  summary: string;
  tips: { departure: string; meetingPoint: string; safety: string };
  aiPowered: boolean;
}

export function fetchJourneyRoute(
  input: { origin: JourneyPointInput; destination: JourneyPointInput; departureTime?: string },
  token: string,
): Promise<{ route: JourneyRoute }> {
  return request("/ai/route", { method: "POST", body: JSON.stringify(input) }, token);
}

export function fetchJourneyGuide(
  input: { origin: JourneyPointInput; destination: JourneyPointInput; departureTime?: string },
  token: string,
): Promise<{ guide: JourneyGuide }> {
  return request("/ai/journey", { method: "POST", body: JSON.stringify(input) }, token);
}

export interface RideInsight {
  rideId: string;
  score: number;
  reason: string;
  tags: string[];
}

export function fetchRideInsights(
  input: { rideIds: string[]; origin: JourneyPointInput; destination: JourneyPointInput; desiredTime?: string },
  token: string,
): Promise<{ insights: RideInsight[] }> {
  return request("/ai/ride-insights", { method: "POST", body: JSON.stringify(input) }, token);
}

export interface DriverTrust {
  level: "high" | "good" | "unknown" | "caution";
  certainty: number;
  completionChance: number;
  reasons: string[];
}

export interface StopPlanStop {
  bookingId: string;
  riderName: string;
  kind: "pickup" | "dropoff";
  label: string;
  lat: number;
  lng: number;
}

export interface StopPlan {
  stops: StopPlanStop[];
  totalKm: number;
  bookingOrderKm: number;
  savedKm: number;
  solvedBy: "UCS" | "GA";
  comparison: { algorithm: "UCS" | "BFS" | "DFS" | "IDS" | "GA"; km: number; nodesExpanded: number; optimal: boolean }[];
}

export function fetchStopPlan(rideId: string, token: string): Promise<{ plan: StopPlan | null }> {
  return request(`/ai/stop-plan/${encodeURIComponent(rideId)}`, undefined, token);
}

export interface NextTripPrediction {
  destination: string;
  confidence: number;
  path: string[];
  trainedOn: number;
  lat: number;
  lng: number;
}

export function fetchNextTrip(token: string): Promise<{ prediction: NextTripPrediction | null }> {
  return request("/ai/next-trip", undefined, token);
}

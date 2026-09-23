// Window events used to nudge one part of the app from another without threading
// props through the whole tree.

// "Check for an incoming call right now" — fired when a call notification is
// tapped, so the ring screen appears immediately instead of after the next poll.
export const CHECK_CALLS_EVENT = "ridemate:check-calls";

// Must come first: patches Express 4 so an error thrown (or a promise rejected) inside
// an async route handler reaches the error middleware below instead of becoming an
// unhandled rejection — which, on modern Node, takes the whole server down.
import "express-async-errors";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import cors from "cors";
import ridesRouter from "./routes/rides.js";
import chatbotRouter from "./routes/chatbot.js";
import authRouter from "./routes/auth.js";
import contentRouter from "./routes/content.js";
import geocodeRouter from "./routes/geocode.js";
import rideRequestsRouter from "./routes/rideRequests.js";
import messagesRouter from "./routes/messages.js";
import callsRouter from "./routes/calls.js";
import tripsRouter from "./routes/trips.js";
import offersRouter from "./routes/offers.js";
import pushRouter from "./routes/push.js";
import paymentsRouter from "./routes/payments.js";
import aiRouter from "./routes/ai.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "100kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/rides", ridesRouter);
app.use("/api/chatbot", chatbotRouter);
app.use("/api/auth", authRouter);
app.use("/api/content", contentRouter);
app.use("/api/geocode", geocodeRouter);
app.use("/api/ride-requests", rideRequestsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/calls", callsRouter);
app.use("/api/trips", tripsRouter);
app.use("/api/offers", offersRouter);
app.use("/api/push", pushRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/ai", aiRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found." });
});

// Anything that slipped past a route's own handling. Body-parser errors (malformed
// JSON, oversized body) carry a 4xx status of their own; everything else is a 500
// whose details stay in the server log rather than going to the client.
app.use((err: Error & { status?: number; statusCode?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? err.statusCode ?? 500;
  if (status >= 500) {
    console.error("[api] unhandled error:", err);
    return res.status(500).json({ error: "Something went wrong on our side. Please try again." });
  }
  res.status(status).json({ error: status === 413 ? "That request is too large." : "The request couldn't be understood." });
});

export default app;

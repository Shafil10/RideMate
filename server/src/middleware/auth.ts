import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

// A hard-coded fallback secret is fine for local dev and tests, but on a real
// deployment it would let anyone who reads this file mint valid sessions — so there
// the server refuses to start without a real one.
const isDeployed = process.env.NODE_ENV === "production" || !!process.env.RENDER;
if (!process.env.JWT_SECRET && isDeployed) {
  throw new Error("JWT_SECRET must be set in production.");
}
const JWT_SECRET = process.env.JWT_SECRET ?? "ridemate-dev-secret-change-in-production";

export interface AuthPayload {
  sub: string;
  name: string;
  email: string;
  university: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Authentication required." });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET) as AuthPayload;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session." });
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;

  if (token) {
    try {
      req.user = jwt.verify(token, JWT_SECRET) as AuthPayload;
    } catch {
      // ignore invalid token for optional auth — request proceeds unauthenticated
    }
  }

  next();
}

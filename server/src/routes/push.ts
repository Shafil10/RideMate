import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

const MAX_TOKEN_LENGTH = 4096;

// The app registers its FCM token after login. Tokens are unique per install, so if
// the same phone logs into a different account the row simply moves to that user —
// otherwise the previous account would keep getting this phone's notifications.
router.post("/register", requireAuth, async (req, res) => {
  const { token, platform } = req.body ?? {};
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) {
    return res.status(400).json({ error: "A device token is required." });
  }

  await prisma.deviceToken.upsert({
    where: { token },
    create: { token, userId: req.user!.sub, platform: platform === "ios" ? "ios" : "android" },
    update: { userId: req.user!.sub },
  });
  res.status(204).end();
});

// Called on logout so a signed-out phone stops receiving that account's notifications.
router.post("/unregister", requireAuth, async (req, res) => {
  const { token } = req.body ?? {};
  if (typeof token === "string" && token) {
    await prisma.deviceToken.deleteMany({ where: { token, userId: req.user!.sub } });
  }
  res.status(204).end();
});

export default router;

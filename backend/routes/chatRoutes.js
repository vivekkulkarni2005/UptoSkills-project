const express = require("express");
const router = express.Router();
const chatController = require("../controllers/chatController");
const { createRateLimiter } = require("../middleware/rateLimit");

// Public on purpose (the landing page chatbot), so it is rate limited: every call costs a Gemini request.
const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 15,
  message: "You are sending messages too quickly. Please wait a moment.",
});

router.post("/", chatLimiter, chatController.handleChat);

module.exports = router;

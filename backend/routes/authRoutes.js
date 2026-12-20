const express = require("express");
const router = express.Router();
const {
  register,
  login,
  googleLogin,
  logout,
  forgotPassword,
  resetPassword,
  me,
  changePassword,
  deleteAccount,
  sendOtp,
  verifyOtp,
} = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");
const validate = require("../middleware/validate");
const { createRateLimiter } = require("../middleware/rateLimit");
const {
  forgotPasswordSchema,
  loginSchema,
  otpEmailSchema,
  registerSchema,
  resetPasswordSchema,
  verifyOtpSchema,
  changePasswordSchema,
} = require("../validations/authValidation");

// Brute-force / abuse protection. Each limiter has its own counters (per IP).
const minutes = (n) => n * 60 * 1000;
const loginLimiter = createRateLimiter({ windowMs: minutes(15), max: 10, message: "Too many login attempts. Please try again in a few minutes." });
const registerLimiter = createRateLimiter({ windowMs: minutes(60), max: 10, message: "Too many sign-up attempts. Please try again later." });
const recoveryLimiter = createRateLimiter({ windowMs: minutes(15), max: 5, message: "Too many requests. Please try again in a few minutes." });
const otpLimiter = createRateLimiter({ windowMs: minutes(15), max: 10, message: "Too many OTP requests. Please try again in a few minutes." });

router.post("/register", registerLimiter, validate(registerSchema), register);
router.post("/login", loginLimiter, validate(loginSchema), login);
router.post("/google", loginLimiter, googleLogin);
// Logout must remain callable when the cookie is missing or expired so the
// browser can always clear stale authentication state.
router.post("/logout", logout);
router.post("/forgot-password", recoveryLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post("/reset-password", recoveryLimiter, validate(resetPasswordSchema), resetPassword);
router.post("/change-password", protect, validate(changePasswordSchema), changePassword);
router.delete("/me", protect, deleteAccount);
router.post("/delete-account", protect, deleteAccount);
router.get("/me", protect, me);
router.post("/send-otp", otpLimiter, validate(otpEmailSchema), sendOtp);
router.post("/verify-otp", otpLimiter, validate(verifyOtpSchema), verifyOtp);

module.exports = router;

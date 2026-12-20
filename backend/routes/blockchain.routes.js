const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/blockchainController");
const { protect } = require("../middleware/authMiddleware");
const tenantScope = require("../middleware/tenant");

// The controller reads req.user / req.orgId, so every route needs a signed-in user in an organization.
router.use(protect, tenantScope);

router.get("/", ctrl.list);
router.post("/store", ctrl.storeOnChain);
router.get("/fetch/:id", ctrl.fetchFromChain);
router.get("/transactions", ctrl.getTransactions);
router.get("/transaction/:txHash", ctrl.getTransactionByHash);
router.get("/stats", ctrl.getStats);

module.exports = router;

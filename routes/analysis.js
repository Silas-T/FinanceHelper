const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { hasErrors, sendValidationErrors } = require('../middleware/validate');
const { transactionPeriod } = require('../middleware/transactionPeriod');
const { summariseTransactions } = require('../services/analysis');
const { transactionsInPeriod } = require('../services/transactions');

const router = express.Router();
router.use(requireAuth);

router.get('/summary', async (req, res, next) => {
  try {
    const { from, to, errors } = transactionPeriod(req.query);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const period = { from, to };
    res.json(await summariseTransactions(transactionsInPeriod(req.userId, period), period));
  } catch (error) {
    next(error);
  }
});

module.exports = router;

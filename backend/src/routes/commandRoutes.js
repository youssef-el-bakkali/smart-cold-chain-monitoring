
const express = require('express');

const {
  sendCommand,
  getCommands,
} = require('../controllers/commandController');

const {
  protect,
  authorize,
} = require('../middleware/authMiddleware');

const router = express.Router();

router.use(protect);
// USER : limité à ses appareils (vérifié dans le contrôleur)
router.use(authorize('ADMIN', 'USER'));

router.get('/', getCommands);
router.post('/', sendCommand);

module.exports = router;

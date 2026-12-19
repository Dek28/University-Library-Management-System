const express = require('express');
const controller = require('../../controllers/ai.controller');
const validate = require('../../middleware/validate');
const { authenticate } = require('../../middleware/auth');
const { aiLimiter } = require('../../middleware/security');
const { chatBody } = require('../../validators/ai.validator');

const router = express.Router();
router.use(authenticate);

router.get('/status', controller.status);
router.post('/chat', aiLimiter, validate({ body: chatBody }), controller.chat);

module.exports = router;

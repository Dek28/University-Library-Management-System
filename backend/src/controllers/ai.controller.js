const catchAsync = require('../utils/catchAsync');
const { ok } = require('../utils/response');
const aiService = require('../services/ai.service');

const status = (req, res) => ok(res, { message: 'Assistant status', data: { enabled: aiService.isEnabled() } });

const chat = catchAsync(async (req, res) =>
  ok(res, {
    message: 'Assistant reply',
    data: await aiService.chat(req.body.messages, { user: req.user, permissions: req.permissions }),
  }));

module.exports = { status, chat };

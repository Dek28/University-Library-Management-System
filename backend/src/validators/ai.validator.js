const { z } = require('./common.validator');

const chatBody = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    text: z.string().trim().min(1).max(4000),
  }))
    .min(1)
    // A short history keeps each request small and cheap.
    .max(10)
    .refine((list) => list[list.length - 1]?.role === 'user', 'The last message must be from the user')
    .refine((list) => (list[list.length - 1]?.text.length || 0) <= 1000, 'Please keep your question under 1000 characters'),
});

module.exports = { chatBody };

const dayjs = require('dayjs');
const {
  api, as, app, ensureRoles, ensureSettings, createAndSignIn,
  createResource, resetDatabase, models,
} = require('../helpers');
const request = require('supertest');
const env = require('../../src/config/env');

const { Loan } = models;

/** Fake Gemini replies. No test ever calls the real service. */
const reply = (parts) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts } }] }) });
const text = (value) => reply([{ text: value }]);
const toolCall = (name, args = {}) => reply([{ functionCall: { id: 'call-1', name, args }, thoughtSignature: 'sig' }]);

const sentBody = (fetchMock, index) => JSON.parse(fetchMock.mock.calls[index][1].body);
const toolResult = (fetchMock) => sentBody(fetchMock, 1).contents.at(-1).parts[0].functionResponse.response;
const ask = (token, question = 'Hello') =>
  as(token).post('/ai/chat', { messages: [{ role: 'user', text: question }] });

describe('AI library assistant', () => {
  let student;
  let other;
  let fetchMock;

  beforeAll(async () => {
    await resetDatabase();
    await ensureRoles();
    await ensureSettings();
    // The catalogue search needs its text index, which is built in the background.
    await models.Resource.init();
    student = await createAndSignIn('student', { registrationNumber: 'REG/AI/0001' });
    other = await createAndSignIn('student', { registrationNumber: 'REG/AI/0002' });

    for (const [owner, title] of [[student, 'Things Fall Apart'], [other, 'Secret Other Loan']]) {
      // eslint-disable-next-line no-await-in-loop
      const { resource, copies } = await createResource({ title });
      // eslint-disable-next-line no-await-in-loop
      await Loan.create({
        transactionId: `AI-${resource.id}`,
        user: owner.user.id,
        resource: resource._id,
        copy: copies[0]._id,
        issuedBy: owner.user.id,
        dueDate: dayjs().add(7, 'day').toDate(),
      });
    }
  });

  afterAll(resetDatabase);

  beforeEach(() => {
    env.ai.apiKey = 'test-key';
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    env.ai.apiKey = '';
    jest.restoreAllMocks();
  });

  it('requires a signed-in user', async () => {
    const res = await request(app).post(api('/ai/chat')).send({ messages: [{ role: 'user', text: 'Hi' }] });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stays off without a key', async () => {
    env.ai.apiKey = '';
    const status = await as(student.token).get('/ai/status');
    expect(status.body.data).toEqual({ enabled: false });
    expect((await ask(student.token)).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('searches the real catalogue and returns the answer', async () => {
    fetchMock
      .mockResolvedValueOnce(toolCall('search_catalogue', { query: 'Things Fall Apart' }))
      .mockResolvedValueOnce(text('It is on loan.'));

    const res = await ask(student.token, 'Is Things Fall Apart available?');

    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('It is on loan.');
    expect(toolResult(fetchMock).results[0].title).toBe('Things Fall Apart');
    // The model turn goes back untouched, signature included.
    expect(sentBody(fetchMock, 1).contents.at(-2).parts[0].thoughtSignature).toBe('sig');
    expect(fetchMock.mock.calls[0][0]).not.toContain('test-key');
  });

  it('only ever returns the signed-in user\'s loans', async () => {
    fetchMock
      // Even if the model asks for someone else, the argument is ignored.
      .mockResolvedValueOnce(toolCall('get_my_loans', { user: String(other.user.id) }))
      .mockResolvedValueOnce(text('Done'));

    await ask(student.token, 'What have I borrowed?');

    expect(toolResult(fetchMock).loans.map((l) => l.title)).toEqual(['Things Fall Apart']);
  });

  it.each(['get_my_fines', 'get_library_hours'])('runs %s', async (name) => {
    fetchMock.mockResolvedValueOnce(toolCall(name)).mockResolvedValueOnce(text('Done'));
    expect((await ask(student.token)).status).toBe(200);
    expect(toolResult(fetchMock).error).toBeUndefined();
  });

  it('refuses a tool that does not exist', async () => {
    fetchMock.mockResolvedValueOnce(toolCall('delete_everything')).mockResolvedValueOnce(text('Done'));
    await ask(student.token);
    expect(toolResult(fetchMock).error).toBeDefined();
  });

  it('stops a tool loop that never ends', async () => {
    fetchMock.mockImplementation(async () => toolCall('get_library_hours'));
    const res = await ask(student.token);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('reports a provider failure without leaking details', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => 'API key not valid' });
    const res = await ask(student.token);
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body.message)).not.toContain('API key');
  });

  it('rejects an over-long question', async () => {
    expect((await ask(student.token, 'x'.repeat(1001))).status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

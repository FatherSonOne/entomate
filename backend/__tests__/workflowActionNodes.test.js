const mockInsert = jest.fn();
jest.mock('../config/supabase', () => ({ supabase: { from: () => ({ insert: (row) => { mockInsert(row); return { select: () => ({ single: () => Promise.resolve({ data: { id: 't1', ...row }, error: null }) }) }; } }) } }));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
const mockSend = jest.fn();
jest.mock('../services/mailer', () => ({ ...jest.requireActual('../services/mailer'), send: (...a) => mockSend(...a) }));
const { SendEmailNode, CreateTaskNode } = require('../services/workflow/nodes/ActionNodes');

const context = { context: { workflow: { id: 'w', org_id: 'org-1' } } };

test('the email step sends, and fails the run when it could not', async () => {
  mockSend.mockResolvedValueOnce({ id: 'e1' });
  await SendEmailNode.execute({ to: 'a@x.test', subject: 'S', body: '<b>hi</b>' }, {}, context);
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@x.test', text: '<b>hi</b>', html: expect.stringContaining('&lt;b&gt;') }));
  mockSend.mockResolvedValueOnce({ skipped: true });
  await expect(SendEmailNode.execute({ to: 'a@x.test', subject: 'S', body: 'hi' }, {}, context)).rejects.toThrow('not set up');
  mockSend.mockRejectedValueOnce(new Error('Resend 500'));
  await expect(SendEmailNode.execute({ to: 'a@x.test', subject: 'S', body: 'hi' }, {}, context)).rejects.toThrow('Resend 500');
});

test("the task step uses the automation's workspace, never one from the incoming data", async () => {
  await CreateTaskNode.execute({ title: 'Do it' }, { org_id: 'someone-else' }, context);
  expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ org_id: 'org-1' }));
  await expect(CreateTaskNode.execute({ title: 'Do it' }, { org_id: 'x' }, {})).rejects.toThrow('no workspace');
});

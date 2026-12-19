/**
 * The only things the AI assistant can do. Gemini never touches the database:
 * it asks for one of these by name, and the server runs it here using the same
 * services and permissions as the rest of the API. All of them are read-only.
 */
const mongoose = require('mongoose');
const resourceService = require('../services/resource.service');
const circulationService = require('../services/circulation.service');
const fineService = require('../services/fine.service');
const settingsService = require('../services/settings.service');
const { Shelf } = require('../models/reference');
const { P } = require('../constants/permissions');
const { formatDate } = require('../utils/datetime');

/** The few catalogue fields the model needs. Nothing else leaves the server. */
const toBook = (r) => ({
  id: String(r.id || r._id),
  title: r.title,
  authors: (r.authors || []).map((a) => a.fullName),
  year: r.publicationYear || null,
  type: r.resourceType,
  status: r.status,
  totalCopies: r.totalCopies || 0,
  availableCopies: r.availableCopies || 0,
  shelf: Shelf.labelOf(r.shelf) || null,
  referenceOnly: Boolean(r.isReferenceOnly),
});

const TOOLS = [
  {
    permission: P.RESOURCE_VIEW,
    declaration: {
      name: 'search_catalogue',
      description: 'Search the library catalogue by title, subtitle, keyword or ISBN. Returns matching books with copy availability.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Title words, a topic keyword or an ISBN' } },
        required: ['query'],
      },
    },
    async run({ query }) {
      const term = String(query || '').trim().slice(0, 200);
      if (!term) return { error: 'A search term is required' };
      const { items, total } = await resourceService.search({ search: term, limit: 5 });
      return { totalMatches: total, results: items.map(toBook) };
    },
  },
  {
    permission: P.RESOURCE_VIEW,
    declaration: {
      name: 'get_book_details',
      description: 'Get the description and availability of one book, using an id returned by search_catalogue.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The book id' } },
        required: ['id'],
      },
    },
    async run({ id }) {
      if (!mongoose.isValidObjectId(id)) return { error: 'Unknown book id' };
      const book = await resourceService.getById(id);
      return {
        ...toBook(book),
        description: String(book.description || '').slice(0, 600),
        peopleWaiting: book.activeReservations,
      };
    },
  },
  {
    permission: P.LOAN_VIEW_OWN,
    declaration: {
      name: 'get_my_loans',
      description: 'List the books the signed-in user currently has on loan, with due dates.',
    },
    // The user id comes from the login token, never from the model.
    async run(args, { user }) {
      const [{ items, total }, timezone] = await Promise.all([
        circulationService.listLoans({ user: String(user._id), openOnly: true, limit: 20 }),
        settingsService.getTimezone(),
      ]);
      return {
        total,
        loans: items.map((loan) => ({
          title: loan.resource?.title || 'Unknown title',
          borrowedOn: formatDate(loan.borrowDate, timezone),
          dueOn: formatDate(loan.dueDate, timezone),
          overdue: new Date(loan.dueDate) < new Date(),
          renewalsUsed: loan.renewalCount,
        })),
      };
    },
  },
  {
    permission: P.FINE_VIEW_OWN,
    declaration: {
      name: 'get_my_fines',
      description: 'Get the unpaid fines of the signed-in user.',
    },
    async run(args, { user }) {
      if (!(await settingsService.finesEnabled())) return { finesCharged: false };
      const [outstanding, currency] = await Promise.all([
        fineService.getOutstandingForUser(user._id),
        settingsService.getCurrency(),
      ]);
      return {
        finesCharged: true,
        currency: currency.code,
        totalOwed: outstanding.total,
        fines: outstanding.fines.slice(0, 20).map((fine) => ({
          title: fine.resource?.title || null,
          type: fine.fineType,
          reason: fine.reason,
          balance: Number((fine.amount - fine.amountPaid - fine.amountWaived).toFixed(2)),
        })),
      };
    },
  },
  {
    permission: null,
    declaration: {
      name: 'get_library_hours',
      description: 'Get the weekly opening hours and contact details of the library, and today\'s date.',
    },
    async run() {
      const settings = await settingsService.getSettings();
      const timezone = await settingsService.getTimezone();
      return {
        library: settings.institution?.libraryName,
        email: settings.institution?.email || null,
        phone: settings.institution?.phone || null,
        today: formatDate(new Date(), timezone, 'dddd YYYY-MM-DD'),
        timezone,
        hours: (settings.operatingHours || []).map((h) => (h.isClosed
          ? { day: h.day, closed: true }
          : { day: h.day, opens: h.opensAt, closes: h.closesAt })),
      };
    },
  },
];

const allowed = (tool, permissions) => !tool.permission || permissions.has(tool.permission);

/** Tool descriptions to send to Gemini, limited to what this account may do. */
const declarationsFor = (permissions) => TOOLS
  .filter((tool) => allowed(tool, permissions))
  .map((tool) => tool.declaration);

/** Runs a requested tool. The permission is checked again before it runs. */
async function runTool(name, args, context) {
  const tool = TOOLS.find((t) => t.declaration.name === name);
  if (!tool || !allowed(tool, context.permissions)) return { error: 'That tool is not available' };
  return tool.run(args || {}, context);
}

module.exports = { declarationsFor, runTool };

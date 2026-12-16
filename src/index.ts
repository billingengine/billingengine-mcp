#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { BillingEngineClient, BillingEngineError } from "./client.js";

const apiKey = process.env.BILLINGENGINE_API_KEY;
if (!apiKey) {
  console.error("BILLINGENGINE_API_KEY is not set. You find your key in BillingEngine under Settings > API keys.");
  process.exit(1);
}

const baseUrl = process.env.BILLINGENGINE_URL ?? "https://www.billingengine.com";
const client = new BillingEngineClient(baseUrl, apiKey);

const INSTRUCTIONS = [
  "BillingEngine is an invoicing application for freelancers and small businesses.",
  "Look a customer up with find_customers before creating an invoice and never guess a customer id; ask which one is meant when several match.",
  "Prices are net or gross, depending on the price setting of the account; every invoice states which in prices_include_tax. The tax rate and everything else not given come from the account's settings. Amounts in results are decimal strings such as \"119.00\".",
  "Invoices are created as drafts and are not sent: tell the user to review and send them in BillingEngine, using the app_url in the result.",
  "Quotes, articles, expenses, projects, tasks and revenues can be listed, created and changed too; quotes are created as drafts as well. Nothing can be deleted through this server.",
  "For revenue, profit, open amounts, VAT and rankings use the get_ tools instead of adding up lists. Revenue can mean money received (get_profits, income) or amounts invoiced (get_invoiced_revenue): always say which one you report, and whether it is net or gross.",
].join(" ");

const server = new McpServer({ name: "billingengine", version: "0.4.0" }, { instructions: INSTRUCTIONS });

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const page = z.number().int().min(1).optional().describe("Page of the list, starting at 1");
const perPage = z.number().int().min(1).max(100).optional();

const address = z.object({
  line_1: z.string().describe("Street and number"),
  line_2: z.string().optional(),
  postal_code: z.string(),
  city: z.string(),
  region: z.string().optional(),
  country: z.string().length(2).describe("ISO country code such as DE, AT or CH"),
});

const customerFields = {
  company: z.string().optional(),
  title: z.string().optional().describe("Academic or professional title such as Dr."),
  salutation: z.enum(["male", "female", "family"]).optional().describe("How the letters address the customer"),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  vat_number: z.string().optional(),
  buyer_reference: z.string().optional().describe("Leitweg-ID or buyer reference for e-invoices"),
  external_id: z.string().optional().describe("Identifier of the customer in another system, unique per account"),
  customer_type: z
    .enum(["business", "consumer"])
    .optional()
    .describe("Business or consumer; it decides the default interest and the late payment flat fee on reminders. Without it the account default applies"),
};

const item = z.object({
  name: z.string(),
  price: z.number().describe("Price per unit, net or gross as set in the account (see prices_include_tax of an invoice)"),
  description: z.string().optional(),
  quantity: z.number().optional().describe("Defaults to 1"),
  unit_code: z.string().optional().describe("UN/ECE unit code such as C62 (piece) or HUR (hour)"),
  tax_rate: z.number().optional().describe("VAT rate in percent; defaults to the account's default tax"),
});

const invoiceFields = {
  date: date.optional().describe("Invoice date, defaults to today"),
  due_days: z.number().int().min(0).optional().describe("Days until payment is due"),
  opening_text: z.string().optional().describe("Text above the items, defaults to the account's text. Do not put the purchase order number here, use purchase_order_number"),
  closing_text: z.string().optional().describe("Text below the items, defaults to the account's text"),
  service_period_start_date: date.optional(),
  service_period_end_date: date.optional(),
  purchase_order_number: z.string().optional().describe("Purchase order number of the customer, printed on the invoice and sent in the e-invoice"),
  external_id: z.string().optional().describe("Identifier of the invoice in another system; a second invoice with the same one is refused"),
};

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const UPDATE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

type Result = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const output = z.looseObject({});

async function respond(action: () => Promise<unknown>): Promise<Result> {
  try {
    const value = await action();
    const structured = typeof value === "string" ? { message: value } : (value as Record<string, unknown>);
    return { content: [{ type: "text", text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
  } catch (error) {
    const message = error instanceof BillingEngineError ? error.message : `Unexpected error: ${(error as Error).message}`;
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

function withAppUrl<T extends { id: number }>(invoice: T) {
  return { ...invoice, app_url: `${baseUrl}/invoices/${invoice.id}/edit` };
}

function withInvoiceLinks(result: unknown) {
  const body = result as { data?: { id: number }[]; id?: number };
  if (body.data) return { ...body, data: body.data.map(withAppUrl) };
  return body.id === undefined ? body : withAppUrl(body as { id: number });
}

server.registerTool(
  "find_customers",
  {
    title: "Find customers",
    description: "Lists customers, optionally filtered by a search text that matches company, names and email.",
    inputSchema: {
      query: z.string().optional(),
      external_id: z.string().optional().describe("Find the customer with this identifier from another system"),
      page,
    },
    outputSchema: output,
    annotations: READ,
  },
  (filters) => respond(() => client.get("/customers", filters)),
);

server.registerTool(
  "create_customer",
  {
    title: "Create a customer",
    description:
      "Creates a customer. Needs a company or a last name and a full address (line 1, postal code, city, country).",
    inputSchema: { ...customerFields, address },
    outputSchema: output,
    annotations: WRITE,
  },
  ({ address, ...fields }) => respond(() => client.post("/customers", { ...fields, address })),
);

server.registerTool(
  "update_customer",
  {
    title: "Update a customer",
    description: "Changes the given fields of a customer; fields that are left out stay as they are.",
    inputSchema: { id: z.number().int(), ...customerFields, address: address.partial().optional() },
    outputSchema: output,
    annotations: UPDATE,
  },
  ({ id, address, ...fields }) =>
    respond(() => client.patch(`/customers/${id}`, { ...fields, ...(address && { address }) })),
);

server.registerTool(
  "create_invoice",
  {
    title: "Create a draft invoice",
    description:
      "Creates a draft invoice for a customer. Number, language, texts and VAT treatment come from the account settings. " +
      "The invoice is not sent; it counts towards the monthly invoice maximum of the plan.",
    inputSchema: { customer_id: z.number().int(), items: z.array(item).min(1), ...invoiceFields },
    outputSchema: output,
    annotations: WRITE,
  },
  (input) => respond(async () => withInvoiceLinks(await client.post("/invoices", input))),
);

server.registerTool(
  "update_invoice",
  {
    title: "Update a draft invoice",
    description:
      "Changes a draft invoice. Passing items replaces all existing items, so send the complete list. Sent invoices cannot be changed.",
    inputSchema: { id: z.number().int(), items: z.array(item).min(1).optional(), ...invoiceFields },
    outputSchema: output,
    annotations: UPDATE,
  },
  ({ id, ...changes }) => respond(async () => withInvoiceLinks(await client.patch(`/invoices/${id}`, changes))),
);

server.registerTool(
  "list_invoices",
  {
    title: "List invoices",
    description:
      "Lists invoices, newest first, with sums over all matches per currency. Status: draft, open (sent, unpaid and not yet due), overdue (open and past due), remindable (overdue and without a running reminder), paid, uncollectible, cancelled or cancellation (a credit note that cancels an invoice, once sent). Type: invoice or credit_note.",
    inputSchema: {
      query: z.string().optional().describe("Words of the number, reference, texts, items and customer; every word has to match"),
      status: z
        .enum(["draft", "open", "overdue", "remindable", "paid", "uncollectible", "cancelled", "cancellation"])
        .optional(),
      type: z.enum(["invoice", "credit_note"]).optional(),
      min_gross_amount: z.number().optional(),
      max_gross_amount: z.number().optional(),
      customer_id: z.number().int().optional(),
      number: z.string().optional(),
      external_id: z.string().optional().describe("Find the invoice with this identifier from another system"),
      after: date.optional().describe("Invoice date from"),
      before: date.optional().describe("Invoice date until"),
      page,
      per_page: z.number().int().min(1).max(100).optional(),
    },
    outputSchema: output,
    annotations: READ,
  },
  (filters) => respond(async () => withInvoiceLinks(await client.get("/invoices", filters))),
);

server.registerTool(
  "get_invoice",
  {
    title: "Get an invoice",
    description: "Returns one invoice with its items, tax breakdown, amounts and status. Amounts are decimal strings such as \"119.00\".",
    inputSchema: { id: z.number().int() },
    outputSchema: output,
    annotations: READ,
  },
  ({ id }) => respond(async () => withInvoiceLinks(await client.get(`/invoices/${id}`))),
);

server.registerTool(
  "download_invoice",
  {
    title: "Download an invoice file",
    description:
      "Saves the PDF or the XML e-invoice of an invoice on this computer and returns the file path. " +
      "Defaults to the Downloads folder.",
    inputSchema: {
      id: z.number().int(),
      format: z.enum(["pdf", "xml"]).default("pdf"),
      directory: z.string().optional().describe("Target folder, defaults to ~/Downloads"),
    },
    outputSchema: output,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  ({ id, format, directory }) =>
    respond(async () => {
      const file = await client.getFile(`/invoices/${id}.${format}`);
      const folder = directory ?? path.join(homedir(), "Downloads");
      await mkdir(folder, { recursive: true });
      const target = path.join(folder, path.basename(file.filename));
      await writeFile(target, file.data);
      return `Saved to ${target}`;
    }),
);

server.registerTool(
  "record_payment",
  {
    title: "Record a payment",
    description:
      "Records a payment for one or more sent, open invoices of the same customer and tax rate. The amount is gross.",
    inputSchema: {
      invoice_ids: z.array(z.number().int()).min(1),
      amount: z.number().positive().describe("Gross amount received"),
      external_id: z.string().optional().describe("Identifier of the payment in another system"),
      payment_method: z.enum(["transfer", "cash"]).optional().describe("Defaults to transfer"),
      date: date.optional().describe("Defaults to today"),
    },
    outputSchema: output,
    annotations: WRITE,
  },
  (input) =>
    respond(async () => {
      try {
        return await client.post("/payments", input);
      } catch (error) {
        if (error instanceof BillingEngineError && error.message.includes("Invoices is invalid")) {
          throw new BillingEngineError(
            `${error.message} Payments can only be recorded for sent, open invoices of the same customer and tax rate; drafts cannot be paid.`,
          );
        }
        throw error;
      }
    }),
);

server.registerTool(
  "list_payments",
  {
    title: "List payments",
    description: "Lists recorded payments, newest first, with sums over all matches per currency.",
    inputSchema: {
      query: z.string().optional().describe("Words of the number, external id, the numbers of the invoices and the customer"),
      invoice_id: z.number().int().optional(),
      customer_id: z.number().int().optional(),
      number: z.string().optional(),
      external_id: z.string().optional(),
      after: date.optional(),
      before: date.optional(),
      min_gross_amount: z.number().optional(),
      max_gross_amount: z.number().optional(),
      page,
      per_page: perPage,
    },
    outputSchema: output,
    annotations: READ,
  },
  (filters) => respond(() => client.get("/payments", filters)),
);


// Quotes, articles, expenses, projects, tasks and revenues: the same lists and the same writing for each.
const query = z.string().optional().describe("Words to look for; every word has to match");
const externalId = z.string().optional().describe("Identifier of the record in another system, unique per account");
const amountRange = { min_gross_amount: z.number().optional(), max_gross_amount: z.number().optional() };
const dateRange = { after: date.optional(), before: date.optional() };
const taxRate = z.number().optional().describe("VAT rate in percent");

type Resource = {
  path: string;
  singular: string;
  plural: string;
  list: { description: string; filters: Record<string, z.ZodType> };
  fields: Record<string, z.ZodType>;
  create: string;
  update: string;
};

function listFor(resource: Resource) {
  server.registerTool(
    `list_${resource.plural}`,
    {
      title: `List ${resource.plural}`,
      description: resource.list.description,
      inputSchema: { query, ...resource.list.filters, external_id: externalId, page, per_page: perPage },
      outputSchema: output,
      annotations: READ,
    },
    (filters) => respond(() => client.get(resource.path, filters as Record<string, string | number | undefined>)),
  );
}

function writeFor(resource: Resource) {
  const optional = Object.fromEntries(Object.entries(resource.fields).map(([name, type]) => [name, type.optional()]));
  server.registerTool(
    `create_${resource.singular}`,
    {
      title: `Create ${resource.singular === "expense" ? "an" : "a"} ${resource.singular}`,
      description: resource.create,
      inputSchema: { ...resource.fields, external_id: externalId },
      outputSchema: output,
      annotations: WRITE,
    },
    (input) => respond(() => client.post(resource.path, input)),
  );
  server.registerTool(
    `update_${resource.singular}`,
    {
      title: `Update ${resource.singular === "expense" ? "an" : "a"} ${resource.singular}`,
      description: resource.update,
      inputSchema: { id: z.number().int(), ...optional, external_id: externalId },
      outputSchema: output,
      annotations: UPDATE,
    },
    ({ id, ...changes }) => respond(() => client.patch(`${resource.path}/${id}`, changes)),
  );
}

const resources: Resource[] = [
  {
    path: "/articles",
    singular: "article",
    plural: "articles",
    list: { description: "Lists articles by name; the search matches name, description, number, unit and group.", filters: {} },
    fields: {
      name: z.string(),
      description: z.string().optional(),
      price: z.number().describe("Net or gross, as set in the account"),
      tax_rate: z.number().optional().describe("One of the VAT rates of the account; the default tax if left out"),
      unit_code: z.string().optional().describe("UN/ECE unit code such as C62 (piece) or HUR (hour)"),
      article_group_id: z.number().int().optional(),
    },
    create: "Creates an article. The number is assigned automatically.",
    update: "Changes the given fields of an article; fields that are left out stay as they are.",
  },
  {
    path: "/expenses",
    singular: "expense",
    plural: "expenses",
    list: {
      description:
        "Lists expenses, newest first, with sums over all matches per currency (cancelled expenses left out).",
      filters: { ...dateRange, number: z.string().optional(), ...amountRange, expense_category_id: z.number().int().optional(), supplier_id: z.number().int().optional() },
    },
    fields: {
      supplier_name: z.string().optional(),
      date: date.optional().describe("Defaults to the usual date of the account"),
      notes: z.string().optional(),
      expense_category_id: z.number().int().optional(),
      items: z
        .array(
          z.object({
            title: z.string(),
            gross_amount: z.number().describe("What was paid for it, gross"),
            tax_rate: taxRate.describe("VAT rate in percent, the default tax rate of the account if left out"),
          }),
        )
        .min(1),
    },
    create: "Creates an expense with its items. Each item needs a title and a gross amount.",
    update: "Changes an expense that is not locked. Passing items replaces all items, so send the complete list.",
  },
  {
    path: "/projects",
    singular: "project",
    plural: "projects",
    list: { description: "Lists projects by name.", filters: { customer_id: z.number().int().optional(), ...dateRange, number: z.string().optional() } },
    fields: { name: z.string(), customer_id: z.number().int(), notes: z.string().optional() },
    create: "Creates a project for a customer. Find the customer with find_customers first.",
    update: "Changes the given fields of a project; fields that are left out stay as they are.",
  },
  {
    path: "/tasks",
    singular: "task",
    plural: "tasks",
    list: {
      description:
        "Lists tasks (services to be charged later), newest first, with their total and what of it is not charged yet.",
      filters: {
        project_id: z.number().int().optional(),
        charged: z.boolean().optional(),
        ...dateRange,
        number: z.string().optional(),
        min_total: z.number().optional(),
        max_total: z.number().optional(),
      },
    },
    fields: {
      name: z.string(),
      project_id: z.number().int().describe("Find the project with list_projects first"),
      description: z.string().optional(),
      date: date.optional().describe("Defaults to today"),
      quantity: z.number().optional().describe("Defaults to 1"),
      unit_code: z.string().optional().describe("Defaults to hours (HUR)"),
      price: z.number().optional().describe("Net price per unit, defaults to the default price of the account"),
    },
    create: "Creates a task in a project.",
    update: "Changes the given fields of a task; fields that are left out stay as they are.",
  },
  {
    path: "/revenues",
    singular: "revenue",
    plural: "revenues",
    list: {
      description: "Lists revenues (income that does not come from an invoice), newest first, with sums over all matches (cancelled left out).",
      filters: { customer_id: z.number().int().optional(), ...dateRange, number: z.string().optional(), ...amountRange },
    },
    fields: {
      title: z.string(),
      gross_amount: z.number().positive(),
      tax_rate: z.number().describe("VAT rate in percent"),
      date: date.optional().describe("Defaults to today"),
      notes: z.string().optional(),
      customer_id: z.number().int().optional(),
    },
    create: "Records a revenue that does not come from an invoice. The amount is gross.",
    update: "Changes a revenue that is not locked; fields that are left out stay as they are.",
  },
  {
    path: "/quotes",
    singular: "quote",
    plural: "quotes",
    list: {
      description: "Lists quotes, newest first, with sums over all matches per currency. Status: draft, open (sent), accepted, rejected or cancelled.",
      filters: {
        status: z.enum(["draft", "open", "accepted", "rejected", "cancelled"]).optional(),
        customer_id: z.number().int().optional(),
        ...dateRange,
        number: z.string().optional(),
        ...amountRange,
      },
    },
    fields: {
      customer_id: z.number().int(),
      items: z.array(item).min(1),
      date: date.optional().describe("Defaults to today"),
      valid_days: z.number().int().min(0).optional().describe("How long the quote is valid"),
      opening_text: z.string().optional(),
      closing_text: z.string().optional(),
      project_id: z.number().int().optional(),
    },
    create: "Creates a draft quote for a customer. Number, language, texts and VAT treatment come from the account settings. The quote is not sent.",
    update: "Changes a draft quote. Passing items replaces all items, so send the complete list. Quotes that were sent cannot be changed.",
  },
];

server.registerTool(
  "list_reminders",
  {
    title: "List reminders",
    description:
      "Lists reminders and dunning letters, newest first, with sums over all matches per currency. Level 0 is a payment reminder, 1 and 2 are dunning letters. Reminders cannot be created through this server: the reminder form of BillingEngine chooses invoices, level, deadline and charges by the rules of the account.",
    inputSchema: {
      query,
      status: z.enum(["draft", "sent", "cancelled"]).optional(),
      level: z.number().int().min(0).max(2).optional(),
      customer_id: z.number().int().optional(),
      invoice_id: z.number().int().optional(),
      ...dateRange,
      number: z.string().optional(),
      page,
      per_page: perPage,
    },
    outputSchema: output,
    annotations: READ,
  },
  (filters) => respond(() => client.get("/reminders", filters)),
);

for (const resource of resources) {
  listFor(resource);
  writeFor(resource);
}

const range = {
  after: date.optional().describe("First day of the range, defaults to 1 January of the current year, or of the year of an earlier before"),
  before: date.optional().describe("Last day of the range, defaults to 31 December of the current year, or of the year of a later after"),
};

const byInterval = {
  ...range,
  interval: z
    .enum(["month", "quarter", "year"])
    .optional()
    .describe("Length of the periods, defaults to month. The range is widened to whole periods"),
};

const ranking = { ...range, page, per_page: z.number().int().min(1).max(100).optional().describe("Use 5 for a top five") };

type Report = [name: string, path: string, title: string, description: string, input: Record<string, z.ZodType>];

const reports: Report[] = [
  [
    "get_profits",
    "/profits",
    "Get income, expenses and profit",
    "Money received (payments and cash revenues), expenses, depreciations and profit per period and in total, net and gross, as on the dashboard. In the current year the interval year counts the depreciations of the whole year, month and quarter only up to and including the current one.",
    byInterval,
  ],
  [
    "get_invoiced_revenue",
    "/invoiced_revenue",
    "Get invoiced revenue",
    "Sent invoices by invoice date per period and in total, net and gross. Drafts and cancelled invoices are left out.",
    byInterval,
  ],
  [
    "get_open_amounts",
    "/open_amounts",
    "Get open amounts",
    "What is open today, what of it is overdue and what of that a reminder was sent for, net and gross.",
    {},
  ],
  [
    "get_vat_balance",
    "/vat_balance",
    "Get the VAT balance",
    "Output tax, input tax and balance. Without a range it covers the current period of the VAT return; give both after and before or neither, at most ten years apart. If unassigned_bookings is above 0, say that the balance leaves them out and that the tax report in BillingEngine lists them.",
    {
      after: date.optional().describe("First day of the range"),
      before: date.optional().describe("Last day of the range"),
    },
  ],
  [
    "get_customer_shares",
    "/customer_shares",
    "Get income per customer",
    "Money received per customer in a range, largest first, negative amounts included, with the total of everything received.",
    ranking,
  ],
  [
    "get_article_sales",
    "/article_sales",
    "Get sales per article",
    "Quantity and amount invoiced per article in a range, largest first, with the total.",
    ranking,
  ],
  [
    "get_expense_shares",
    "/expense_shares",
    "Get expenses per category",
    "Tax deductible expenses per category in a range, largest first, with the total.",
    ranking,
  ],
];

for (const [name, path, title, description, inputSchema] of reports) {
  server.registerTool(
    name,
    { title, description, inputSchema, outputSchema: output, annotations: READ },
    (filters) => respond(() => client.get(path, filters as Record<string, string | number | undefined>)),
  );
}

await server.connect(new StdioServerTransport());

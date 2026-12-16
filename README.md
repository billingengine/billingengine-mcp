# BillingEngine MCP server

[![npm](https://img.shields.io/npm/v/billingengine-mcp)](https://www.npmjs.com/package/billingengine-mcp)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![AllMCPs Verified](https://allmcps.com/api/badge/billingengine-mcp)](https://allmcps.com/mcp/billingengine-mcp?verify=e69e154f-3c18-4a25-b8a9-42bfcd9c6182)

Create customers and invoices, look up open invoices and record payments in
[BillingEngine](https://www.billingengine.com) by talking to Claude, Cursor or any other
[MCP](https://modelcontextprotocol.io) client:

> "Create an invoice for Acme Painting over 100 euros."
>
> "Which invoices are overdue?"
>
> "What was my revenue in September?"
>
> "Acme paid invoice 2610030028, record the payment."

BillingEngine is invoicing software for freelancers and small businesses with
[e-invoicing](https://www.billingengine.com/en/features) (EN 16931, XRechnung, ZUGFeRD / Factur-X).
The server is a thin layer over the [BillingEngine API](https://www.billingengine.com/en/api)
and runs on your computer.

## What you can use it for

- **Billing by conversation:** have Claude or Cursor create a customer and a draft invoice from a
  sentence, then review and send it in BillingEngine.
- **Key figures:** ask for revenue, profit, open amounts, the VAT balance or your best customers.
- **Chasing payments:** ask which invoices are open or overdue and record incoming payments.
- **E-invoices:** download an invoice as PDF or as a structured XML e-invoice (XRechnung,
  ZUGFeRD / Factur-X, EN 16931), for example to pass it on to your tax advisor or a customer's
  accounting system.
- **Automation:** combine it with other MCP servers, such as a calendar or a time tracker, to turn
  logged work into invoices.

BillingEngine is built for German invoicing requirements and e-invoicing.

## Requirements

- Node.js 20 or newer
- A BillingEngine account on a paid plan. The API is not available in the Free plan.
- Your API key from **Settings > API keys** in BillingEngine

## Setup

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "billingengine": {
      "command": "npx",
      "args": ["-y", "billingengine-mcp"],
      "env": { "BILLINGENGINE_API_KEY": "your-api-key" }
    }
  }
}
```

### Claude Code

```sh
claude mcp add billingengine --env BILLINGENGINE_API_KEY=your-api-key -- npx -y billingengine-mcp
```

### Cursor and other clients

Use the same `command`, `args` and `env` as above in the MCP settings of your client.

## Tools

| Tool | What it does |
| --- | --- |
| `find_customers` | Searches customers by company, name, email or identifier of another system |
| `create_customer` | Creates a customer |
| `update_customer` | Changes a customer |
| `create_invoice` | Creates a **draft** invoice for a customer |
| `update_invoice` | Changes a draft invoice |
| `list_invoices` | Lists invoices, searched by words and filtered by status, type, customer, amount or date, with sums |
| `get_invoice` | Returns one invoice with items, tax breakdown and status |
| `download_invoice` | Saves the PDF or the XML e-invoice to your Downloads folder |
| `record_payment` | Records a payment for sent invoices |
| `list_payments` | Lists payments, searched by words and filtered by invoice, customer, amount or date, with sums |
| `list_quotes` | Lists quotes, filtered by status, customer, amount or date, with sums |
| `create_quote` | Creates a **draft** quote for a customer |
| `update_quote` | Changes a draft quote |
| `list_reminders` | Lists reminders and dunning letters (they are created in BillingEngine itself) |
| `list_articles` | Lists articles |
| `create_article` | Creates an article |
| `update_article` | Changes an article |
| `list_expenses` | Lists expenses, filtered by category, supplier, amount or date, with sums |
| `create_expense` | Creates an expense with its items |
| `update_expense` | Changes an expense that is not locked |
| `list_projects` | Lists projects |
| `create_project` | Creates a project for a customer |
| `update_project` | Changes a project |
| `list_tasks` | Lists tasks with their total and the part not charged yet |
| `create_task` | Creates a task in a project |
| `update_task` | Changes a task |
| `list_revenues` | Lists revenues that do not come from an invoice, with sums |
| `create_revenue` | Records a revenue that does not come from an invoice |
| `update_revenue` | Changes a revenue that is not locked |
| `get_profits` | Income, expenses and profit per month, quarter or year |
| `get_invoiced_revenue` | Invoiced revenue by invoice date |
| `get_open_amounts` | Open, overdue and reminded amounts |
| `get_vat_balance` | Output tax, input tax and balance |
| `get_customer_shares` | Income per customer, largest first |
| `get_article_sales` | Quantity and sales per article |
| `get_expense_shares` | Expenses per category |

## What it does and does not do

- Invoices and quotes are created as **drafts**. Nothing is sent to your customers; you review and send
  the invoice in BillingEngine. Every result contains a link to open the draft.
- Prices are net or gross, as set in your account; every invoice says which. Amounts in results are decimal strings such as `"119.00"`. Number, language, texts, VAT treatment and payment terms come from your
  account settings, exactly as in the invoice form.
- **Nothing can be deleted** through this server.
- New invoices count towards the monthly invoice maximum of your plan.
- The API allows 60 requests per minute per key.
- Your key stays on your computer and is only sent to BillingEngine.
- What the assistant asks for, such as customer data, invoices and revenue, is passed to the provider of your AI assistant. Check its privacy terms before you connect the server.

If a key is ever exposed, create a new one under **Settings > API keys**. The old key stops working
immediately. The settings also show when the key was last used.

## Configuration

| Variable | Meaning |
| --- | --- |
| `BILLINGENGINE_API_KEY` | Your API key (required) |
| `BILLINGENGINE_URL` | Base URL, defaults to `https://www.billingengine.com` |

## Development

```sh
npm install
npm run build
BILLINGENGINE_API_KEY=... node dist/index.js
```

## License

MIT. BillingEngine itself is a commercial service; see [billingengine.com](https://www.billingengine.com).

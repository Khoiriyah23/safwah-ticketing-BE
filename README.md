# Safwah Ticketing API

The backend for [Safwah Tickets](https://safwahtickets.com), a Nigerian platform for paid events and private invitations. It handles ticket sales, Paystack payments, QR tickets, online event access, merch and wedding pages.

**[Live site](https://safwahtickets.com)** · **[Frontend repo](https://github.com/Khoiriyah23/safwah-ticket-hub)**

![Safwah Tickets homepage](docs/homepage.png)

## What it does

- **Paid events:** ticket tiers, group tickets, sales windows and timed checkout holds
- **Payments:** Paystack checkout, with the organizer's share split out at payment
- **Tickets:** QR codes, branded ticket images and delivery by email
- **Check-in:** scanner accounts for event staff
- **Online events:** one access code per seat, and one live session per code
- **Private invitations:** guest lists, RSVPs and bulk ticket issuing from CSV
- **Merch:** product variants, stock holds, pickup and shipping
- **Wedding pages:** a published invitation at the couple's own subdomain
- **Dashboards:** analytics for organizers and admin tools for the platform

## How the hard parts work

### Two buyers, one ticket left

Checkout doesn't read the stock and then update it, because two buyers could both read "1 left". The check and the hold are a single MongoDB update, which only matches if enough seats remain:

```ts
TicketTier.findOneAndUpdate(
  { _id: tier._id, $expr: { $gte: [{ $subtract: ['$totalQuantity', { $add: ['$soldCount', '$heldCount'] }] }, seatsNeeded] } },
  { $inc: { heldCount: seatsNeeded } }
)
```

A hold lasts 10 minutes. If an order covers several tiers and one is full, the holds already taken are released.

### One payment, several confirmations

```mermaid
flowchart LR
  P[Buyer pays] --> W[Paystack webhook]
  P --> V[Buyer returns to the site]
  P --> J[Expiry job finds a missed payment]
  W --> C{Claim order:<br/>pending to paid}
  V --> C
  J --> C
  C -->|first one| T[Create tickets and send email]
  C -->|any other| N[Do nothing]
```

These can arrive at the same moment. Only the one that changes the order from `pending` to `paid` creates tickets. If a payment arrives after the hold has been released, it can't take a seat that may belong to someone else.

The [order tests](tests/orderFulfilment.test.ts) run these cases, including five confirmations at once, against a real MongoDB.

### Prices come from the server

The browser sends only tier IDs and quantities. Prices and fees come from the database, and amounts are handled in kobo. Webhooks must carry a valid Paystack signature, checked against the raw request body.

### One person per online seat

A group ticket becomes one code per seat. A code locks to the first verified account that uses it, and the buyer's own seat is reserved for their email. The join page sends a heartbeat every 30 seconds, so a dropped connection frees the seat after 90.

### Wedding pages that don't depend on page renders

An invitation is rendered to HTML once, when the couple publishes it. A [Cloudflare Worker](workers/wedding-pages/src/index.js) serves and caches it at the edge, and republishing clears the cached copy.

## Stack

| Area | Tools |
|---|---|
| API | Node.js, Express, TypeScript, Zod |
| Data | MongoDB, Mongoose |
| Background jobs | Agenda |
| Payments | Paystack |
| Email | Resend, with Plunk as the fallback |
| Images | Cloudinary, Satori, resvg |
| Tests | Vitest, mongodb-memory-server |
| Delivery | Docker, GitHub Actions, Caddy, Cloudflare Workers |

## Run it locally

You need Node.js 24, and either Docker or your own MongoDB.

```bash
git clone https://github.com/Khoiriyah23/safwah-ticketing-BE.git
cd safwah-ticketing-BE
npm ci
cp .env.example .env
```

Fill in `.env`, then start the API with one of these:

```bash
npm run docker:dev   # API and MongoDB in Docker, with hot reload
npm run dev          # API only, using the MongoDB in MONGO_URI
```

Open <http://localhost:5000/api/health> to check that it's running. In development, the full API reference is at <http://localhost:5000>.

### Environment variables

The API won't start if a required variable is missing.

| Variable | Required | Purpose |
|---|---|---|
| `MONGO_URI` | Yes | MongoDB connection string |
| `JWT_SECRET` | Yes | Signs login tokens |
| `PAYSTACK_SECRET_KEY` | Yes | Takes payments and verifies webhooks. Use a test key locally |
| `RESEND_API_KEY` | Yes | Sends email |
| `EMAIL_FROM` | Yes | Sender name and address |
| `FRONTEND_URL` | Yes | Where buyers return after paying |
| `CLOUDINARY_URL` | Yes | Image uploads |
| `PORT` | No | Defaults to `5000` |
| `JWT_EXPIRES_IN` | No | Defaults to `7d` |
| `PLUNK_API_KEY` | No | Enables the fallback email provider |

The optional wedding page settings are described in [`.env.example`](.env.example).

## Checks

```bash
npm run typecheck
npm test
npm run build
```

The first test run downloads a MongoDB binary. The tests don't need your database or any API keys.

## Project layout

```text
src/
  routes/        endpoints, grouped by feature
  controllers/   request handling
  services/      payments, fees, email, images, online access
  models/        Mongoose schemas
  jobs/          expiring orders, reminders, bulk tickets
  middleware/    auth, rate limits, errors
  templates/     wedding page designs
  docs/          OpenAPI reference
tests/           unit tests and database tests
workers/         Cloudflare Worker for wedding pages
```

## License

Copyright © 2026 Imran Olona Mustapha. All rights reserved. You're welcome to read this code, but it may not be copied, reused or redistributed without permission.

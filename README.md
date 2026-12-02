# Brahmam Foundation

A full-stack spiritual website built with React, React Router, Node.js, Express and PostgreSQL. The public gallery supports category-wise photos. Visitors can send feedback and register their interest in online classes; `/admin` provides protected media management and submission inboxes.

## Development

```bash
npm install
npm run dev
```

Run the API separately during local development:

```bash
cd server
npm install
DATABASE_URL=postgres://brahmam:brahmam@localhost:5432/brahmam \
ADMIN_USERNAME=admin \
ADMIN_PASSWORD=your-password \
JWT_SECRET=your-long-random-secret \
npm run dev
```

Vite proxies `/api` and `/uploads` to `http://localhost:4000`.

## Docker setup

```bash
cp .env.example .env
```

Replace the example database password, admin password and JWT secret in `.env`, then run:

```bash
docker compose up --build
```

- Website: `http://localhost:8080`
- Online class registration: `http://localhost:8080/registration`
- Feedback: `http://localhost:8080/feedback`
- Site admin: `http://localhost:8080/admin`
- API health: `http://localhost:8080/api/health`

Always use the Docker website URL above for the admin. Port `4000` is also exposed so the Vite development server can proxy admin requests while running `npm run dev`.

PostgreSQL data, including class registrations and feedback, and uploaded media are stored in named Docker volumes. Gallery JPG, PNG and WebP images are normalized to WebP and limited to 10 MB each. The admin's Upcoming Activities tab accepts JPG, PNG, WebP, MP4 and WebM files up to 100 MB each. The homepage section remains hidden until its first activity is uploaded. Activity images are normalized to WebP, while activity videos are stored as local files. Admin inboxes show 20 submissions per page; public submissions are rate limited.

## Direct donations

The Annathanam section accepts direct UPI and bank-transfer donations without a payment gateway. Configure the organization UPI ID and bank account details in **Admin → Donations**. Donation confirmations are stored as `PENDING`; an authenticated admin must compare the submitted UTR with the bank transaction before marking it `VERIFIED` or `REJECTED`. The application never stores UPI PINs, bank-login credentials or card details.

## OTP configuration

User registration uses a six-digit OTP. Indian WhatsApp numbers are delivered through BlackSMS WhatsApp OTP; users outside India use BlackSMS Email OTP. Add the following server-only values to `.env` before starting Docker:

```env
BLACKSMS_API_KEY=your-blacksms-api-key
BLACKSMS_SENDER_ID=your-whatsapp-sender-id
BLACKSMS_WHATSAPP_ROUTE=1
BLACKSMS_EMAIL_SENDER_ID=
BLACKSMS_EMAIL_TEMPLATE_ID=0
```

`BLACKSMS_EMAIL_SENDER_ID` is optional when BlackSMS is configured to auto-select its connected SMTP or Gmail sender. Never use a `VITE_` or `PUBLIC_` prefix for these values: they must remain server-only.

### Twilio WhatsApp OTP

Twilio is the primary WhatsApp OTP provider when all of these server-only values are configured. The existing BlackSMS WhatsApp configuration remains a fallback only when Twilio is not configured.

```env
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_WHATSAPP_FROM=+14155238886
TWILIO_WHATSAPP_CONTENT_SID=HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_WHATSAPP_OTP_VARIABLE=1
```

Create and approve an Authentication content template in Twilio Content Template Builder. The OTP placeholder in that template must match `TWILIO_WHATSAPP_OTP_VARIABLE` (normally `{{1}}`). The sender must be an approved WhatsApp sender; the Sandbox sender can be used locally only after the recipient joins the Sandbox. Do not expose the Auth Token through a `VITE_` or `PUBLIC_` variable.

## Razorpay class payments

Online class registration uses Razorpay Orders and Checkout. The API always reads the class fee from PostgreSQL, creates the order in paise, and creates the registration only after the Razorpay signature and paid order are verified. Add the following server-only values to `.env`:

```env
RAZORPAY_KEY_ID=rzp_test_or_live_key_id
RAZORPAY_KEY_SECRET=your-key-secret
RAZORPAY_WEBHOOK_SECRET=your-separate-webhook-secret
```

In the Razorpay dashboard, configure an `order.paid` webhook for:

```text
https://your-domain.example/api/razorpay/webhook
```

Use the same separate webhook secret in Razorpay and `RAZORPAY_WEBHOOK_SECRET`. Never expose either secret with a `VITE_` or `PUBLIC_` prefix. Test mode keys should be used until the full registration flow has been verified, then replaced with live keys in production.

## Production deployment

Pushes to `main` automatically deploy through `.github/workflows/deploy-production.yml`.
The workflow uses a repository secret for an SSH key restricted to the root-owned
`deploy/production-deploy.sh` command on the VPS. That command verifies the
requested commit is the current `main` tip, saves a PostgreSQL backup in
`/root/bramma-yogam-backups`, synchronizes source files, rebuilds Docker
services, and checks the API health endpoint. The production `.env`, database
volume, and uploaded photos remain on the VPS.

## Quality checks

```bash
npm run check
```

The check command runs ESLint and creates a production build.

## Source structure

```text
src/
├── app/                 Application composition
├── assets/              Images and static assets
├── components/
│   ├── common/          Reusable visual components
│   └── layout/          Header and footer
├── data/                Editable site content and constants
├── hooks/               Reusable browser and React behavior
├── pages/               Homepage and standalone route components
├── services/            Browser API clients
├── sections/            Independent page sections
└── styles/
    ├── tokens.css       Design-system values
    ├── base.css         Global and foundational rules
    ├── components.css   Shared component styles
    ├── forms.css        Public forms and admin inbox styles
    ├── sections.css     Page-section styles
    └── responsive.css   Breakpoints and motion preferences
```

The `server/` directory contains the Express API, PostgreSQL initialization, admin authentication, image upload pipeline and submission routes. Docker Compose runs PostgreSQL, the API, and the Nginx-hosted frontend as separate services.

## Conventions

- Components use PascalCase names and named exports.
- Hooks begin with `use` and contain reusable behavior only.
- Editable copy and repeated content live in `data/siteContent.js`.
- CSS uses design tokens and BEM-style class names.
- Page sections use semantic HTML and accessible labels.
- `App.jsx` defines the homepage and standalone content, gallery, registration and feedback routes.
- Primary navigation links scroll to the corresponding page sections.

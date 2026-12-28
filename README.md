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

Admin links use React Router under `/admin/*`. The default is `/admin/photos/guru`. Each menu opens its own address, such as `/admin/classes`, `/admin/registrations`, `/admin/staff` or `/admin/payments?kind=deeksha&activity=completed`. The separate staff portal remains at `/staff`. Opening a protected link while signed out prompts for admin login and keeps the requested address. Serve these browser routes through the SPA fallback in `nginx.conf`.

Under Payments, Class Recordings (`/admin/payments?kind=recordings`) combines Razorpay orders with offline staff receipts. Filter Payment source by Customer or Staff and Status by VERIFIED for confirmed payments. Unpaid attempts are marked Order created. Expired and deleted videos retain their payment records. Manual access grants without a receipt do not count as payments.

Always use the Docker website URL above for the admin. Port `4000` is also exposed so the Vite development server can proxy admin requests while running `npm run dev`.

PostgreSQL data, including class registrations and feedback, and uploaded media are stored in named Docker volumes. Gallery JPG, PNG and WebP images are normalized to WebP and limited to 10 MB each. The admin's Upcoming Activities tab accepts JPG, PNG, WebP, MP4 and WebM files up to 100 MB each. The homepage section remains hidden until its first activity is uploaded. Activity images are normalized to WebP, while activity videos are stored as local files. Admin inboxes show 20 submissions per page; public submissions are rate limited.

## Direct donations

The Annathanam section accepts direct UPI and bank-transfer donations without a payment gateway. Configure the organization UPI ID and bank account details in **Admin → Donations**. Donation confirmations are stored as `PENDING`; an authenticated admin must compare the submitted UTR with the bank transaction before marking it `VERIFIED` or `REJECTED`. The application never stores UPI PINs, bank-login credentials or card details.

## Account registration and recovery

All new accounts start with Google through Firebase Authentication. Returning users sign in directly. New users complete their city, country, WhatsApp number and account password before a session starts. Existing members can still sign in with a password. BlackSMS handles user password recovery and staff mobile verification in India.

Upcoming Classes and Deeksha also offer **Continue as guest**. Guests enter their city, country and WhatsApp number and give contact consent for each booking. Verified registrations appear in the admin lists as Guest. They stay separate from account history, even if a member uses the same phone number. Guests can check an interrupted payment in the same tab. The browser saves only the two payment references for recovery.

Class Recordings requires a Google-linked account, including for the catalog and free sessions. Existing members can link Google by signing in with the Google email on their account. Each video has its own card under its category. Choose **Get Access** and enter the active class code for each new session to see its price. Free videos open after verification. Paid videos open after Razorpay payment confirmation and remain available in **My purchases** until removed, even if the code expires.

MP4 and WebM recordings up to 2 GiB upload in 8 MiB chunks. Keep the page open until confirmation. Interrupted partial uploads expire after six hours of inactivity.

When uploading a video in **Admin → Class Recordings**, you can add a JPG, PNG or WebP cover up to 5 MB. A 16:9 image fits the card best. Each cover appears on its session card and player. Without a cover, the card uses the class image or the default artwork.

The API checks for unprocessed videos at startup and every 30 seconds. One background worker prepares a Fast Start copy of each MP4 and adaptive HLS streams up to the source resolution (360p, 480p, 720p and 1080p). The original stays available during encoding. If conversion fails, the worker retries in 30 minutes. The server needs FFmpeg with libx264, AAC and FFprobe, which the API image includes. Keep at least 3 GiB free on the upload volume for processing.

The player starts at a low bitrate and adapts to the connection. Playlists, segments and fallback video requests use the same session access checks. The original, optimized files and cover are private and share the recording's deletion deadline.

New recordings automatically expire 168 hours after upload. The upload time determines the deadline for each video, including paid sessions. Videos uploaded before this change keep their previous deadlines, including no deadline where none was set. Access ends at the displayed IST deadline. Manual deletion and expiry remove the video and its cover together. A cleanup worker runs at startup and once a minute, retries failed file deletions and leaves payment records intact.

Add the following server-side values to `.env` before starting Docker:

```env
BLACKSMS_API_KEY=your-blacksms-api-key
BLACKSMS_SENDER_ID=your-sms-sender-id
BLACKSMS_SMS_ROUTE=1
FIREBASE_PROJECT_ID=brahmam-foundation
```

In Firebase Console, enable **Authentication → Sign-in method → Google**, and add `brahmamfoundation.in` under **Authentication → Settings → Authorized domains**. The Firebase web configuration is public project identification, while the API verifies every Firebase ID token using Google's public certificates before creating a local session. Twilio settings, if present in an older environment file, are ignored by this authentication flow.

## Razorpay class payments

Online class registration uses Razorpay Orders and Checkout. The API always reads the class fee from PostgreSQL, creates the order in paise, and creates the registration only after the Razorpay signature and paid order are verified. Add the following server-only values to `.env`:

Class checkout retries are serialized per account and class in PostgreSQL. The API checks for completed registrations and reuses the latest unpaid Razorpay order for the same attendee, amount and currency. An authorized payment waits for confirmation, and a captured payment can finish registration even if its webhook was delayed. Guests need the private payment references saved by the browser and a matching phone number to resume an order. Prior checkout attempts remain visible in Payments.

Signed-in members can register themselves or a family member for an upcoming class. Choose the attendee relationship and enter that person's name before payment. Each attendee has a separate registration and Razorpay payment under the payer's account; the account dashboard and admin registration list show the attendee and payer. Family payment confirmations go to the account holder's WhatsApp number and use the attendee's own registration reference.

Admins can set an optional USD price for each upcoming class and Deeksha program. When it is configured, the buyer can choose INR or USD before checkout; the server uses the saved price for the selected currency and verifies the same currency and amount with Razorpay. USD pricing for a multi-program Deeksha selection appears only when every selected program has a USD price. Leave USD prices blank until the exact amounts are approved. International card availability still depends on the live Razorpay account and the buyer's card. If checkout closes or verification is interrupted, the buyer can check the last payment status and resume the same unpaid order without creating a second registration.

```env
RAZORPAY_KEY_ID=rzp_test_or_live_key_id
RAZORPAY_KEY_SECRET=your-key-secret
RAZORPAY_WEBHOOK_SECRET=your-separate-webhook-secret

# Meta WhatsApp Cloud API — payment confirmation template
WHATSAPP_CLOUD_ACCESS_TOKEN=your-permanent-system-user-token
WHATSAPP_CLOUD_PHONE_NUMBER_ID=your-whatsapp-phone-number-id
WHATSAPP_CLOUD_API_VERSION=v27.0
WHATSAPP_PAYMENT_TEMPLATE_NAME=brahmam_payment_confirmation
WHATSAPP_PAYMENT_TEMPLATE_LANGUAGE=en
```

In the Razorpay dashboard, configure an `order.paid` webhook for:

```text
https://your-domain.example/api/razorpay/webhook
```

Use the same separate webhook secret in Razorpay and `RAZORPAY_WEBHOOK_SECRET`. Never expose either secret with a `VITE_` or `PUBLIC_` prefix. Test mode keys should be used until the full registration flow has been verified, then replaced with live keys in production.

After Razorpay verifies a class payment, the API sends the approved
`brahmam_payment_confirmation` template through Meta WhatsApp Cloud API. The
template body must use ten positional variables in this order: customer name,
class name, registration ID, class date, class time, class mode, amount paid,
payment date, transaction ID, and payment method. Class date and time currently
use `To be announced` because upcoming classes do not yet store schedule fields.
Delivery is idempotent and audited on the class registration; failed messages
are retried when the API restarts. Keep the access token server-side only.

## Aadhi Nathar homepage slides

Open `/admin/spiritual-image` and choose **+ Add slide**. Each slide has one image (JPG, PNG or WebP up to 10 MB) and descriptions in English and Tamil (20–5,000 characters each). The original counts toward the limit of three. Save a slide before switching to another. Additional slides can be deleted. Restoring the original image on slide 1 keeps its saved descriptions.

When two or three slides are published, the image and localized description advance together every 4 seconds while visible. Swiping or using an arrow restarts the countdown unless the visitor explicitly paused playback. Reduced motion removes the animated transition.

## WhatsApp class links

In **Registrations**, select **Send link** for one person or filter by class and choose **Send to filtered class**. Bulk sends include every matching page and respect the applied search, dates and payment status. Only approved or verified registrations qualify. Review the class date, time in India and Zoom or Google Meet URL before sending. Choose **Set up class invite** after filtering by class, or use **Save for this class** in an invite. Saving sets the date, IST time and joining link for future individual and bulk invitations across admin sessions. It sends no messages and leaves Upcoming Classes unchanged. Unsaved edits apply only to the current invitation.

The admin preview shows the actual number for each registration. Family attendees with a phone use that number. Otherwise the current account WhatsApp number or registration phone is used. Each registration gets a personalized message, even when family members share a number. The bulk preview skips a matching latest send and uncertain attempts. Use the individual action to resend intentionally.

Individual and filtered sends use the English `brahmam_class_join` template. Until invite details are saved, the latest invitation schedule and the Zoom or Google Meet link from **Upcoming Classes** are suggested when available. Admins can paste a different destination for this invitation without changing the class. Configure the five positional body variables in WhatsApp Manager in this order — attendee, class, date, time and joining link. Use a body-only template without a button. The fifth parameter is the direct Zoom or Google Meet URL shown in the preview. Access and expiry depend on the meeting host. Changes to the saved class URL do not update sent messages. Previously issued personal links retain their original access and expiry checks.

The API queues sends in PostgreSQL. An ID from Meta means **Accepted by Meta**. A rejected request shows **Failed**. An interrupted request with no acknowledgement shows **Unconfirmed** and is never retried automatically.

To enable delivery reports, set `WHATSAPP_APP_SECRET` to the Meta app secret and `WHATSAPP_WEBHOOK_VERIFY_TOKEN` to a private verification token on the API. Set the callback URL in Meta to `https://brahmamfoundation.in/api/whatsapp/webhook`, use the same verification token and subscribe to the WhatsApp Business Account's `messages` field. The API checks signed notifications and records sent, delivered, read and failed statuses. Refresh the table to see later receipts.

## Appointment requests

The `/appointment` form sends requests from the API directly to the configured
WhatsApp recipient through Meta Cloud API. The recipient defaults to
`919514313331` and can be changed with `WHATSAPP_APPOINTMENT_RECIPIENT`.
The existing `WHATSAPP_CLOUD_ACCESS_TOKEN` and `WHATSAPP_CLOUD_PHONE_NUMBER_ID`
are required. Requests are limited to five per IP per hour, and the form shows
success only when Meta returns a message ID.

The form uses the `brahmam_appointment_request` Meta template. It must be
approved and active in WhatsApp Manager before appointment delivery works.
`WHATSAPP_APPOINTMENT_TEMPLATE_NAME` can override the template name. The body
has four positional variables in this order: name, phone number, purpose,
description:

```text
New appointment request received.
Name: {{1}}
Phone number: {{2}}
Purpose: {{3}}
Description: {{4}}
Please review this request.
```

Set `WHATSAPP_APPOINTMENT_TEMPLATE_LANGUAGE` to the approved template's language
code (default `en`). A rejected request remains on the form with an error and
can be retried.

## Production deployment

In the Pranix Tech portal, select the GitHub branch or open PR for this
repository. The production workflow runs on main, validates the proposed
merge, reuses or opens a pull request and merges only the checked head.
Resolve conflicts, drafts or required reviews on GitHub before retrying.
The workflow sends the verified merge SHA to the VPS.

To redeploy current main, select **Deploy production** in GitHub Actions,
choose **Run workflow** on main and leave the optional inputs blank.

Configure two GitHub Actions secrets in the repository.

- `VPS_DEPLOY_KEY` holds the private SSH key whose public key is restricted
  to the root-owned `deploy/production-deploy.sh` command on the VPS.
- `VPS_KNOWN_HOSTS` holds the verified SSH known_hosts entry for
  `160.250.204.230`. Confirm the host key through a trusted channel.

The VPS command verifies the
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

### Staff-assisted registration

In Admin → Staff, create each trusted operator with an Indian mobile number and a password of at least 8 characters. Admin verifies a six-digit BlackSMS code sent to the staff mobile before the account is created. Staff then sign in with their phone and password. Codes expire in five minutes or after five failed attempts. To request another, go back and send a new code after 60 seconds. Existing username-based staff accounts can still sign in. A password reset or disabling the account invalidates existing staff sessions. Staff use /staff and cannot sign in to Admin with those credentials.

Select one priced class, Deeksha program or recording per payment. Use an exact registered email or BY customer ID for account access. Guests can register for classes and Deeksha using their name, city, country and WhatsApp number. Select the WhatsApp calling code separately if it differs from their country of residence. Guest records do not create or authenticate a customer account. Recordings require a Google-linked account and retain their original deletion deadline.

Staff must verify receipt of the full INR fee and customer consent before confirming. Cash, UPI and bank transfers are recorded manually. UPI and bank transfers require a unique transaction reference. Confirmation gives immediate access without creating a Razorpay order. Staff see their own latest 100 receipts. Admin sees the latest 100 across staff, plus class and Deeksha entries under Payments. No message is automatically sent.

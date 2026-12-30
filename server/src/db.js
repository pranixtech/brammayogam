import pg from 'pg'
import { config } from './config.js'
import { deekshaProgramSeeds } from './data/deekshaPrograms.js'
import { DEFAULT_AADHI_NATHAR_DESCRIPTION } from './data/spiritualImage.js'

const { Pool } = pg

export const pool = new Pool({ connectionString: config.databaseUrl })

const categories = [
  ['guru', 'Guru', 'Moments of guidance and spiritual presence.', 1],
  ['online-classes', 'Online Classes', 'Shared learning and online spiritual practice.', 2],
  ['annathanam', 'Annathanam', 'Service through food, care and compassion.', 3],
  ['others', 'Others', 'Gatherings, journeys and community moments.', 4],
]

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS photo_categories (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS photos (
      id BIGSERIAL PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES photo_categories(id) ON DELETE RESTRICT,
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      alt_text TEXT NOT NULL DEFAULT '',
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      width INTEGER,
      height INTEGER,
      file_size INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS photos_category_created_idx
      ON photos (category_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS youtube_videos (
      id BIGSERIAL PRIMARY KEY,
      youtube_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS youtube_videos_created_idx
      ON youtube_videos (created_at DESC);

    CREATE TABLE IF NOT EXISTS homepage_youtube_videos (
      id BIGSERIAL PRIMARY KEY,
      youtube_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS homepage_youtube_videos_created_idx
      ON homepage_youtube_videos (created_at DESC);

    CREATE TABLE IF NOT EXISTS homepage_hero_images (
      id BIGSERIAL PRIMARY KEY,
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS homepage_hero_images_created_idx
      ON homepage_hero_images (created_at ASC, id ASC);

    CREATE TABLE IF NOT EXISTS guru_interview_videos (
      id BIGSERIAL PRIMARY KEY,
      youtube_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS guru_interview_videos_created_idx
      ON guru_interview_videos (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS homepage_spiritual_image (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      file_name TEXT UNIQUE,
      original_name TEXT,
      file_size BIGINT,
      description TEXT NOT NULL DEFAULT '',
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Preserve the existing first slide when upgrading the single-image table.
    ALTER TABLE homepage_spiritual_image DROP CONSTRAINT IF EXISTS homepage_spiritual_image_id_check;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'homepage_spiritual_image'::regclass
                     AND conname = 'spiritual_slide_slot') THEN
        ALTER TABLE homepage_spiritual_image ADD CONSTRAINT spiritual_slide_slot CHECK (id BETWEEN 1 AND 3);
      END IF;
    END $$;

    ALTER TABLE homepage_spiritual_image
      ALTER COLUMN file_name DROP NOT NULL,
      ALTER COLUMN original_name DROP NOT NULL,
      ALTER COLUMN file_size DROP NOT NULL;

    ALTER TABLE homepage_spiritual_image
      ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

    CREATE TABLE IF NOT EXISTS upcoming_activities (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS upcoming_activities_created_idx
      ON upcoming_activities (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS upcoming_classes (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      meeting_url TEXT NOT NULL DEFAULT '',
      fee_amount NUMERIC(10, 2) CHECK (fee_amount > 0),
      fee_usd NUMERIC(10, 2) CHECK (fee_usd > 0),
      non_refundable BOOLEAN NOT NULL DEFAULT FALSE,
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS upcoming_classes_created_idx
      ON upcoming_classes (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS homepage_ads (
      id BIGSERIAL PRIMARY KEY,
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS homepage_ads_created_idx
      ON homepage_ads (created_at ASC, id ASC);

    CREATE TABLE IF NOT EXISTS site_entry_popup (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      class_id BIGINT UNIQUE REFERENCES upcoming_classes(id) ON DELETE CASCADE,
      file_name TEXT UNIQUE,
      original_name TEXT,
      file_size BIGINT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE site_entry_popup
      ADD COLUMN IF NOT EXISTS class_id BIGINT REFERENCES upcoming_classes(id) ON DELETE CASCADE;

    ALTER TABLE site_entry_popup
      ALTER COLUMN file_name DROP NOT NULL,
      ALTER COLUMN original_name DROP NOT NULL,
      ALTER COLUMN file_size DROP NOT NULL;

    CREATE TABLE IF NOT EXISTS quote_images (
      id BIGSERIAL PRIMARY KEY,
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS annathanam_contributions (
      id BIGSERIAL PRIMARY KEY,
      quote TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
      file_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS annathanam_contributions_created_idx
      ON annathanam_contributions (created_at ASC, id ASC);

    CREATE TABLE IF NOT EXISTS donation_settings (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      organization_name TEXT NOT NULL,
      upi_id TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      account_name TEXT NOT NULL,
      account_number TEXT NOT NULL,
      ifsc TEXT NOT NULL,
      swift_code TEXT NOT NULL DEFAULT '',
      branch TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE donation_settings ADD COLUMN IF NOT EXISTS qr_file_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE donation_settings ADD COLUMN IF NOT EXISTS swift_code TEXT NOT NULL DEFAULT '';

    INSERT INTO donation_settings
      (id, organization_name, upi_id, bank_name, account_name, account_number, ifsc, branch, account_type)
    VALUES
      (1, 'Brahmam Foundation', '7904705601@axl', 'YOUR BANK', 'Brahmam Foundation', '000000000000', 'ABCD0123456', 'YOUR BRANCH', 'Savings')
    ON CONFLICT (id) DO NOTHING;

    UPDATE donation_settings
       SET upi_id = '7904705601@axl', updated_at = NOW()
     WHERE id = 1 AND upi_id = 'organization@upi';

    CREATE TABLE IF NOT EXISTS donations (
      id BIGSERIAL PRIMARY KEY,
      donor_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 1 AND amount <= 500000),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('UPI', 'BANK_TRANSFER')),
      utr_number TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
      verified_by TEXT,
      verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS donations_utr_unique_idx ON donations (LOWER(utr_number));
    CREATE INDEX IF NOT EXISTS donations_status_idx ON donations (status);
    CREATE INDEX IF NOT EXISTS donations_created_idx ON donations (created_at DESC);

    CREATE TABLE IF NOT EXISTS class_registrations (
      id BIGSERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS class_registrations_created_idx
      ON class_registrations (created_at DESC, id DESC);

    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS class_id BIGINT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS class_title TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(10, 2);
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payer_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS attendee_relation TEXT NOT NULL DEFAULT 'SELF';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS attendee_phone TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS non_refundable BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_screenshot_file_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_verified_by TEXT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_status_updated_by TEXT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS payment_status_updated_at TIMESTAMPTZ;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_status TEXT NOT NULL DEFAULT 'NOT_REQUESTED'
      CHECK (whatsapp_confirmation_status IN ('NOT_REQUESTED', 'PENDING', 'SENDING', 'SENT', 'FAILED'));
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_attempts INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_message_id TEXT;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_error TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_attempted_at TIMESTAMPTZ;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS whatsapp_confirmation_sent_at TIMESTAMPTZ;

    CREATE UNIQUE INDEX IF NOT EXISTS class_registrations_razorpay_order_unique_idx
      ON class_registrations (razorpay_order_id) WHERE razorpay_order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS class_registrations_razorpay_payment_unique_idx
      ON class_registrations (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS class_registrations_payment_status_idx
      ON class_registrations (payment_status, created_at DESC);
    CREATE INDEX IF NOT EXISTS class_registrations_whatsapp_confirmation_idx
      ON class_registrations (whatsapp_confirmation_status, created_at)
      WHERE whatsapp_confirmation_status IN ('PENDING', 'FAILED');

    CREATE TABLE IF NOT EXISTS visitor_feedback (
      id BIGSERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      rating INTEGER CHECK (rating BETWEEN 1 AND 5),
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS visitor_feedback_created_idx
      ON visitor_feedback (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS published_feedback (
      id BIGSERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      role_or_location TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
      message TEXT NOT NULL,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT '';
    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS original_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT '';
    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS file_size BIGINT NOT NULL DEFAULT 0;

    CREATE INDEX IF NOT EXISTS published_feedback_created_idx
      ON published_feedback (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS deeksha_programs (
      id BIGSERIAL PRIMARY KEY,
      seed_key TEXT UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      meeting_url TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      original_name TEXT NOT NULL DEFAULT '',
      file_size BIGINT NOT NULL DEFAULT 0,
      fee_amount NUMERIC(10, 2) CHECK (fee_amount > 0),
      fee_usd NUMERIC(10, 2) CHECK (fee_usd > 0),
      non_refundable BOOLEAN NOT NULL DEFAULT FALSE,
      benefits JSONB NOT NULL DEFAULT '[]'::jsonb,
      translations JSONB NOT NULL DEFAULT '{}'::jsonb,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_published BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS deeksha_programs_public_idx
      ON deeksha_programs (is_published, sort_order, id);

    ALTER TABLE photos ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE youtube_videos ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE homepage_youtube_videos ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE guru_interview_videos ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE homepage_spiritual_image ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE upcoming_activities ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE annathanam_contributions ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE published_feedback ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;

    CREATE TABLE IF NOT EXISTS deeksha_submissions (
      id BIGSERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      selected_programs JSONB NOT NULL,
      fee_amount NUMERIC(10, 2),
      non_refundable BOOLEAN NOT NULL DEFAULT FALSE,
      amount_paise INTEGER,
      currency TEXT NOT NULL DEFAULT 'INR',
      payment_method TEXT NOT NULL DEFAULT '',
      payment_status TEXT NOT NULL DEFAULT '',
      payment_verified_by TEXT,
      payment_verified_at TIMESTAMPTZ,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS deeksha_submissions_created_idx
      ON deeksha_submissions (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS user_accounts (
      id BIGSERIAL PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone TEXT UNIQUE,
      email TEXT,
      city TEXT,
      country TEXT,
      password_hash TEXT,
      password_salt TEXT,
      phone_verified_at TIMESTAMPTZ,
      email_verified_at TIMESTAMPTZ,
      is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
      blocked_reason TEXT NOT NULL DEFAULT '',
      blocked_at TIMESTAMPTZ,
      blocked_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS personal_classes (
      id BIGSERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      country TEXT NOT NULL,
      inr_paise INTEGER NOT NULL CHECK (inr_paise BETWEEN 100 AND 50000000),
      expires_on DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      user_id BIGINT REFERENCES user_accounts(id),
      checkout_at TIMESTAMPTZ,
      amount INTEGER CHECK (amount > 0),
      currency TEXT,
      fee_amount NUMERIC(12,3),
      invoice_id TEXT UNIQUE,
      razorpay_order_id TEXT UNIQUE,
      razorpay_payment_id TEXT UNIQUE,
      paid_at TIMESTAMPTZ
    );
    ALTER TABLE personal_classes
      ADD COLUMN IF NOT EXISTS guest_key TEXT,
      ADD COLUMN IF NOT EXISTS guest_name TEXT,
      ADD COLUMN IF NOT EXISTS guest_phone TEXT,
      ADD COLUMN IF NOT EXISTS guest_city TEXT;
    CREATE INDEX IF NOT EXISTS personal_classes_user_idx ON personal_classes(user_id);

    ALTER TABLE donations ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL;
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS attended_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS class_attendance_idx ON class_registrations (user_id, class_id)
      WHERE attended_at IS NOT NULL;

    CREATE TABLE IF NOT EXISTS class_recordings (
      id BIGSERIAL PRIMARY KEY,
      class_id BIGINT NOT NULL REFERENCES upcoming_classes(id) ON DELETE RESTRICT,
      title TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS recording_access_grants (
      recording_id BIGINT NOT NULL REFERENCES class_recordings(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
      granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      granted_by TEXT NOT NULL,
      PRIMARY KEY (recording_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS staff_accounts (
      id BIGSERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE staff_accounts ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS staff_signup_codes (
      phone TEXT PRIMARY KEY,
      id UUID NOT NULL UNIQUE,
      digest TEXT NOT NULL,
      created_by TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS staff_receipts (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES staff_accounts(id),
      kind TEXT NOT NULL CHECK (kind IN ('class','deeksha','recording')),
      item_id BIGINT NOT NULL,
      title TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      user_id BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
      amount NUMERIC(10,2) NOT NULL,
      method TEXT NOT NULL,
      reference TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    -- Store the unique bank reference once. Only one complementary receipt can share it.
    ALTER TABLE staff_receipts ADD COLUMN IF NOT EXISTS shared_receipt_id BIGINT REFERENCES staff_receipts(id)
      CHECK (shared_receipt_id IS NULL OR (shared_receipt_id <> id AND reference IS NULL AND kind IN ('class','deeksha')));
    ALTER TABLE staff_receipts ADD COLUMN IF NOT EXISTS linked_by_admin TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS staff_shared_receipt_idx ON staff_receipts(shared_receipt_id)
      WHERE shared_receipt_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS staff_receipts_recent_idx ON staff_receipts(staff_id, id DESC);
    ALTER TABLE class_registrations ADD COLUMN IF NOT EXISTS staff_receipt_id BIGINT REFERENCES staff_receipts(id);
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS staff_receipt_id BIGINT REFERENCES staff_receipts(id);
    ALTER TABLE recording_access_grants ADD COLUMN IF NOT EXISTS staff_receipt_id BIGINT REFERENCES staff_receipts(id);
    CREATE INDEX IF NOT EXISTS class_recordings_class_idx ON class_recordings (class_id, created_at DESC);
    ALTER TABLE class_recordings ADD COLUMN IF NOT EXISTS cover_file_name TEXT;
    ALTER TABLE class_recordings ADD COLUMN IF NOT EXISTS price_inr INTEGER CHECK (price_inr >= 0);
    ALTER TABLE class_recordings ADD COLUMN IF NOT EXISTS price_usd INTEGER CHECK (price_usd >= 100);
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS recordings_delete_at TIMESTAMPTZ;
    -- Copy previous playlist deadlines once, including NULL for videos kept indefinitely.
    -- Set the default afterwards so the migration never starts a new timer for old videos.
    DO $migration$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'class_recordings'::regclass AND attname = 'delete_at' AND NOT attisdropped
      ) THEN
        ALTER TABLE class_recordings ADD COLUMN delete_at TIMESTAMPTZ;
        UPDATE class_recordings v SET delete_at = c.recordings_delete_at
          FROM upcoming_classes c WHERE c.id = v.class_id AND c.recordings_delete_at IS NOT NULL;
        ALTER TABLE class_recordings ALTER COLUMN delete_at SET DEFAULT (NOW() + INTERVAL '168 hours');
      END IF;
    END
    $migration$;
    CREATE INDEX IF NOT EXISTS class_recordings_delete_idx ON class_recordings (delete_at) WHERE delete_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS recording_file_deletions (file_name TEXT PRIMARY KEY);

    CREATE TABLE IF NOT EXISTS recording_offers (
      class_id BIGINT PRIMARY KEY REFERENCES upcoming_classes(id) ON DELETE RESTRICT,
      code TEXT NOT NULL UNIQUE,
      access_id UUID NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      price_inr INTEGER CHECK (price_inr >= 0),
      price_usd INTEGER CHECK (price_usd IS NULL OR (price_usd >= 100 AND price_inr > 0))
    );
    ALTER TABLE recording_offers ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
    -- Keep inherited session prices (including free access) when codes are renewed.
    ALTER TABLE recording_offers ALTER COLUMN price_inr DROP NOT NULL;
    UPDATE class_recordings v SET price_inr = o.price_inr
      FROM recording_offers o WHERE v.class_id = o.class_id AND v.price_inr IS NULL AND o.price_inr IS NOT NULL;
    CREATE TABLE IF NOT EXISTS recording_orders (
      order_id TEXT PRIMARY KEY,
      class_id BIGINT NOT NULL REFERENCES upcoming_classes(id) ON DELETE RESTRICT,
      user_id BIGINT NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
      amount INTEGER NOT NULL CHECK (amount > 0),
      currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
      payment_id TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      paid_at TIMESTAMPTZ,
      CHECK ((payment_id IS NULL) = (paid_at IS NULL))
    );
    ALTER TABLE recording_orders DROP CONSTRAINT IF EXISTS recording_orders_currency_check;
    ALTER TABLE recording_orders ADD CONSTRAINT recording_orders_currency_check CHECK (currency ~ '^[A-Z]{3}$');
    CREATE INDEX IF NOT EXISTS recording_orders_user_idx ON recording_orders (user_id, class_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS recording_orders_class_idx ON recording_orders (class_id, created_at DESC);
    -- Keep receipts after video deletion. Freeze old class passes at migration so they never grant future uploads.
    ALTER TABLE recording_orders ADD COLUMN IF NOT EXISTS recording_id BIGINT;
    ALTER TABLE recording_orders ADD COLUMN IF NOT EXISTS recording_title TEXT;
    ALTER TABLE recording_orders ADD COLUMN IF NOT EXISTS legacy_recording_ids BIGINT[];
    UPDATE recording_orders p SET legacy_recording_ids = ARRAY(
      SELECT v.id FROM class_recordings v WHERE v.class_id = p.class_id
    ) WHERE recording_id IS NULL AND legacy_recording_ids IS NULL;

    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(10, 2);
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS non_refundable BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS amount_paise INTEGER;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR';
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS payment_verified_by TEXT;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_status TEXT NOT NULL DEFAULT 'NOT_REQUESTED'
      CHECK (whatsapp_confirmation_status IN ('NOT_REQUESTED', 'PENDING', 'SENDING', 'SENT', 'FAILED'));
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_attempts INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_message_id TEXT;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_error TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_attempted_at TIMESTAMPTZ;
    ALTER TABLE deeksha_submissions ADD COLUMN IF NOT EXISTS whatsapp_confirmation_sent_at TIMESTAMPTZ;
    UPDATE deeksha_submissions
      SET whatsapp_confirmation_status = 'PENDING'
      WHERE payment_method = 'RAZORPAY'
        AND payment_status = 'VERIFIED'
        AND whatsapp_confirmation_status = 'NOT_REQUESTED';
    CREATE INDEX IF NOT EXISTS class_registrations_user_created_idx ON class_registrations (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS deeksha_submissions_user_created_idx ON deeksha_submissions (user_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS deeksha_submissions_razorpay_order_unique_idx
      ON deeksha_submissions (razorpay_order_id) WHERE razorpay_order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS deeksha_submissions_razorpay_payment_unique_idx
      ON deeksha_submissions (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS deeksha_submissions_payment_status_idx
      ON deeksha_submissions (payment_status, created_at DESC);
    CREATE INDEX IF NOT EXISTS deeksha_verified_phone_idx
      ON deeksha_submissions (phone) WHERE payment_status = 'VERIFIED';
    CREATE INDEX IF NOT EXISTS deeksha_submissions_whatsapp_confirmation_idx
      ON deeksha_submissions (whatsapp_confirmation_status, created_at)
      WHERE whatsapp_confirmation_status IN ('PENDING', 'FAILED');

    CREATE TABLE IF NOT EXISTS deeksha_payment_orders (
      id UUID PRIMARY KEY,
      user_id BIGINT REFERENCES user_accounts(id) ON DELETE RESTRICT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      selected_programs JSONB NOT NULL,
      fee_amount NUMERIC(10, 2) NOT NULL CHECK (fee_amount > 0),
      non_refundable BOOLEAN NOT NULL DEFAULT FALSE,
      amount_paise INTEGER NOT NULL CHECK (amount_paise >= 100),
      currency TEXT NOT NULL DEFAULT 'INR',
      razorpay_order_id TEXT NOT NULL UNIQUE,
      razorpay_payment_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'VERIFIED', 'FAILED')),
      submission_id BIGINT UNIQUE REFERENCES deeksha_submissions(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verified_at TIMESTAMPTZ
    );

    ALTER TABLE deeksha_payment_orders ALTER COLUMN user_id DROP NOT NULL;
    CREATE INDEX IF NOT EXISTS deeksha_payment_orders_user_created_idx
      ON deeksha_payment_orders (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS deeksha_payment_orders_status_created_idx
      ON deeksha_payment_orders (status, created_at DESC);

    CREATE TABLE IF NOT EXISTS deeksha_enrollments (
      user_id BIGINT NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
      program_id BIGINT NOT NULL REFERENCES deeksha_programs(id) ON DELETE RESTRICT,
      submission_id BIGINT NOT NULL REFERENCES deeksha_submissions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, program_id)
    );

    CREATE INDEX IF NOT EXISTS deeksha_enrollments_submission_idx
      ON deeksha_enrollments (submission_id);

    CREATE TABLE IF NOT EXISTS class_link_defaults (
      class_id BIGINT PRIMARY KEY REFERENCES upcoming_classes(id) ON DELETE CASCADE,
      class_date TEXT NOT NULL,
      class_time TEXT NOT NULL,
      meeting_url TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS class_link_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      batch_id UUID NOT NULL,
      registration_id BIGINT NOT NULL REFERENCES class_registrations(id) ON DELETE CASCADE,
      class_id BIGINT NOT NULL,
      recipient TEXT NOT NULL,
      attendee TEXT NOT NULL,
      title TEXT NOT NULL,
      class_date TEXT NOT NULL,
      class_time TEXT NOT NULL,
      meeting_url TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN
        ('QUEUED','SENDING','ACCEPTED','SENT','DELIVERED','READ','FAILED','UNKNOWN')),
      message_id TEXT UNIQUE,
      error TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    -- An invite targets either a class registration or one program in a Deeksha submission.
    ALTER TABLE class_link_messages ADD COLUMN IF NOT EXISTS deeksha_submission_id BIGINT REFERENCES deeksha_submissions(id) ON DELETE CASCADE;
    ALTER TABLE class_link_messages ADD COLUMN IF NOT EXISTS deeksha_program_id BIGINT;
    ALTER TABLE class_link_messages ALTER COLUMN registration_id DROP NOT NULL, ALTER COLUMN class_id DROP NOT NULL;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='class_link_messages'::regclass AND conname='invite_target') THEN
        ALTER TABLE class_link_messages ADD CONSTRAINT invite_target CHECK (
          (registration_id IS NOT NULL AND class_id IS NOT NULL AND deeksha_submission_id IS NULL AND deeksha_program_id IS NULL)
          OR (registration_id IS NULL AND class_id IS NULL AND deeksha_submission_id IS NOT NULL AND deeksha_program_id IS NOT NULL));
      END IF;
    END $$;
    CREATE UNIQUE INDEX IF NOT EXISTS deeksha_link_active_idx ON class_link_messages (deeksha_submission_id,deeksha_program_id)
      WHERE status IN ('QUEUED','SENDING') AND deeksha_submission_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS deeksha_link_latest_idx ON class_link_messages (deeksha_submission_id,deeksha_program_id,created_at DESC)
      WHERE deeksha_submission_id IS NOT NULL;
    ALTER TABLE class_link_messages ADD COLUMN IF NOT EXISTS join_token UUID;
    ALTER TABLE class_link_messages ADD COLUMN IF NOT EXISTS use_invite_url BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE UNIQUE INDEX IF NOT EXISTS class_link_join_token_idx ON class_link_messages (join_token)
      WHERE join_token IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS class_link_active_idx ON class_link_messages (registration_id)
      WHERE status IN ('QUEUED', 'SENDING');
    CREATE INDEX IF NOT EXISTS class_link_latest_idx ON class_link_messages (registration_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS class_link_batch_idx ON class_link_messages (batch_id);

    CREATE TABLE IF NOT EXISTS class_registration_payment_orders (
      id UUID PRIMARY KEY,
      user_id BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      city TEXT NOT NULL,
      country TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      class_id BIGINT NOT NULL REFERENCES upcoming_classes(id) ON DELETE RESTRICT,
      class_title TEXT NOT NULL,
      fee_amount NUMERIC(10, 2) NOT NULL CHECK (fee_amount > 0),
      non_refundable BOOLEAN NOT NULL DEFAULT FALSE,
      amount_paise INTEGER NOT NULL CHECK (amount_paise >= 100),
      currency TEXT NOT NULL DEFAULT 'INR',
      razorpay_order_id TEXT NOT NULL UNIQUE,
      razorpay_payment_id TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'VERIFIED', 'FAILED')),
      registration_id BIGINT UNIQUE REFERENCES class_registrations(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verified_at TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS class_registration_payment_orders_user_created_idx
      ON class_registration_payment_orders (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS class_registration_payment_orders_status_created_idx
      ON class_registration_payment_orders (status, created_at DESC);
    ALTER TABLE class_registration_payment_orders ADD COLUMN IF NOT EXISTS payer_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_registration_payment_orders ADD COLUMN IF NOT EXISTS attendee_relation TEXT NOT NULL DEFAULT 'SELF';
    ALTER TABLE class_registration_payment_orders ADD COLUMN IF NOT EXISTS attendee_phone TEXT NOT NULL DEFAULT '';
    ALTER TABLE recording_orders ADD COLUMN IF NOT EXISTS invoice_id TEXT;
    ALTER TABLE class_registration_payment_orders ADD COLUMN IF NOT EXISTS invoice_id TEXT;
    ALTER TABLE deeksha_payment_orders ADD COLUMN IF NOT EXISTS invoice_id TEXT;
    ALTER TABLE class_registration_payment_orders ALTER COLUMN user_id DROP NOT NULL;
    DO $migration$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'class_registration_payment_orders_user_id_fkey'
          AND confdeltype <> 'n'
      ) THEN
        ALTER TABLE class_registration_payment_orders
          DROP CONSTRAINT class_registration_payment_orders_user_id_fkey;
        ALTER TABLE class_registration_payment_orders
          ADD CONSTRAINT class_registration_payment_orders_user_id_fkey
          FOREIGN KEY (user_id) REFERENCES user_accounts(id) ON DELETE SET NULL;
      END IF;
    END
    $migration$;

    CREATE TABLE IF NOT EXISTS user_otp_challenges (
      id UUID PRIMARY KEY,
      phone TEXT,
      email TEXT,
      city TEXT,
      country TEXT,
      password_hash TEXT,
      password_salt TEXT,
      delivery_channel TEXT NOT NULL DEFAULT 'SMS' CHECK (delivery_channel IN ('SMS', 'EMAIL')),
      purpose TEXT NOT NULL CHECK (purpose IN ('LOGIN', 'REGISTER')),
      full_name TEXT NOT NULL DEFAULT '',
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS user_otp_challenges_phone_idx
      ON user_otp_challenges (phone, created_at DESC);
    CREATE INDEX IF NOT EXISTS user_otp_challenges_expiry_idx
      ON user_otp_challenges (expires_at);
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS email TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS firebase_uid TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS city TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS country TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS password_hash TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS password_salt TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS registration_code TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS blocked_reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS blocked_by TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_status TEXT NOT NULL DEFAULT 'NOT_REQUESTED'
      CHECK (welcome_whatsapp_status IN ('NOT_REQUESTED', 'PENDING', 'SENDING', 'SENT', 'FAILED'));
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_attempts INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_message_id TEXT;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_error TEXT NOT NULL DEFAULT '';
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_attempted_at TIMESTAMPTZ;
    ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS welcome_whatsapp_sent_at TIMESTAMPTZ;
    ALTER TABLE user_accounts ALTER COLUMN phone DROP NOT NULL;
    ALTER TABLE user_accounts ALTER COLUMN phone_verified_at DROP NOT NULL;
    ALTER TABLE user_accounts ALTER COLUMN phone_verified_at DROP DEFAULT;
    UPDATE user_accounts
       SET whatsapp_number = phone
     WHERE whatsapp_number IS NULL
       AND phone IS NOT NULL;
    UPDATE user_accounts
       SET registration_code = 'BY' || CASE
         WHEN id < 10000 THEN lpad(id::text, 4, '0')
         ELSE id::text
       END
     WHERE registration_code IS NULL OR btrim(registration_code) = '';
    ALTER TABLE user_accounts ALTER COLUMN registration_code SET NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS user_accounts_registration_code_unique_idx
      ON user_accounts (registration_code);
    CREATE INDEX IF NOT EXISTS user_accounts_welcome_whatsapp_idx
      ON user_accounts (welcome_whatsapp_status, created_at)
      WHERE welcome_whatsapp_status IN ('PENDING', 'FAILED');
    CREATE OR REPLACE FUNCTION maintain_user_registration_code()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $registration_code$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        NEW.registration_code := 'BY' || CASE
          WHEN NEW.id < 10000 THEN lpad(NEW.id::text, 4, '0')
          ELSE NEW.id::text
        END;
      ELSIF NEW.registration_code IS DISTINCT FROM OLD.registration_code THEN
        RAISE EXCEPTION 'A user registration code cannot be changed.';
      END IF;
      RETURN NEW;
    END;
    $registration_code$;
    DROP TRIGGER IF EXISTS user_accounts_registration_code_guard ON user_accounts;
    CREATE TRIGGER user_accounts_registration_code_guard
      BEFORE INSERT OR UPDATE ON user_accounts
      FOR EACH ROW EXECUTE FUNCTION maintain_user_registration_code();
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS email TEXT;
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS city TEXT;
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS country TEXT;
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS password_hash TEXT;
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS password_salt TEXT;
    ALTER TABLE user_otp_challenges ALTER COLUMN phone DROP NOT NULL;
    ALTER TABLE user_otp_challenges ADD COLUMN IF NOT EXISTS delivery_channel TEXT NOT NULL DEFAULT 'SMS';
    ALTER TABLE user_otp_challenges DROP CONSTRAINT IF EXISTS user_otp_challenges_delivery_channel_check;
    UPDATE user_otp_challenges SET delivery_channel = 'SMS' WHERE delivery_channel = 'WHATSAPP';
    ALTER TABLE user_otp_challenges ALTER COLUMN delivery_channel SET DEFAULT 'SMS';
    ALTER TABLE user_otp_challenges
      ADD CONSTRAINT user_otp_challenges_delivery_channel_check
      CHECK (delivery_channel IN ('SMS', 'EMAIL'));
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS meeting_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(10, 2) CHECK (fee_amount > 0);
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS fee_usd NUMERIC(10, 2) CHECK (fee_usd > 0);
    ALTER TABLE upcoming_classes ADD COLUMN IF NOT EXISTS non_refundable BOOLEAN NOT NULL DEFAULT FALSE;
    UPDATE upcoming_classes
       SET fee_amount = 999.00, non_refundable = TRUE
     WHERE fee_amount IS NULL
       AND lower(btrim(title)) IN ('5 days class', '5 days classes');
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS meeting_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS original_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS file_size BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(10, 2);
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS fee_usd NUMERIC(10, 2) CHECK (fee_usd > 0);
    ALTER TABLE class_registration_payment_orders DROP CONSTRAINT IF EXISTS class_registration_payment_orders_currency_check;
    ALTER TABLE class_registration_payment_orders ADD CONSTRAINT class_registration_payment_orders_currency_check CHECK (currency ~ '^[A-Z]{3}$');
    ALTER TABLE deeksha_payment_orders DROP CONSTRAINT IF EXISTS deeksha_payment_orders_currency_check;
    ALTER TABLE deeksha_payment_orders ADD CONSTRAINT deeksha_payment_orders_currency_check CHECK (currency ~ '^[A-Z]{3}$');
    ALTER TABLE deeksha_programs ADD COLUMN IF NOT EXISTS non_refundable BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE UNIQUE INDEX IF NOT EXISTS user_accounts_email_lower_unique_idx
      ON user_accounts (lower(email)) WHERE email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS user_accounts_firebase_uid_unique_idx
      ON user_accounts (firebase_uid) WHERE firebase_uid IS NOT NULL;

    CREATE TABLE IF NOT EXISTS admin_credentials (
      username TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS admin_credentials_username_lower_idx
      ON admin_credentials (lower(username));
  `)

  // Scope this support adjustment to an existing Google account and the unique
  // session shown on the catalog screen. Never create or modify a payment.
  if (Date.now() < Date.parse('2027-01-01T17:54:00+05:30')) {
    const grant = await pool.query(`
      WITH recipient AS (
        SELECT id FROM user_accounts
        WHERE firebase_uid IS NOT NULL AND NOT is_blocked
          AND created_at < TIMESTAMPTZ '2026-12-26 13:10:00+05:30'
          AND encode(sha256(convert_to('recording-support-20261226:' || lower(trim(email)), 'UTF8')), 'hex')
              = '1248916ef89ff61d5d07e1ee10af7819f33c7fda548f2f25e807c49c8db550f6'
      ), session_match AS (
        SELECT v.id FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
        WHERE lower(regexp_replace(trim(c.title), '[[:space:]]+', ' ', 'g')) = '3 days class'
          AND lower(regexp_replace(trim(v.title), '[[:space:]]+', ' ', 'g')) = 'day one class 22/12/2026'
          AND v.delete_at >= TIMESTAMPTZ '2027-01-01 17:53:00+05:30'
          AND v.delete_at < TIMESTAMPTZ '2027-01-01 17:54:00+05:30'
          AND v.delete_at > NOW()
      )
      INSERT INTO recording_access_grants (recording_id, user_id, granted_by)
      SELECT s.id, r.id, 'support-20261226-day-one'
      FROM session_match s CROSS JOIN recipient r
      WHERE (SELECT count(*) FROM session_match) = 1 AND (SELECT count(*) FROM recipient) = 1
        AND NOT EXISTS (SELECT 1 FROM recording_access_grants WHERE granted_by = 'support-20261226-day-one')
      ON CONFLICT DO NOTHING
    `)
    if (grant.rowCount) console.log('Applied single-session recording support adjustment')
  }

  await pool.query(
    `INSERT INTO homepage_spiritual_image (id, description)
     VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE
       SET description = CASE
         WHEN btrim(homepage_spiritual_image.description) = '' THEN EXCLUDED.description
         ELSE homepage_spiritual_image.description
       END`,
    [DEFAULT_AADHI_NATHAR_DESCRIPTION],
  )

  for (const [id, label, description, sortOrder] of categories) {
    await pool.query(
      `INSERT INTO photo_categories (id, label, description, sort_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
       SET label = EXCLUDED.label,
           description = EXCLUDED.description,
           sort_order = EXCLUDED.sort_order`,
      [id, label, description, sortOrder],
    )
  }

  for (const [index, program] of deekshaProgramSeeds.entries()) {
    await pool.query(
      `INSERT INTO deeksha_programs
        (seed_key, title, subtitle, description, benefits, sort_order, is_published)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, TRUE)
       ON CONFLICT (seed_key) DO NOTHING`,
      [program.key, program.title, program.subtitle, program.description, JSON.stringify(program.benefits), index + 1],
    )
  }
}

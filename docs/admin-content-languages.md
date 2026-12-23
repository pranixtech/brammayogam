# Admin-managed content languages

Admin text is stored separately under `translations.en` and `translations.ta`.
The public language selector switches titles, descriptions, captions, alt text,
quotes, class benefits and Deeksha benefits without reloading the page. Class and Deeksha titles
also follow the selected language in account dashboards and payment checkout.

## Editing content

- Classes, Annathanam, Deeksha, feedback and Aadhi Nathar have separate English
  and Tamil inputs in their editors.
- Existing activities, photos and all three video lists have an **Edit Tamil /
  English** action, so translations can be added without uploading media again.
- Required titles must be provided in both languages. For an optional text field,
  supply both versions or leave both empty. Deeksha benefits accept up to 30
  entries per language, each at most 500 characters.
- In Upcoming Classes, add up to 30 English and Tamil benefit pairs. Each
  editor supports bold, italics, underline, strikethrough and lists. Drag the
  bottom edge to increase the writing area. There is no character limit per
  benefit. The combined class translations and formatting must fit in 10 MB.
  Remove a pair and save the class to delete that benefit in both languages.
- Existing single-language records continue to display their original text until
  translations are entered. Editors leave the missing translation empty rather
  than presenting the original as a translation. No automatic translation service
  is used.

Uploaded image/video/audio contents are shared between languages. Words embedded
inside an image, and speech in recordings, are not translated. User names, contact
details, banking identifiers, payment records and meeting URLs remain shared.

## Database compatibility

API startup adds `translations JSONB NOT NULL DEFAULT '{}'::jsonb` to the ten
content tables using idempotent migrations in `server/src/db.js`. Existing legacy
columns are retained for compatibility and payment history. Saving bilingual
content also updates the legacy display field. No existing content is deleted.

## Local verification

```sh
npm run check
node --test server/src/localizedContent.test.js
```

The focused tests cover language selection, legacy fallback, missing translations,
list validation, admin authentication and the content update allowlist. The route
test stubs database calls; it does not modify a database or contact production.

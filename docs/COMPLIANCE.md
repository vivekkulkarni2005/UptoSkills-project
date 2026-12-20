# Compliance checklist: scraped leads and cold email

This is an engineering checklist, not legal advice. Ask a lawyer before sending campaigns.

## Where lead data comes from
- The default scraper engine reads LinkedIn guest search pages (`SCRAPER_ENGINE=linkedin`). Automated access to LinkedIn is restricted by its Terms of Service, and the pages can change or block you at any time. Prefer a licensed data source or an official API for production, or set `SCRAPER_ENGINE=serper` to avoid LinkedIn.
- `scraper/leads_with_hr.xlsx` holds real HR contacts. It is gitignored; keep it out of public repositories and backups.
- Each lead already has a coarse `source` (enum on the `Lead` model). For scraped leads also keep the specific origin (page URL or search used) so that access and "where did you get my data" requests can be answered.

## Laws that usually apply (check the ones for your recipients)
- **India (DPDP Act 2023):** personal data needs a lawful basis (usually consent), a clear purpose, and a way to withdraw consent and request erasure.
- **EU/UK (GDPR / PECR):** B2B cold email to named individuals needs a lawful basis (often legitimate interest), a privacy notice at first contact, and an easy opt-out.
- **US (CAN-SPAM):** accurate sender and subject, a physical postal address, and an unsubscribe that is honored within 10 business days.

## What the app already does
- Unsubscribe tokens and a suppression list; complaint and bounce handling feed the suppression list.
- Organization data export (`/api/gdpr/export`) and account deletion (`DELETE /api/auth/me`). There is no per-lead erasure endpoint for a person who is not a user; see below.

## Still to do (product decisions)
- Put a postal address and a clear sender identity in every campaign template.
- Store the specific origin of scraped leads, and add a way to erase a lead (and add its address to the suppression list) when that person asks.
- Only email addresses you may lawfully contact; do not import purchased or harvested personal mailboxes.
- Rate-limit sending per mailbox and warm up new sending domains.

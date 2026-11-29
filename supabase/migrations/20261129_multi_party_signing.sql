-- Multi-party e-signing: one frozen document, any number of signers (1-8),
-- each with their own link. Used by the process-signature edge function and
-- rentals/cosign/. The single-signer rental, event and vehicle flows are
-- unchanged.
--
-- Both tables are service-role only (RLS on, no policies): they hold signing
-- tokens, the contract text and drawn signatures.

create table if not exists document_signings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  short_name text not null,
  document_html text not null,
  document_hash text not null,
  status text not null default 'sent' check (status in ('sent', 'completed', 'void')),
  from_name text not null,
  reply_to text not null,
  subject text not null,
  intro_html text not null default '',
  completion_note_html text not null default '',
  consent_law text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by text,
  completed_at timestamptz,
  executed_html text,
  executed_url text,
  completion_emailed_at timestamptz,
  -- Optional third party who gets one signed form (as a PDF) on completion:
  -- { email, subject, html, filename, title, short_name, paragraphs[], footnote }
  notify jsonb,
  notify_emailed_at timestamptz
);

-- Files sent with the invitation, kept so a resend sends the same ones and the
-- record shows what each signer received: [{ filename, content, sha256 }]
alter table document_signings add column if not exists attachments jsonb not null default '[]'::jsonb;

-- A signer's own phone, so it can't be given back as their emergency contact.
alter table document_signers add column if not exists phone text;

create table if not exists document_signers (
  id uuid primary key default gen_random_uuid(),
  signing_id uuid not null references document_signings(id) on delete restrict,
  position integer not null,
  name text not null,
  email text not null,
  role text not null,
  collect_emergency_contact boolean not null default false,
  token uuid not null unique,
  invited_at timestamptz,
  signed_at timestamptz,
  signature_data text,
  ip_address text,
  user_agent text,
  extra jsonb not null default '{}'::jsonb,
  unique (signing_id, position)
);

create unique index if not exists idx_document_signers_email
  on document_signers (signing_id, lower(email));

alter table document_signings enable row level security;
alter table document_signers enable row level security;
revoke all on document_signings from anon, authenticated;
revoke all on document_signers from anon, authenticated;

-- One audit row per completed document, so the PDF archiver on Alpuca picks
-- it up like any other signed agreement.
alter table signature_audit_log
  add column if not exists document_signing_id uuid references document_signings(id);

create unique index if not exists idx_signature_audit_unique_document_signing
  on signature_audit_log (document_signing_id)
  where document_signing_id is not null;

alter table signature_audit_log
  drop constraint if exists signature_audit_log_document_type_check;
alter table signature_audit_log
  add constraint signature_audit_log_document_type_check
  check (document_type = any (array['rental'::text, 'event'::text, 'vehicle_rental'::text, 'multi_party'::text]));

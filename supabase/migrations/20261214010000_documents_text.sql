-- ============================================================================
-- AI assistant, Step 17: the AI reads the text inside your PDFs
--
-- Adds to public.documents:
--   content_text     the text read from the PDF by the admin panel (in the
--                    staff member's browser) when it is uploaded, or with the
--                    "Read text" button. Empty ('') means the PDF has no text
--                    to read (for example a scanned photo of paper). NULL means
--                    it hasn't been read yet.
--   content_read_at  when the text was read.
--
-- The AI only ever gets a few matching paragraphs from On PDFs, with the same
-- Public / Guests only rules as sending the PDF (see documents.ts).
-- Who can read or change these columns is unchanged: active staff (the
-- existing documents policies). Visitors get nothing.
--
-- Additive only: no existing data is changed.
--
-- Rollback (only if ever needed):
--   alter table public.documents drop column if exists content_text,
--     drop column if exists content_read_at;
-- ============================================================================

alter table public.documents
  add column if not exists content_text    text,
  add column if not exists content_read_at timestamptz;

alter table public.documents drop constraint if exists documents_content_text_length;
alter table public.documents add constraint documents_content_text_length
  check (content_text is null or length(content_text) <= 100000);

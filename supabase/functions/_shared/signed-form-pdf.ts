/**
 * A small signed form as a PDF: the form's paragraphs, then each signature.
 * Used to send a third party (an HOA treasurer) only the form they need, not
 * the whole agreement it was signed with. Every page says "Page X of Y".
 */
import { PDFDocument, rgb, StandardFonts } from 'https://esm.sh/pdf-lib@1.17.1';

export interface FormSigner {
  role: string;
  name: string;
  signed_at: string | null;
  signature_data: string | null;
}

const WIDTH = 612;
const HEIGHT = 792;
const MARGIN = 64;

const UNSUPPORTED = /[^\x20-\x7E\xA0-\xFF‘’“”•–—…]/g;

/** The built-in fonts only cover WinAnsi; anything else becomes "?". */
function winAnsi(text: string): string {
  return text.replace(/\s+/g, ' ').replace(UNSUPPORTED, '?');
}

/** True when the built-in PDF fonts can print the text unchanged. */
export function isPrintable(text: string): boolean {
  return text.replace(/\s+/g, ' ').replace(UNSUPPORTED, '') === text.replace(/\s+/g, ' ');
}

/** Throws unless the data URL holds a PNG that can be placed in a PDF. */
export async function assertPng(dataUrl: string): Promise<void> {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
  const pdf = await PDFDocument.create();
  await pdf.embedPng(bytes);
  await pdf.save();
}

export async function buildSignedFormPdf(form: {
  title: string;
  short_name: string;
  paragraphs: string[];
  signers: FormSigner[];
  footnote?: string;
  /** Fixes the file's timestamps so a retry produces identical bytes. */
  date?: string;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const stamp = new Date(form.date || 0);
  pdf.setCreationDate(stamp);
  pdf.setModificationDate(stamp);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([WIDTH, HEIGHT]);
  let y = HEIGHT - MARGIN;

  const room = (needed: number) => {
    if (y - needed < MARGIN) {
      page = pdf.addPage([WIDTH, HEIGHT]);
      y = HEIGHT - MARGIN;
    }
  };

  const write = (text: string, font = regular, size = 10.5, indent = 0, gap = 8) => {
    const lines: string[] = [];
    let line = '';
    for (const word of winAnsi(text).split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > WIDTH - 2 * MARGIN - indent) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    for (const l of lines) {
      room(size * 1.4);
      y -= size * 1.4;
      page.drawText(l, { x: MARGIN + indent, y, size, font });
    }
    y -= gap;
  };

  write(form.title, bold, 13, 0, 14);
  for (const p of form.paragraphs) write(p, regular, 10.5, p.startsWith('•') ? 10 : 0);

  y -= 8;
  for (const s of form.signers) {
    room(104);
    write(`${s.role}: ${s.name}`, bold, 10.5, 0, 2);
    if (s.signature_data) {
      const bytes = Uint8Array.from(atob(s.signature_data.split(',')[1]), (c) => c.charCodeAt(0));
      const png = await pdf.embedPng(bytes);
      const scale = Math.min(220 / png.width, 55 / png.height, 1);
      y -= png.height * scale;
      page.drawImage(png, { x: MARGIN, y, width: png.width * scale, height: png.height * scale });
    } else {
      y -= 55;
    }
    const date = s.signed_at
      ? new Date(s.signed_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Los_Angeles' })
      : '(not yet signed)';
    write(`Signature date: ${date}`, regular, 9.5, 0, 10);
  }
  if (form.footnote) write(form.footnote, regular, 8.5);

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawText(winAnsi(form.short_name), { x: MARGIN, y: 36, size: 8, font: regular, color: rgb(0.4, 0.4, 0.4) });
    p.drawText(label, { x: WIDTH - MARGIN - regular.widthOfTextAtSize(label, 8), y: 36, size: 8, font: regular });
  });
  return await pdf.save();
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

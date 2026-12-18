// PostgreSQL btrim defaults to ASCII space. Match String.trim(), including
// line separators and nonbreaking spaces, for imported and legacy titles.
export const TITLE_TRIM =
  "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680" +
  "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a" +
  "\u2028\u2029\u202f\u205f\u3000\ufeff";

// Mirrors lower(normalize(btrim(..., TITLE_TRIM), NFC) COLLATE pg_catalog."unicode").
// Keep accents and internal spacing significant. Never rewrite the displayed text.
export function titleKey(title: string): string {
  return title.trim().normalize("NFC").toLowerCase();
}

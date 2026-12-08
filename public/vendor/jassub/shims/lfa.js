// Stand-in for lfa-ponyfill (D-135): no installed-font lookups (they need a
// permission prompt); JASSUB uses the fonts Baby Streams gives it.
export async function queryRemoteFonts() { return []; }
export async function queryLocalFonts() { return []; }

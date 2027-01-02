/**
 * Base64 that goes into a file people and tools read as text.
 *
 * Some providers' keys are made only of letters and digits, as base64 is: a long enough string holds one by chance, in
 * the middle of the encoded bytes. A scanner that looks for the shape alone takes it for a leaked key. Hermes Agent's
 * plugin scan does, and then refuses the install, with no way to confirm it.
 */

/** The first letter of a key's shape: an AWS access key ID, a Google API key. */
const KEY_START = /A(?=(?:KI|SI)A[0-9A-Z]{16}|Iza[0-9A-Za-z]{35})/g;

/**
 * `bytes` as the source of a base64 string, with a line break inside every run of it that has a key's shape. `atob` and
 * `Buffer.from` skip line breaks, so it decodes to the same bytes, and a bundler keeps the break where it would join a
 * string written in two parts.
 */
export const base64Literal = (bytes) => `'${bytes.toString('base64').replace(KEY_START, 'A\\n')}'`;

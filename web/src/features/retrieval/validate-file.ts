/** First checks of a chosen file, before its content is read (UX spec, Section 8: "Choose a CSV file of up to 1 MB."). */
export const MAX_FILE_BYTES = 1024 * 1024;

export function validateSpectrumFile(file: File, maxBytes = MAX_FILE_BYTES): string | undefined {
  if (!/\.csv$/i.test(file.name) || file.size > maxBytes) return 'Choose a CSV file of up to 1 MB.';
  if (file.size === 0) return 'The file is empty. It needs a header row and one row per wavelength bin.';
  return undefined;
}

/** Bytes as gigabytes with one decimal and a decimal comma: `12,3 GB`. */
export function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

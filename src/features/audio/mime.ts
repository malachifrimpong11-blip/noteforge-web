/**
 * Recording formats in preference order. Safari (iPad) records AAC in MP4;
 * Chrome and Firefox record Opus in WebM or Ogg. MP4 comes first because it
 * seeks reliably and plays everywhere, including Safari.
 */
export const RECORDER_MIME_CANDIDATES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;

/** First supported candidate, or '' to let the browser choose its default. */
export function pickRecorderMimeType(isTypeSupported: (type: string) => boolean): string {
  for (const type of RECORDER_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some engines throw for unknown types instead of returning false.
    }
  }
  return '';
}

/** "audio/webm;codecs=opus" -> "audio/webm". */
export function baseMimeType(mime: string): string {
  return mime.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function fileExtension(mime: string): string {
  switch (baseMimeType(mime)) {
    case 'audio/mp4':
    case 'audio/aac':
      return 'm4a';
    case 'audio/webm':
      return 'webm';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/wav':
    case 'audio/wave':
    case 'audio/x-wav':
      return 'wav';
    case 'audio/mpeg':
      return 'mp3';
    default:
      return 'audio';
  }
}

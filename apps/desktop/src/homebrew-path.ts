const HOMEBREW_BINS = ['/opt/homebrew/bin', '/usr/local/bin'];

/**
 * PATH with Homebrew's bin folders added when they are missing. An app opened from Finder
 * inherits launchd's PATH, which has neither, so `gh` and `acli` would not be found. They go
 * last, so whatever the PATH already names first (the e2e stubs among them) still wins.
 */
export function withHomebrewPath(path: string | undefined): string {
  const parts = path ? path.split(':') : [];
  return [...parts, ...HOMEBREW_BINS.filter((bin) => !parts.includes(bin))].join(':');
}

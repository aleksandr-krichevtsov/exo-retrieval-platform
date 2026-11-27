export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
        <circle cx="13" cy="13" r="11.5" fill="none" stroke="rgb(var(--primary))" strokeWidth="1.5" />
        <circle cx="13" cy="13" r="5" fill="rgb(var(--primary))" />
        <circle cx="21.5" cy="7" r="2.4" fill="rgb(var(--info))" />
      </svg>
      {/* On a watch-sized screen only the mark is shown; the name stays for screen readers. */}
      <span className="font-display text-[1.0625rem] font-semibold max-[21.99em]:sr-only">Exo Retrieval</span>
    </span>
  );
}

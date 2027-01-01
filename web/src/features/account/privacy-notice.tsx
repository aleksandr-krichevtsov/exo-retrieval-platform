/** What the platform does with personal data, shown before signing up (BA 2.8, GDPR Art. 13). */
export function PrivacyNotice() {
  return (
    <details className="rounded-control border border-border bg-surface px-3 py-2 text-[0.8125rem]">
      <summary className="min-h-touch cursor-pointer content-center font-medium">How your data are used</summary>
      <ul className="list-disc space-y-1.5 pb-2 pl-5 text-muted">
        <li>
          <strong className="text-text">What is stored:</strong> your name and e-mail address, your password only as a
          hash, a record of your sign-ins and password resets, the spectra you upload with their results, your exports
          and your conversations and notes in the assistant. The web server keeps technical logs with IP address and
          browser type.
        </li>
        <li>
          <strong className="text-text">Why:</strong> to provide the service you sign up for (GDPR, Article 6(1)(b)).
        </li>
        <li>
          <strong className="text-text">How long:</strong> name, e-mail address and password until you delete the
          account, which you can do at any time in the account menu; the record of sign-ins for 12 months; conversations
          with the assistant for 90 days; technical logs for up to 30 days. Spectra, results and exports stay after the
          deletion, without your name.
        </li>
        <li>
          <strong className="text-text">Who sees them:</strong> the hosting provider (Microsoft Azure). Your results are
          private until you share them; then curators see them, and a result that a curator exports becomes public,
          without your name. If you use the assistant, your question, an attached image and the data of your results
          that the answer needs are sent to Google (Gemini API).
        </li>
        <li>
          <strong className="text-text">Who is responsible:</strong> Aleksandr Krichevtsov, the author of this student
          project. Contact him through{' '}
          <a href="https://github.com/aleksandr-krichevtsov/exo-retrieval-platform" rel="noreferrer">
            the repository of the project
          </a>
          .
        </li>
        <li>
          <strong className="text-text">Your rights:</strong> you can ask for a copy, a correction or the deletion of
          your data, and you can complain to a data protection authority.
        </li>
      </ul>
    </details>
  );
}

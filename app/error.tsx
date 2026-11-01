"use client";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Next.js hides server error messages in production, so the detail only shows during `npm run dev`.
  const detail = process.env.NODE_ENV === "development" ? error.message : null;

  return (
    <div className="container page">
      <h1 className="page-title">Water usage data didn’t load</h1>
      <p className="page-head__meta">
        The site couldn’t read readings from Supabase. Check the URL, key and table name in <code>.env</code>, then try again.
      </p>
      {detail && <p className="error-detail">{detail}</p>}
      <div className="actions">
        <button type="button" className="button button--primary" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}

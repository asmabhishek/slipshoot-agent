"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type IdentityReview } from "../../../lib/api";

export default function IdentityReviewPage() {
  const [reviews, setReviews] = useState<IdentityReview[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setReviews(await api<IdentityReview[]>("identity-reviews"));
      setError(null);
    } catch (reason) {
      setError((reason as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function decide(id: number, decision: "confirm" | "separate") {
    try {
      await api(`identity-reviews/${id}`, { method: "PUT", body: { decision } });
      await refresh();
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  return (
    <main>
      <p className="eyebrow">CUSTOMER IDENTITY REVIEW</p>
      <h1>Possible matches</h1>
      <p className="muted">
        Exact identity matches are suggestions, not automatic merges. Confirm only when these records
        belong to the same customer. Customer context stays separate until you confirm.
        {" "}<Link href="/leads">← Leads</Link>
      </p>
      {error && <p className="notice error" role="alert">Could not load or update matches: {error}</p>}
      {reviews.length === 0 ? (
        <section><p className="muted">No pending identity matches.</p></section>
      ) : (
        <section>
          <table>
            <thead>
              <tr><th>Incoming record</th><th>Possible existing customer</th><th>Match evidence</th><th>Decision</th></tr>
            </thead>
            <tbody>
              {reviews.map((review) => (
                <tr key={review.id}>
                  <td>
                    <span>{review.incoming.name ?? review.incoming.phone}</span>
                    <div className="muted">Lead #{review.lead_id}</div>
                    <div className="muted">{review.incoming.phone} · {review.incoming.channel}</div>
                  </td>
                  <td>
                    {review.candidate.name ?? review.candidate.phone ?? `Customer ${review.candidate.customer_id}`}
                    <div className="muted">
                      {review.candidate.phone ?? "No phone"} · {review.candidate.channel ?? "unknown channel"}
                    </div>
                  </td>
                  <td>{review.identity_type} · {review.matched_identity} · received on {review.channel}</td>
                  <td>
                    <div className="row">
                      <button onClick={() => void decide(review.id, "confirm")}>Confirm match</button>
                      <button className="secondary" onClick={() => void decide(review.id, "separate")}>Keep separate</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

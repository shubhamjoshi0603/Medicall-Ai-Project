import axios from "axios";
import { useEffect, useState } from "react";

const blank = { rating: "", comment: "", shared: false };

function Reviewer({ item }) {
  const role = {patient:"Patient",doctor:"Doctor",clinic:"Clinic"}[item.role];
  const name = item.authorName || role;
  return <><span className="review-avatar" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>
    <div><strong className="block">{name}</strong>
      {item.authorName && <small>{[role, item.role === "doctor" && item.specialty, item.role === "doctor" && item.clinicName].filter(Boolean).join(" · ")}</small>}
    </div></>;
}

export function PublicReviews({ api }) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    axios.get(api + "/platform-reviews/public", { signal: controller.signal })
      .then(({ data }) => setItems(data)).catch(() => {});
    return () => controller.abort();
  }, [api]);
  if (!items.length) return null;
  return <section className="care-community"><h2>What people say about MediCall</h2><div>{items.map(item =>
    <figure key={item._id}>
      <div className="review-stars" aria-label={item.rating + " out of 5 stars"}><span aria-hidden="true">{"★".repeat(item.rating)}{"☆".repeat(5-item.rating)}</span></div>
      <blockquote>{item.comment}</blockquote>
      <figcaption><Reviewer item={item}/></figcaption>
    </figure>
  )}</div></section>;
}

function ReviewForm({ api, role, token }) {
  const url = api + "/platform-reviews/" + role + "/mine";
  const [draft, setDraft] = useState(blank);
  const [profile, setProfile] = useState(null);
  const [exists, setExists] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    axios.get(url, { params: {preview: "1"}, headers: { Authorization: "Bearer " + token }, signal: controller.signal }).then(({ data }) => {
      const review = data && "review" in data ? data.review : data;
      setProfile(data?.profile || null); setDraft(review || blank); setExists(Boolean(review)); setReady(true);
    }).catch(() => { if (!controller.signal.aborted) setMessage("Could not load your review. Reopen this panel to retry."); });
    return () => controller.abort();
  }, [url, token]);
  async function save(remove) {
    if (remove && !window.confirm("Delete your review?")) return;
    const config = { headers: { Authorization: "Bearer " + token } };
    setBusy(true);
    try {
      if (remove) { await axios.delete(url, config); setDraft(blank); }
      else {
        await axios.put(url, { ...draft, shareIdentity: draft.shared }, config);
        setDraft({...draft, authorName: draft.shared ? profile?.authorName : ""});
      }
      setExists(!remove);
      setMessage(remove ? "Review deleted." : draft.shared ? "Review shared on the home page." : "Your private review is saved.");
    } catch (error) { setMessage(error.response?.data?.message || "Could not save this change. Please try again."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={e => { e.preventDefault(); save(false); }}><fieldset disabled={!ready || busy}>
    <legend>How was your experience using MediCall?</legend>
    <label>Platform rating<select required value={draft.rating} onChange={e => setDraft({ ...draft, rating: Number(e.target.value) })}><option value="">Choose a rating</option>{["Poor","Fair","Good","Very good","Excellent"].map((label,i) => <option key={label} value={i+1}>{i+1} — {label}</option>)}</select></label>
    <label>Your review<textarea required maxLength={600} rows={3} value={draft.comment} onChange={e => setDraft({ ...draft, comment: e.target.value })}/></label>
    <small>Leave out names, contact details and medical information.</small>
    <label><input type="checkbox" checked={draft.shared} onChange={e => setDraft({ ...draft, shared: e.target.checked })}/> Share publicly with {role === "doctor" ? "my registered name, specialty and clinic" : role === "clinic" ? "my clinic name" : "my registered patient name"}</label>
    {draft.shared && profile?.authorName && <div className="py-2"><p>Public reviewer details</p><div className="flex items-center gap-3"><Reviewer item={{...profile, role}}/></div></div>}
    <button disabled={!draft.comment.trim()}>{draft.shared && exists && !draft.authorName ? "Publish with my name" : "Save review"}</button>{exists && <button type="button" onClick={() => save(true)}>Delete review</button>}
  </fieldset><p role="status">{message || (!ready && "Loading review…")}</p></form>;
}

export default function PlatformReview(props) {
  return <section className="care-review"><h2>Review MediCall</h2><ReviewForm {...props}/></section>;
}

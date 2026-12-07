import { useState } from "react";
import { acceptSplit, ackSplitNotice, rejectSplit } from "../api.js";
import { formatDay, lek } from "../format.js";
import { BusyLabel } from "./BusyLabel.jsx";

function isAcceptedNotice(item) {
  return item?.kind === "accepted" || item?.status === "accepted";
}

function isDeclinedNotice(item) {
  return item?.kind === "declined" || item?.status === "declined";
}

export function SplitNotifyBell({ inbox = [], onAccepted, onError }) {
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const count = inbox.length;
  const viewing = inbox.find((item) => item.id === viewId) || null;
  const viewingAccepted = viewing ? isAcceptedNotice(viewing) : false;
  const viewingDeclined = viewing ? isDeclinedNotice(viewing) : false;

  async function runAction(id, action, request) {
    setBusyId(id);
    setBusyAction(action);
    try {
      const payload = await request();
      onAccepted?.(payload.ledger || payload);
      setViewId(null);
      if (inbox.filter((item) => item.id !== id).length === 0) setOpen(false);
      onError?.("");
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  }

  function onAccept(id) {
    return runAction(id, "accept", () => acceptSplit(id));
  }

  function onReject(id) {
    return runAction(id, "reject", () => rejectSplit(id));
  }

  function onAck(id) {
    return runAction(id, "ack", () => ackSplitNotice(id));
  }

  return (
    <div className="split-notify">
      <button
        type="button"
        className={count ? "icon-btn split-notify-btn has-badge" : "icon-btn split-notify-btn"}
        aria-label={
          count
            ? `${count} split notification${count === 1 ? "" : "s"}`
            : "Split notifications"
        }
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
          setViewId(null);
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 1 0-14 0v5l-2 2v1h18v-1l-2-2z"
          />
        </svg>
        {count > 0 ? <span className="split-notify-badge">{count}</span> : null}
      </button>

      {open && (
        <div className="split-notify-panel" role="dialog" aria-label="Split notifications">
          {count === 0 ? (
            <p className="hint">No split notifications.</p>
          ) : viewing ? (
            <div className="split-notify-detail">
              {viewingDeclined ? (
                <>
                  <p className="split-notify-title">
                    {viewing.toName} rejected the split of {lek(viewing.amountFriend)}
                  </p>
                  <dl className="split-bill-meta">
                    <div>
                      <dt>Their share</dt>
                      <dd className="figure">{lek(viewing.amountFriend)}</dd>
                    </div>
                    <div>
                      <dt>Bill</dt>
                      <dd className="figure">{lek(viewing.amountTotal)}</dd>
                    </div>
                    <div>
                      <dt>Note</dt>
                      <dd>{viewing.description}</dd>
                    </div>
                    <div>
                      <dt>Date</dt>
                      <dd>{formatDay(viewing.spentOn)}</dd>
                    </div>
                  </dl>
                  <p className="hint">
                    The bill is re-split among who is left.
                  </p>
                  <div className="editor-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busyId === viewing.id}
                      onClick={() => onAck(viewing.id)}
                    >
                      <BusyLabel busy={busyId === viewing.id && busyAction === "ack"}>
                        Got it
                      </BusyLabel>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(busyId)}
                      onClick={() => setViewId(null)}
                    >
                      Back
                    </button>
                  </div>
                </>
              ) : viewingAccepted ? (
                <>
                  <p className="split-notify-title">
                    {viewing.toName} accepted splitting the bill with you
                  </p>
                  <dl className="split-bill-meta">
                    <div>
                      <dt>Their share</dt>
                      <dd className="figure">{lek(viewing.amountFriend)}</dd>
                    </div>
                    <div>
                      <dt>Your share</dt>
                      <dd className="figure">{lek(viewing.amountSelf)}</dd>
                    </div>
                    <div>
                      <dt>Note</dt>
                      <dd>{viewing.description}</dd>
                    </div>
                    <div>
                      <dt>Date</dt>
                      <dd>{formatDay(viewing.spentOn)}</dd>
                    </div>
                  </dl>
                  <div className="editor-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busyId === viewing.id}
                      onClick={() => onAck(viewing.id)}
                    >
                      <BusyLabel busy={busyId === viewing.id && busyAction === "ack"}>
                        Got it
                      </BusyLabel>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(busyId)}
                      onClick={() => setViewId(null)}
                    >
                      Back
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="split-notify-title">
                    {viewing.fromName} wants to split the bill with you
                  </p>
                  <dl className="split-bill-meta">
                    <div>
                      <dt>Bill</dt>
                      <dd className="figure">{lek(viewing.amountTotal)}</dd>
                    </div>
                    <div>
                      <dt>Your share</dt>
                      <dd className="figure">{lek(viewing.amountFriend)}</dd>
                    </div>
                    <div>
                      <dt>Note</dt>
                      <dd>{viewing.description}</dd>
                    </div>
                    <div>
                      <dt>Date</dt>
                      <dd>{formatDay(viewing.spentOn)}</dd>
                    </div>
                  </dl>
                  <div className="editor-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busyId === viewing.id}
                      onClick={() => onAccept(viewing.id)}
                    >
                      <BusyLabel
                        busy={busyId === viewing.id && busyAction === "accept"}
                      >
                        Accept
                      </BusyLabel>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busyId === viewing.id}
                      onClick={() => onReject(viewing.id)}
                    >
                      <BusyLabel
                        busy={busyId === viewing.id && busyAction === "reject"}
                      >
                        Reject
                      </BusyLabel>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(busyId)}
                      onClick={() => setViewId(null)}
                    >
                      Back
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <ul className="split-notify-list">
              {inbox.map((item) => {
                const accepted = isAcceptedNotice(item);
                const declined = isDeclinedNotice(item);
                return (
                  <li key={`${item.kind || item.status}-${item.id}`}>
                    <button
                      type="button"
                      className="split-notify-item"
                      onClick={() => setViewId(item.id)}
                    >
                      <span>
                        {declined ? (
                          <>
                            <strong>{item.toName}</strong> rejected the split of{" "}
                            {lek(item.amountFriend)} · {item.description}
                          </>
                        ) : accepted ? (
                          <>
                            <strong>{item.toName}</strong> accepted splitting
                            the bill · {lek(item.amountFriend)} · {item.description}
                          </>
                        ) : (
                          <>
                            <strong>{item.fromName}</strong> wants to split the
                            bill with you
                          </>
                        )}
                      </span>
                      <span className="split-notify-view">
                        {accepted || declined ? "View" : "View the bill"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function PendingSplitRow({ split, categories = [] }) {
  const color =
    categories.find((item) => item.slug === split.category)?.color || "#8a8175";
  const friends = Array.isArray(split.friends) ? split.friends : [];
  const openFriends = friends.filter((item) => item.status !== "declined");
  const declinedFriends = friends.filter((item) => item.status === "declined");
  const names =
    openFriends.length > 0
      ? openFriends.map((item) => item.name).filter(Boolean)
      : String(split.toName || "")
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean);
  const splitWith =
    names.length > 0 ? `split with ${names.join(", ")}` : "split pending";
  const friendShares =
    openFriends.length > 0
      ? openFriends
          .map((item) => `${item.name} ${lek(item.amount)}`)
          .join(" · ")
      : null;
  const declinedLine =
    declinedFriends.length > 0
      ? declinedFriends
          .map((item) => `${item.name} rejected ${lek(item.amount)}`)
          .join(" · ")
      : null;

  return (
    <article className="row pending-split-row">
      <div className="row-main">
        <span className="row-mark" style={{ background: color }} />
        <div>
          <h4>{split.description}</h4>
          <p className="meta">
            <span className="tag">Pending</span>
            <span className="tag">{splitWith}</span>
          </p>
          {friendShares ? <p className="meta pending-split-shares">{friendShares}</p> : null}
          {declinedLine ? (
            <p className="meta pending-split-shares">{declinedLine}</p>
          ) : null}
        </div>
        <div className="row-side">
          <strong className="figure">{lek(split.amountTotal)}</strong>
          <p className="meta">you {lek(split.amountSelf)}</p>
        </div>
      </div>
    </article>
  );
}

import { useCallback, useEffect, useState } from "react";
import API from "../api";
import ReportView from "./ReportView";
import { CURRENT_EVENT, PREVIOUS_EVENT } from "../utils/currentEvent";

const REPORT_TABS = [
  { id: "member", label: "Member Report" },
  { id: "facility", label: "Facility Report" },
  { id: "registration", label: "Registration Report" },
];

const rupees = (value) => `₹${(Number(value) || 0).toLocaleString("en-IN")}`;
const describe = (summary = {}) =>
  `${summary.totalAttendees || 0} members · ${summary.checkedInCount || 0} checked in · ` +
  `Ticket ${rupees(summary.totalTicketAmount)} · Cover ${rupees(summary.totalCoverAmount)}`;

// Admin page: close the current event into the archive, and look at (or reopen) closed ones
function EventArchive({ facilities, users, onPrintReport, onChanged }) {
  const [current, setCurrent] = useState(null);
  const [events, setEvents] = useState([]);
  const [form, setForm] = useState(CURRENT_EVENT);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(null); // { event, attendees }
  const [tab, setTab] = useState("member");

  const load = useCallback(async () => {
    try {
      const res = await API.get("/events");
      setCurrent(res.data.current);
      setEvents(res.data.events);
      setForm(res.data.events.length ? CURRENT_EVENT : PREVIOUS_EVENT);
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to load the event archive");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action, failure) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      alert(err?.response?.data?.message || failure);
    } finally {
      setBusy(false);
    }
  };

  const closeEvent = (e) => {
    e.preventDefault();
    const typed = window.prompt(
      `Close "${form.name}" and move its ${current.totalAttendees} members to the archive?\n\n` +
      "Their tickets will stop working at the gate, and the next member will be PLDN0001. " +
      "Categories, gates and logins stay.\n\nType CLOSE to confirm."
    );
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== "CLOSE") { alert("Not closed: CLOSE was not typed."); return; }
    run(async () => {
      const res = await API.post("/events/close", form);
      await Promise.all([load(), onChanged()]);
      alert(`"${res.data.name}" is closed. ${res.data.summary.totalAttendees} members are in the archive.`);
    }, "Failed to close the event");
  };

  const viewEvent = (event) =>
    run(async () => {
      const res = await API.get(`/events/${event._id}/attendees`);
      setTab("member");
      setOpened({ event, attendees: res.data.attendees });
    }, "Failed to load the archived members");

  const reopenEvent = (event) => {
    if (!window.confirm(`Reopen "${event.name}"?\n\nIts ${event.summary.totalAttendees} members become the current event again and their tickets work at the gate.`)) return;
    run(async () => {
      await API.post(`/events/${event._id}/reopen`);
      await Promise.all([load(), onChanged()]);
    }, "Failed to reopen the event");
  };

  if (opened) {
    return (
      <div className="space-y-5">
        <div className="report-print-hide" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setOpened(null)}>← Event Archive</button>
          <strong style={{ marginRight: "8px" }}>{opened.event.name}</strong>
          {REPORT_TABS.map(({ id, label }) => (
            <button key={id} type="button" className={`pill ${tab === id ? "active" : "inactive"}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <ReportView
          key={tab}
          type={tab}
          eventInfo={opened.event}
          attendees={opened.attendees}
          facilities={facilities}
          users={users}
          onPrintReport={onPrintReport}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <form onSubmit={closeEvent} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-lg font-bold text-slate-900">Current Event</h3>
        <p className="mb-3 text-sm text-slate-600">{current ? describe(current) : "Loading…"}</p>
        <div className="space-y-3">
          {[["name", "Event name"], ["date", "Event date"], ["venue", "Venue"]].map(([key, label]) => (
            <label key={key} className="block text-sm text-slate-700">
              {label}
              <input
                className="form-input"
                value={form[key]}
                onChange={(e) => setForm((p) => ({ ...p, [key]: e.target.value }))}
                required={key === "name"}
              />
            </label>
          ))}
        </div>
        <button type="submit" className="btn-danger btn-sm mt-3" disabled={busy || !current?.totalAttendees}>
          {busy ? "Please wait…" : "Close event and archive"}
        </button>
        {current && !current.totalAttendees && (
          <p className="mt-2 text-sm text-slate-600">No members yet, so there is nothing to close.</p>
        )}
      </form>

      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-lg font-bold text-slate-900">Archived Events</h3>
        {events.length === 0 && <p className="text-sm text-slate-600">No archived events.</p>}
        <div className="space-y-3">
          {events.map((event) => (
            <div key={event._id} className="rounded border border-slate-200 p-4" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
              <div className="text-sm text-slate-600">
                <strong className="text-slate-900">{event.name}</strong>
                <p>{[event.date, event.venue].filter(Boolean).join(" · ")}</p>
                <p>{describe(event.summary)}</p>
                <p>Closed {new Date(event.closedAt).toLocaleString()} by {event.closedBy || "-"}</p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => viewEvent(event)}>View</button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy || !current || current.totalAttendees > 0}
                  title={current?.totalAttendees ? "Close the current event first" : "Make this the current event again"}
                  onClick={() => reopenEvent(event)}
                >
                  Reopen
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default EventArchive;

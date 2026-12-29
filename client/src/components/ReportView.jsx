import { useMemo, useState } from "react";
import { downloadReportExcel } from "../utils/reportExcel";
import { registeredBy, scannedBy } from "../utils/staffLabel";
import { CURRENT_EVENT, DEFAULT_ORGANIZER } from "../utils/currentEvent";

// Delivery status reported by Meta for the last ticket sent
const WHATSAPP_STATUS = {
  // New members start as "pending" until a ticket is actually sent
  pending: { label: "Not sent", color: "#64748b" },
  sent: { label: "Sent", color: "#2563eb" },
  delivered: { label: "Delivered", color: "#059669" },
  read: { label: "Read", color: "#047857" },
  failed: { label: "Failed", color: "#dc2626" },
};

// A ticket counts as sent once Meta accepted it (sent/delivered/read) or tried and failed
const ticketWasSent = (item) => ["sent", "delivered", "read", "failed"].includes(item.whatsappStatus);

// Member Report tabs by WhatsApp status ("Sent" = accepted by Meta, not delivered yet)
const WHATSAPP_FILTERS = [
  { id: "", label: "All" },
  { id: "failed", label: "Failed", color: "#dc2626" },
  { id: "not-sent", label: "Not sent" },
  { id: "sent", label: "Sent, not delivered" },
  { id: "delivered", label: "Delivered" },
  { id: "read", label: "Read" },
];
const whatsappFilterOf = (item) => (ticketWasSent(item) ? item.whatsappStatus : "not-sent");

// Member Report tabs by entry at the gate
const ENTRY_FILTERS = [
  { id: "", label: "All" },
  { id: "pending", label: "Pending entry", color: "#d97706" },
  { id: "checked-in", label: "Checked in", color: "#059669" },
];
const entryFilterOf = (item) => (item.isCheckedIn ? "checked-in" : "pending");

// Member Report tabs by price: "With price" = ticket or cover price above 0
const PRICE_FILTERS = [
  { id: "", label: "All" },
  { id: "paid", label: "With ticket / cover price", color: "#7c3aed" },
  { id: "free", label: "Free (0 / 0)" },
];
const priceFilterOf = (item) => ((Number(item.amount) || 0) > 0 || (Number(item.coverAmount) || 0) > 0 ? "paid" : "free");
const rupees = (value) => `₹${(Number(value) || 0).toLocaleString("en-IN")}`;

function ReportView({
  type,
  attendees = [],
  facilities = [],
  users = [],
  onPrintReport,
  onSendWhatsApp,
  onSendAllTickets,
  onEditAttendee,
  onDeleteAttendee,
  onRenumberMembers,
  initialEntryFilter = "",
  eventInfo = CURRENT_EVENT,
}) {
  const [searchFacility, setSearchFacility] = useState("");
  const [salesPerson, setSalesPerson] = useState("");
  const [scanner, setScanner] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // Name / mobile number search filters as you type (no Submit needed)
  const [searchText, setSearchText] = useState("");
  const [whatsappFilter, setWhatsappFilter] = useState("");
  const [entryFilter, setEntryFilter] = useState(initialEntryFilter);
  const [priceFilter, setPriceFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState({
    searchFacility: "",
    salesPerson: "",
    scanner: "",
    fromDate: "",
    toDate: "",
  });

  const matchingAttendees = useMemo(() => {
    const { searchFacility: selectedFacility, salesPerson: selectedSalesPerson, scanner: selectedScanner, fromDate: selectedFromDate, toDate: selectedToDate } = appliedFilters;

    return attendees.filter((item) => {
      const matchesFacility =
        type !== "facility" ||
        !selectedFacility ||
        (Array.isArray(item.checkInHistory)
          ? item.checkInHistory.some((entry) => {
              const facilityId = entry?.facility?._id || entry?.facility;
              return String(facilityId || "") === String(selectedFacility);
            })
          : false);

      let matchesSalesPerson = true;
      if (type === "registration" && selectedSalesPerson) {
        const createdById = item.createdBy?._id || item.createdBy;
        matchesSalesPerson = String(createdById || "") === String(selectedSalesPerson);
      }

      // Same login as the Scanned By column
      const matchesScanner = type !== "facility" || !selectedScanner || scannedBy(item) === selectedScanner;

      const referenceDate = item.createdAt || item.checkedInAt;
      const createdAt = referenceDate ? new Date(referenceDate) : null;
      const fromOk = !selectedFromDate || (createdAt && createdAt >= new Date(`${selectedFromDate}T00:00:00`));
      const toOk = !selectedToDate || (createdAt && createdAt <= new Date(`${selectedToDate}T23:59:59.999`));

      const query = searchText.trim().toLowerCase();
      const queryDigits = query.replace(/\D/g, "");
      const matchesSearch =
        !query ||
        String(item.name || "").toLowerCase().includes(query) ||
        (queryDigits.length > 0 && String(item.mobile || "").replace(/\D/g, "").includes(queryDigits));

      return matchesFacility && matchesSalesPerson && matchesScanner && fromOk && toOk && matchesSearch;
    });
  }, [attendees, type, appliedFilters, searchText]);

  // Counts per tab: entry tabs count the search/date matches, WhatsApp tabs count the chosen entry tab
  const countBy = (items, filterOf) => {
    const counts = { "": items.length };
    for (const item of items) counts[filterOf(item)] = (counts[filterOf(item)] || 0) + 1;
    return counts;
  };
  const entryCounts = useMemo(() => countBy(matchingAttendees, entryFilterOf), [matchingAttendees]);
  const entryAttendees = useMemo(
    () => (type === "member" && entryFilter ? matchingAttendees.filter((item) => entryFilterOf(item) === entryFilter) : matchingAttendees),
    [matchingAttendees, type, entryFilter]
  );
  const priceCounts = useMemo(() => countBy(entryAttendees, priceFilterOf), [entryAttendees]);
  const priceAttendees = useMemo(
    () => (type === "member" && priceFilter ? entryAttendees.filter((item) => priceFilterOf(item) === priceFilter) : entryAttendees),
    [entryAttendees, type, priceFilter]
  );
  const whatsappCounts = useMemo(() => countBy(priceAttendees, whatsappFilterOf), [priceAttendees]);
  const filteredAttendees = useMemo(
    () => (type === "member" && whatsappFilter ? priceAttendees.filter((item) => whatsappFilterOf(item) === whatsappFilter) : priceAttendees),
    [priceAttendees, type, whatsappFilter]
  );
  const shownTotals = useMemo(
    () => filteredAttendees.reduce(
      (sum, item) => ({ amount: sum.amount + (Number(item.amount) || 0), coverAmount: sum.coverAmount + (Number(item.coverAmount) || 0) }),
      { amount: 0, coverAmount: 0 }
    ),
    [filteredAttendees]
  );

  // Logins that have scanned someone in (deleted logins too, as they appear in the report)
  const scannerOptions = useMemo(
    () => [...new Set(attendees.map(scannedBy).filter((label) => label !== "-"))].sort((a, b) => a.localeCompare(b)),
    [attendees]
  );

  const reportTitle =
    type === "facility"
      ? "Facility Collect Report"
      : type === "registration"
      ? "Registration Report"
      : "Member Report";

  const reportCategory =
    type === "facility"
      ? "Facility Report"
      : type === "registration"
      ? "Registration Report"
      : "Member Report";

  const resetFilters = () => {
    setSearchText("");
    setWhatsappFilter("");
    setEntryFilter("");
    setPriceFilter("");
    setSearchFacility("");
    setSalesPerson("");
    setScanner("");
    setFromDate("");
    setToDate("");
    setAppliedFilters({
      searchFacility: "",
      salesPerson: "",
      scanner: "",
      fromDate: "",
      toDate: "",
    });
  };

  const submitFilters = () => {
    setAppliedFilters({
      searchFacility,
      salesPerson,
      scanner,
      fromDate,
      toDate,
    });
  };

  const formatDate = (value) => {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString();
  };

  const formatDateTime = (value) => {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString();
  };

  const hasMemberActions = Boolean(onSendWhatsApp || onEditAttendee || onDeleteAttendee);

  const [excelLoading, setExcelLoading] = useState(false);
  const handleDownloadExcel = async () => {
    try {
      setExcelLoading(true);
      await downloadReportExcel(type, filteredAttendees, facilities, eventInfo);
    } catch (error) {
      console.error("Excel download:", error);
      alert("Could not create the Excel file. Please try again.");
    } finally {
      setExcelLoading(false);
    }
  };

  // Members in the rows shown (search applies) who have never been sent a ticket
  const notSentMembers = filteredAttendees.filter((item) => item.mobile && !ticketWasSent(item));
  const canBulkSend = type === "member" && Boolean(onSendAllTickets);
  const [bulkProgress, setBulkProgress] = useState(null);

  // Ticked rows for "Send to selected" (also resends to members who already have a ticket)
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const selectableMembers = filteredAttendees.filter((item) => item.mobile);
  const selectedMembers = selectableMembers.filter((item) => selectedIds.has(item._id));
  const allSelected = selectableMembers.length > 0 && selectedMembers.length === selectableMembers.length;
  const toggleSelected = (id) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setSelectedIds(allSelected ? new Set() : new Set(selectableMembers.map((item) => item._id)));

  // PLDN numbers not in use below the highest one (gaps left by deleted members)
  const missingNumbers = useMemo(() => {
    const numbers = new Set(
      attendees.map((item) => String(item.registrationNo || "").match(/^([A-Z]+)(\d+)$/)).filter(Boolean).map((match) => Number(match[2]))
    );
    const prefix = String(attendees.find((item) => /^[A-Z]+\d+$/.test(item.registrationNo || ""))?.registrationNo || "PLDN").replace(/\d+$/, "");
    const missing = [];
    for (let number = 1; number < Math.max(0, ...numbers); number++) {
      if (!numbers.has(number)) missing.push(`${prefix}${String(number).padStart(4, "0")}`);
    }
    return missing;
  }, [attendees]);
  const [renumbering, setRenumbering] = useState(false);
  const handleRenumber = async () => {
    setRenumbering(true);
    try {
      await onRenumberMembers(missingNumbers);
    } finally {
      setRenumbering(false);
    }
  };

  const sendTickets = async (members, question) => {
    const minutes = Math.ceil((members.length * 3) / 60);
    if (!window.confirm(
      `${question}\n\nThis takes about ${minutes} minute${minutes === 1 ? "" : "s"}. Keep this tab open until it finishes.`
    )) return;
    try {
      await onSendAllTickets(members, (done, total) => setBulkProgress(`${done} / ${total}`));
      setSelectedIds(new Set());
    } finally {
      setBulkProgress(null);
    }
  };
  const handleSendAll = () =>
    sendTickets(notSentMembers, `Send tickets on WhatsApp to ${notSentMembers.length} members who have not received one?`);
  const handleSendSelected = () => {
    const resends = selectedMembers.filter(ticketWasSent).length;
    sendTickets(
      selectedMembers,
      `Send tickets on WhatsApp to the ${selectedMembers.length} selected members?` +
        (resends ? `\n${resends} of them already received a ticket and will get it again.` : "")
    );
  };

  return (
    <>
      <style>{`
        @media print {
          @page {
            size: auto;
            margin: 12mm;
          }

          body * {
            visibility: hidden !important;
          }

          .report-print-area,
          .report-print-area * {
            visibility: visible !important;
          }

          .report-print-area {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: #fff !important;
          }

          .report-print-area .overflow-x-auto {
            overflow: visible !important;
          }

          .report-print-hide {
            display: none !important;
          }
        }
      `}</style>

      <div className="space-y-5">
      <div className="report-print-hide rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-lg font-bold text-slate-900">Search Here</h3>

        <div style={{ position: "relative", marginBottom: "12px" }}>
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search by name or mobile number"
            className="form-input"
            autoComplete="off"
          />
          {searchText && (
            <p style={{ marginTop: "6px", fontSize: "13px", color: "#475569" }}>
              {filteredAttendees.length} {filteredAttendees.length === 1 ? "match" : "matches"} for “{searchText.trim()}”
            </p>
          )}
        </div>

        {type === "member" && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", marginBottom: "8px" }}>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "#475569", marginRight: "4px" }}>Entry:</span>
            {ENTRY_FILTERS.map(({ id, label, color }) => (
              <button
                key={id || "all"}
                type="button"
                className={`pill ${entryFilter === id ? "active" : "inactive"}`}
                style={entryFilter === id && color ? { background: color } : color ? { color } : undefined}
                onClick={() => setEntryFilter(id)}
              >
                {label} ({entryCounts[id] || 0})
              </button>
            ))}
          </div>
        )}

        {type === "member" && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", marginBottom: "8px" }}>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "#475569", marginRight: "4px" }}>Price:</span>
            {PRICE_FILTERS.map(({ id, label, color }) => (
              <button
                key={id || "all"}
                type="button"
                className={`pill ${priceFilter === id ? "active" : "inactive"}`}
                style={priceFilter === id && color ? { background: color } : color ? { color } : undefined}
                onClick={() => setPriceFilter(id)}
              >
                {label} ({priceCounts[id] || 0})
              </button>
            ))}
          </div>
        )}

        {type === "member" && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", marginBottom: "12px" }}>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "#475569", marginRight: "4px" }}>WhatsApp:</span>
            {WHATSAPP_FILTERS.map(({ id, label, color }) => (
              <button
                key={id || "all"}
                type="button"
                className={`pill ${whatsappFilter === id ? "active" : "inactive"}`}
                style={whatsappFilter === id && color ? { background: color } : color ? { color } : undefined}
                onClick={() => setWhatsappFilter(id)}
              >
                {label} ({whatsappCounts[id] || 0})
              </button>
            ))}
          </div>
        )}

        {type === "member" && (
          <p style={{ fontSize: "13.5px", color: "#334155", marginBottom: "12px" }}>
            Showing <strong>{filteredAttendees.length}</strong> members · Ticket price <strong>{rupees(shownTotals.amount)}</strong> · Cover price <strong>{rupees(shownTotals.coverAmount)}</strong>
          </p>
        )}

        {type === "facility" && (
          <div className="space-y-3">
            <select
              value={searchFacility}
              onChange={(e) => setSearchFacility(e.target.value)}
              className="form-input"
            >
              <option value="">Select Facility Name</option>
              {facilities.map((facility) => (
                <option key={facility._id} value={facility._id}>
                  {facility.facilityName}
                </option>
              ))}
            </select>

            <select
              value={scanner}
              onChange={(e) => setScanner(e.target.value)}
              className="form-input"
            >
              <option value="">Scanned by: everyone</option>
              {scannerOptions.map((label) => (
                <option key={label} value={label}>
                  Scanned by: {label}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="form-input"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="form-input"
              />
            </div>
          </div>
        )}

        {type === "registration" && (
          <div className="space-y-3">
            <select
              value={salesPerson}
              onChange={(e) => setSalesPerson(e.target.value)}
              className="form-input"
            >
              <option value="">Select Sales Person</option>
              {users.map((user) => (
                <option key={user._id} value={user._id}>
                  {user.name}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="form-input"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="form-input"
              />
            </div>
          </div>
        )}

        {type === "member" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="form-input"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="form-input"
            />
          </div>
        )}

        <div className="mt-3 flex gap-2">
          <button type="button" className="btn-primary btn-sm" onClick={submitFilters}>
            Submit
          </button>
          <button type="button" className="btn-secondary btn-sm" onClick={resetFilters}>
            Reset
          </button>
        </div>
      </div>

      <div className="report-print-area rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="report-print-hide" style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginBottom: "8px" }}>
          {type === "member" && onRenumberMembers && missingNumbers.length > 0 && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleRenumber}
              disabled={renumbering || Boolean(bulkProgress)}
              title="Renumber members so ticket numbers run without gaps; their QR codes are made again"
            >
              {renumbering ? "Renumbering…" : `Fix ticket numbers (${missingNumbers.length} missing)`}
            </button>
          )}
          {canBulkSend && (
            <button
              type="button"
              className="btn-success btn-sm"
              onClick={handleSendSelected}
              disabled={Boolean(bulkProgress) || selectedMembers.length === 0}
              title={selectedMembers.length ? "Send tickets to the ticked members" : "Tick members in the table first"}
            >
              {`Send to selected (${selectedMembers.length})`}
            </button>
          )}
          {canBulkSend && (
            <button
              type="button"
              className="btn-success btn-sm"
              onClick={handleSendAll}
              disabled={Boolean(bulkProgress) || notSentMembers.length === 0}
              title={notSentMembers.length ? "Send tickets to every member shown as Not sent" : "Every member shown already has a ticket"}
            >
              {bulkProgress ? `Sending ${bulkProgress}…` : `Send to all Not sent (${notSentMembers.length})`}
            </button>
          )}
          <button
            type="button"
            className="btn-success btn-sm"
            onClick={handleDownloadExcel}
            disabled={excelLoading || filteredAttendees.length === 0}
            title={filteredAttendees.length ? "Download the rows shown below as an Excel file" : "No rows to download"}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            {excelLoading ? "Preparing…" : "Download Excel"}
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={onPrintReport}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 6 2 18 2 18 9" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
            Print Report
          </button>
        </div>
        <h3 className="text-center text-2xl font-semibold text-slate-900">{reportTitle}</h3>
        <p className="mt-2 text-center text-sm text-slate-600">{(eventInfo.organizer || DEFAULT_ORGANIZER).toUpperCase()}</p>

        <div className="mt-5 text-sm text-slate-700">
          <p>Event Name : {eventInfo.name}</p>
          <p>Event Date : {eventInfo.date || "-"}</p>
          <p>Venue : {eventInfo.venue || "-"}</p>
          <p>Report Date : {new Date().toLocaleDateString()}</p>
          <p>Report Category : {reportCategory}</p>
        </div>

        {type === "facility" && (
          <div className="mt-5 overflow-x-auto rounded border border-slate-200">
            <table className="w-full">
              <thead>
                <tr>
                  <th>SN</th>
                  <th>Reg No</th>
                  <th>Category</th>
                  <th>Name</th>
                  <th>Notes</th>
                  <th>Label</th>
                  <th>Date</th>
                  <th>Scanned By</th>
                  <th>Sign</th>
                </tr>
              </thead>
              <tbody>
                {filteredAttendees.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-slate-500">No report data found.</td>
                  </tr>
                ) : (
                  filteredAttendees.map((item, index) => (
                    <tr key={item._id}>
                      <td>{index + 1}</td>
                      <td>{item.registrationNo || "-"}</td>
                      <td>{item.category?.categoryName || "-"}</td>
                      <td>{item.name?.toUpperCase() || "-"}</td>
                      <td>-</td>
                      <td>-</td>
                      <td>{formatDateTime(item.checkedInAt)}</td>
                      <td>{scannedBy(item)}</td>
                      <td>-</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {type === "registration" && (
          <div className="mt-5 overflow-x-auto rounded border border-slate-200">
            <table className="w-full">
              <thead>
                <tr>
                  <th>SN</th>
                  <th>User ID</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Ticket Amount</th>
                  <th>Cover Amount</th>
                  <th>Mobile</th>
                  <th>Entry By</th>
                  <th>Date</th>
                  {onDeleteAttendee && <th className="report-print-hide">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredAttendees.length === 0 ? (
                  <tr>
                    <td colSpan={onDeleteAttendee ? 10 : 9} className="py-6 text-center text-slate-500">No report data found.</td>
                  </tr>
                ) : (
                  filteredAttendees.map((item, index) => (
                    <tr key={item._id}>
                      <td>{index + 1}</td>
                      <td>{item.registrationNo || "-"}</td>
                      <td>{item.name?.toUpperCase() || "-"}</td>
                      <td>{item.category?.categoryName || "-"}</td>
                      <td>{item.amount || 0}</td>
                      <td>{item.coverAmount || 0}</td>
                      <td>{item.mobile || "-"}</td>
                      <td>{registeredBy(item)}</td>
                      <td>{formatDate(item.createdAt)}</td>
                      {onDeleteAttendee && (
                        <td className="report-print-hide">
                          <button type="button" className="btn-danger btn-sm" onClick={() => onDeleteAttendee(item._id, item.name)}>
                            Delete
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {type === "member" && (
          <div className="mt-5 overflow-x-auto rounded border border-slate-200">
            <table className="w-full">
              <thead>
                <tr>
                  {canBulkSend && (
                    <th className="report-print-hide">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={Boolean(bulkProgress)} title="Select all members shown" />
                    </th>
                  )}
                  <th>SN</th>
                  <th>User ID</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Ticket Price</th>
                  <th>Cover Price</th>
                  <th>Mobile</th>
                  <th>Date</th>
                  <th>Last Updated</th>
                  <th>Registered By</th>
                  <th>Scanned By</th>
                  <th>WhatsApp</th>
                  {hasMemberActions && <th className="report-print-hide">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredAttendees.length === 0 ? (
                  <tr>
                    <td colSpan={12 + (hasMemberActions ? 1 : 0) + (canBulkSend ? 1 : 0)} className="py-6 text-center text-slate-500">No report data found.</td>
                  </tr>
                ) : (
                  filteredAttendees.map((item, index) => (
                    <tr key={item._id}>
                      {canBulkSend && (
                        <td className="report-print-hide">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(item._id)}
                            onChange={() => toggleSelected(item._id)}
                            disabled={!item.mobile || Boolean(bulkProgress)}
                          />
                        </td>
                      )}
                      <td>{index + 1}</td>
                      <td>{item.registrationNo || "-"}</td>
                      <td>{item.name?.toUpperCase() || "-"}</td>
                      <td>{item.category?.categoryName || "-"}</td>
                      <td>{rupees(item.amount)}</td>
                      <td>{rupees(item.coverAmount)}</td>
                      <td>{item.mobile || "-"}</td>
                      <td>{formatDate(item.createdAt)}</td>
                      <td>{formatDateTime(item.updatedAt)}</td>
                      <td>{registeredBy(item)}</td>
                      <td>{scannedBy(item)}</td>
                      <td>
                        <span style={{ fontWeight: 600, color: WHATSAPP_STATUS[item.whatsappStatus]?.color || "#64748b" }}>
                          {WHATSAPP_STATUS[item.whatsappStatus]?.label || "Not sent"}
                        </span>
                        {item.whatsappStatus === "failed" && item.whatsappError && (
                          <div style={{ fontSize: "11.5px", color: "#b91c1c", maxWidth: "260px", marginTop: "2px" }}>
                            {item.whatsappError}
                          </div>
                        )}
                      </td>
                      {hasMemberActions && (
                        <td className="report-print-hide">
                          <div className="flex flex-wrap gap-1.5">
                            {onEditAttendee && (
                              <button type="button" className="btn-secondary btn-sm" onClick={() => onEditAttendee(item)}>
                                Edit
                              </button>
                            )}
                            {onSendWhatsApp && (
                              <button
                                type="button"
                                className="btn-success btn-sm"
                                onClick={() => onSendWhatsApp(item)}
                                disabled={!item.mobile}
                                title={item.mobile ? `Send ticket to ${item.mobile}` : "No mobile number"}
                              >
                                {ticketWasSent(item) ? "Resend Ticket" : "Send Ticket"}
                              </button>
                            )}
                            {onDeleteAttendee && (
                              <button type="button" className="btn-danger btn-sm" onClick={() => onDeleteAttendee(item._id, item.name)}>
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <button type="button" className="report-print-hide btn-primary mt-5 w-full justify-center" onClick={onPrintReport}>
          Print Report
        </button>
      </div>
    </div>
    </>
  );
}

export default ReportView;

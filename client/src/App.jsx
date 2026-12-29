import { useCallback, useEffect, useRef, useState } from "react";
import API from "./api";
import { generateTicketMessage, generateWhatsAppLink } from "./utils/ticketMessage";
import { blobToDataURL, downloadBlob, generateTicketImage, getTicketFileName } from "./utils/ticketImage";
import { describeScanValue } from "./utils/scanValue";
import { playScanSound } from "./utils/scanSound";
import Sidebar from "./components/Sidebar";
import Dashboard from "./components/Dashboard";
import CategoryForm from "./components/CategoryForm";
import FacilityForm from "./components/FacilityForm";
import UserManagement from "./components/UserManagement";
import CheckInScanner from "./components/CheckInScanner";
import AttendeeForm from "./components/AttendeeForm";
import BulkAddMembers from "./components/BulkAddMembers";
import ReportView from "./components/ReportView";
import EventArchive from "./components/EventArchive";
import Login from "./components/Login";

const ROLE_MENU_ACCESS = {
  Admin: [
    "dashboard",
    "add-category",
    "add-facility",
    "users",
    "attendees",
    "check-in",
    "member-report",
    "facility-report",
    "registration-report",
    "event-archive",
  ],
  DataEntry: [
    "dashboard",
    "attendees",
    "member-report",
    "registration-report",
  ],
  Scanner: ["dashboard", "check-in", "facility-report"],
};

// ─── Robust role normalizer ────────────────────────────────────────────────────
// Strips spaces, underscores, hyphens and lowercases before comparing,
// so "Data Entry", "data_entry", "DataEntry", "DATA-ENTRY" all map to "DataEntry".
const normalizeRole = (role) => {
  const value = String(role || "").toLowerCase().replace(/[\s_\-]+/g, "");

  console.log(
    `[normalizeRole] raw value from DB: "${role}"  →  normalized key: "${value}"`
  );

  if (value === "admin") return "Admin";
  if (value === "dataentry") return "DataEntry";
  if (value === "scanner") return "Scanner";

  console.warn(
    `[normalizeRole] Unrecognized role "${role}". ` +
      `Add a matching case above or fix the value stored in MongoDB. Defaulting to Scanner.`
  );
  return "Scanner";
};

function App() {
  // ── Auth state ──────────────────────────────────────────────────────────────
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser]         = useState(null);
  const [authToken, setAuthToken]             = useState(null);

  const [activeMenu, setActiveMenu] = useState("dashboard");

  const menuItems = [
    { id: "dashboard",            label: "Dashboard"            },
    { id: "add-category",         label: "Add Category"         },
    { id: "add-facility",         label: "Add Facility"         },
    { id: "users",                label: "Create Login"         },
    { id: "attendees",            label: "Member"               },
    { id: "check-in",             label: "Check-In"             },
    { id: "member-report",        label: "Member Report"        },
    { id: "facility-report",      label: "Facility Report"      },
    { id: "registration-report",  label: "Registration Report"  },
    { id: "event-archive",        label: "Event Archive"        },
  ];

  const currentRole   = normalizeRole(currentUser?.role);
  const allowedMenus  = ROLE_MENU_ACCESS[currentRole] || ROLE_MENU_ACCESS.Scanner;

  // ── Form state ──────────────────────────────────────────────────────────────
  const [categoryForm, setCategoryForm] = useState({
    categoryName: "",
  });

  const [facilityForm, setFacilityForm] = useState({
    facilityName: "", description: "",
  });

  const [userForm, setUserForm] = useState({
    name: "", username: "", password: "", role: "",
  });

  const [attendeeForm, setAttendeeForm] = useState({
    name: "", mobile: "", category: "", amount: "", coverAmount: "", sendWhatsApp: false,
  });

  const [checkInForm, setCheckInForm] = useState({
    scanValue: "", facility: "",
  });

  // ── Data state ──────────────────────────────────────────────────────────────
  const [categories,     setCategories]     = useState([]);
  const [facilities,     setFacilities]     = useState([]);
  const [users,          setUsers]          = useState([]);
  const [attendees,      setAttendees]      = useState([]);
  const [dashboardStats, setDashboardStats] = useState({
    totalAttendees:      0,
    checkedInCount:      0,
    pendingCount:        0,
    totalTicketAmount:   0,
    totalCoverAmount:    0,
    whatsappSentCount:   0,
    whatsappFailedCount: 0,
    duplicateScanCount:  0,
    categoryWiseCount:   [],
  });

  // ── Loading state ───────────────────────────────────────────────────────────
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [facilityLoading, setFacilityLoading] = useState(false);
  const [userLoading,     setUserLoading]     = useState(false);
  const [editingUserId,   setEditingUserId]   = useState(null);
  const [attendeeLoading, setAttendeeLoading] = useState(false);
  const [checkInLoading,  setCheckInLoading]  = useState(false);
  const [checkInResult,   setCheckInResult]   = useState(null);
  const [recentScans,     setRecentScans]     = useState([]);

  const [editingAttendeeId, setEditingAttendeeId] = useState(null);
  // Report the edit was opened from ({ menu, scrollTop }); Update / Cancel goes back to it
  const [editReturn, setEditReturn] = useState(null);
  // Entry tab the Member Report opens on ("pending" from the dashboard's Pending Entry card)
  const [memberEntryPreset, setMemberEntryPreset] = useState("");
  const mainRef = useRef(null);
  const [whatsappAutoSend,  setWhatsappAutoSend]  = useState(false);
  // Ticket number shown on the Register Member form: the next one, or the member being edited
  const [nextRegistrationNo, setNextRegistrationNo] = useState("");
  const [editingRegistrationNo, setEditingRegistrationNo] = useState("");

  const scanInputRef         = useRef(null);
  const scanBufferRef        = useRef("");
  const scanBufferTimeoutRef = useRef(null);

  // ── Restore session from localStorage ──────────────────────────────────────
  useEffect(() => {
    const savedToken = localStorage.getItem("authToken");
    const savedUser  = localStorage.getItem("authUser");

    if (savedToken && savedUser) {
      try {
        const user = JSON.parse(savedUser);
        console.log("[session restore] user:", user);
        setAuthToken(savedToken);
        setCurrentUser(user);
        setIsAuthenticated(true);
        API.defaults.headers.common["Authorization"] = `Bearer ${savedToken}`;
      } catch (error) {
        console.error("Error parsing saved auth data:", error);
        localStorage.clear();
      }
    }
  }, []);

  // ── Fetch helpers ───────────────────────────────────────────────────────────
  const fetchCategories = async () => {
    try {
      const res = await API.get("/categories");
      setCategories(res.data);
    } catch (err) {
      console.error("fetchCategories:", err);
      alert("Failed to load categories");
    }
  };

  const fetchFacilities = async () => {
    try {
      const res = await API.get("/facilities");
      setFacilities(res.data);
    } catch (err) {
      console.error("fetchFacilities:", err);
    }
  };

  const fetchUsers = async () => {
    try {
      const res = await API.get("/users");
      setUsers(res.data);
    } catch (err) {
      console.error("fetchUsers:", err);
    }
  };

  const fetchAttendees = async (filter = "all") => {
    try {
      let url = "/reports/attendees";
      if (filter === "checked-in") url += "?status=checked-in";
      else if (filter === "pending") url += "?status=pending";
      const res = await API.get(url);
      setAttendees(res.data.attendees);
      if (res.data.summary) setDashboardStats(res.data.summary);
    } catch (err) {
      console.error("fetchAttendees:", err);
      alert("Failed to load attendees");
    }
  };

  const fetchDashboardSummary = async () => {
    try {
      const res = await API.get("/dashboard/summary");
      setDashboardStats(res.data);
    } catch (err) {
      console.error("fetchDashboardSummary:", err);
    }
  };

  const fetchNextRegistrationNo = async () => {
    try {
      const res = await API.get("/attendees/next-registration-no");
      setNextRegistrationNo(res.data?.registrationNo || "");
    } catch (err) {
      console.error("fetchNextRegistrationNo:", err);
    }
  };

  const fetchWhatsAppStatus = async () => {
    try {
      const res = await API.get("/whatsapp/status");
      setWhatsappAutoSend(Boolean(res.data?.configured));
    } catch (err) {
      console.error("fetchWhatsAppStatus:", err);
      setWhatsappAutoSend(false);
    }
  };

  const refreshAllData = async () => {
    await Promise.all([
      fetchCategories(),
      fetchFacilities(),
      fetchUsers(),
      fetchAttendees(),
      fetchDashboardSummary(),
      fetchWhatsAppStatus(),
    ]);
  };

  // Refresh data once after authentication is confirmed
  useEffect(() => {
    if (isAuthenticated) refreshAllData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // Keep scan input focused when on check-in screen
  useEffect(() => {
    if (scanInputRef.current) scanInputRef.current.focus();
  }, [activeMenu]);

  // Reports and the dashboard show fresh numbers when opened, including check-ins from other gates
  useEffect(() => {
    if (!isAuthenticated) return;
    if (["member-report", "facility-report", "registration-report", "attendees"].includes(activeMenu)) fetchAttendees();
    if (activeMenu === "attendees") fetchNextRegistrationNo();
    if (activeMenu === "dashboard") fetchDashboardSummary();
  }, [activeMenu, isAuthenticated]);

  // If the active menu is not allowed for the current role, redirect to first allowed
  useEffect(() => {
    if (isAuthenticated && !allowedMenus.includes(activeMenu)) {
      setActiveMenu(allowedMenus[0] || "dashboard");
    }
  }, [isAuthenticated, activeMenu, allowedMenus]);

  // ── Form change handlers ────────────────────────────────────────────────────
  const handleCategoryChange  = (e) => setCategoryForm(p => ({ ...p, [e.target.name]: e.target.value }));
  const handleFacilityChange  = (e) => setFacilityForm(p => ({ ...p, [e.target.name]: e.target.value }));
  const handleUserChange      = (e) => setUserForm(p => ({ ...p, [e.target.name]: e.target.value }));
  const handleCheckInChange   = (e) => setCheckInForm(p => ({ ...p, [e.target.name]: e.target.value }));

  const handleAttendeeChange  = (e) => {
    const { name, value, type, checked } = e.target;
    // Member names are stored in capitals (as printed on the ticket)
    const nextValue = type === "checkbox" ? checked : name === "name" ? value.toUpperCase() : value;
    setAttendeeForm(p => ({ ...p, [name]: nextValue }));
  };

  // ── Reset helpers ───────────────────────────────────────────────────────────
  const resetCategoryForm = () => setCategoryForm({ categoryName: "" });
  const resetFacilityForm = () => setFacilityForm({ facilityName: "", description: "" });

  const resetAttendeeForm = () => {
    setAttendeeForm({ name: "", mobile: "", category: "", amount: "", coverAmount: "", sendWhatsApp: false });
    setEditingAttendeeId(null);
    setEditingRegistrationNo("");
  };

  // ── Attendee edit / delete ──────────────────────────────────────────────────
  const handleEditAttendee = (attendee) => {
    setEditingAttendeeId(attendee._id);
    setEditingRegistrationNo(attendee.registrationNo || "");
    setAttendeeForm({
      name:     attendee.name     || "",
      mobile:   attendee.mobile   || "",
      category: attendee.category?._id || "",
      amount:      attendee.amount      ?? "",
      coverAmount: attendee.coverAmount ?? "",
      sendWhatsApp: false,
    });
    setEditReturn(activeMenu === "attendees" ? null : { menu: activeMenu, scrollTop: mainRef.current?.scrollTop || 0 });
    setActiveMenu("attendees");
    mainRef.current?.scrollTo({ top: 0 });
  };

  // Leaving the form another way (menu click) forgets the way back
  useEffect(() => {
    if (activeMenu !== "attendees") setEditReturn(null);
    if (activeMenu !== "member-report" && activeMenu !== "attendees") setMemberEntryPreset("");
  }, [activeMenu]);

  const showPendingMembers = () => {
    setMemberEntryPreset("pending");
    setActiveMenu("member-report");
    mainRef.current?.scrollTo({ top: 0 });
  };

  // After Update / Cancel: back to the report the edit came from, at the same place (search kept)
  const finishEdit = () => {
    resetAttendeeForm();
    if (!editReturn) return;
    setActiveMenu(editReturn.menu);
    setEditReturn(null);
    requestAnimationFrame(() => mainRef.current?.scrollTo({ top: editReturn.scrollTop }));
  };

  const handleDeleteCategory = async (categoryId, categoryName) => {
    if (!window.confirm(`Are you sure you want to delete the category "${categoryName}"?`)) return;
    try {
      await API.delete(`/categories/${categoryId}`);
      await Promise.all([fetchCategories(), fetchDashboardSummary()]);
      alert("Category deleted successfully");
    } catch (err) {
      console.error("handleDeleteCategory:", err);
      alert(err?.response?.data?.message || "Failed to delete category");
    }
  };

  // ── Submit handlers ─────────────────────────────────────────────────────────
  const handleCategorySubmit = async (e) => {
    e.preventDefault();
    if (!categoryForm.categoryName.trim()) {
      alert("Please enter a category name"); return;
    }
    try {
      setCategoryLoading(true);
      await API.post("/categories", {
        categoryName: categoryForm.categoryName.trim(),
      });
      resetCategoryForm();
      await Promise.all([fetchCategories(), fetchDashboardSummary()]);
      alert("Category added successfully");
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to add category");
    } finally {
      setCategoryLoading(false);
    }
  };

  const handleFacilitySubmit = async (e) => {
    e.preventDefault();
    if (!facilityForm.facilityName) { alert("Please enter facility name"); return; }
    try {
      setFacilityLoading(true);
      await API.post("/facilities", {
        facilityName: facilityForm.facilityName,
        description:  facilityForm.description,
        status:       "Active",
      });
      resetFacilityForm();
      await fetchFacilities();
      alert("Facility added successfully");
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to add facility");
    } finally {
      setFacilityLoading(false);
    }
  };

  // Edit fills the Create Login form; a blank password keeps the current one
  const handleEditUser = (user) => {
    setEditingUserId(user._id);
    setUserForm({ name: user.name || "", username: user.username || "", password: "", role: user.role || "", status: user.status || "Active" });
    mainRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetUserForm = () => {
    setEditingUserId(null);
    setUserForm({ name: "", username: "", password: "", role: "" });
  };

  const handleDeleteUser = async (user) => {
    if (!window.confirm(
      `Delete the login "${user.username}" (${user.name})?\n\n` +
      "They can't log in any more. Members they registered or scanned stay, but reports may no longer show who did it.\n" +
      "To only stop them logging in, use Edit → Status: Inactive instead."
    )) return;
    try {
      await API.delete(`/users/${user._id}`);
      if (editingUserId === user._id) resetUserForm();
      await fetchUsers();
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to delete user");
    }
  };

  const handleUserSubmit = async (e) => {
    e.preventDefault();
    if (editingUserId) {
      if (!userForm.name || !userForm.username) { alert("Name and username are required"); return; }
      try {
        setUserLoading(true);
        await API.put(`/users/${editingUserId}`, {
          name:     userForm.name,
          username: userForm.username,
          role:     userForm.role || undefined,
          status:   userForm.status || undefined,
          ...(userForm.password ? { password: userForm.password } : {}),
        });
        resetUserForm();
        await fetchUsers();
        alert("User updated successfully");
      } catch (err) {
        alert(err?.response?.data?.message || "Failed to update user");
      } finally {
        setUserLoading(false);
      }
      return;
    }
    if (!userForm.name || !userForm.username || !userForm.password) {
      alert("Please fill all required fields"); return;
    }
    try {
      setUserLoading(true);
      await API.post("/users", {
        name:     userForm.name,
        username: userForm.username,
        password: userForm.password,
        role:     userForm.role || "DataEntry",
        status:   "Active",
      });
      setUserForm({ name: "", username: "", password: "", role: "" });
      await fetchUsers();
      alert("User created successfully");
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to create user");
    } finally {
      setUserLoading(false);
    }
  };

  const handleAttendeeSubmit = async (e) => {
    e.preventDefault();
    if (!attendeeForm.name || !attendeeForm.mobile || !attendeeForm.category) {
      alert("Name, mobile, and category are required"); return;
    }
    if (attendeeForm.amount === "" || attendeeForm.coverAmount === "") {
      alert("Ticket price and cover price are required"); return;
    }
    try {
      setAttendeeLoading(true);
      const { sendWhatsApp, ...form } = attendeeForm;
      const payload = {
        ...form,
        amount:      Number(form.amount),
        coverAmount: Number(form.coverAmount),
      };
      const isUpdate = Boolean(editingAttendeeId);
      const res = isUpdate
        ? await API.put(`/attendees/${editingAttendeeId}`, payload)
        : await API.post("/attendees", payload);

      // Open WhatsApp right away (no alert first, so the popup isn't blocked)
      if (sendWhatsApp) await handleSendWhatsApp(res.data, { updated: isUpdate });
      else alert(isUpdate ? `${res.data.registrationNo} updated successfully` : `Member added: ticket ${res.data.registrationNo}`);
      if (isUpdate) finishEdit();
      else resetAttendeeForm();
      await Promise.all([fetchAttendees(), fetchDashboardSummary(), fetchNextRegistrationNo()]);
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to save attendee");
    } finally {
      setAttendeeLoading(false);
    }
  };

  const performCheckIn = useCallback(async (rawScanValue) => {
    const scanValue = String(rawScanValue || "").trim();
    if (!scanValue) { alert("Please scan or enter a ticket code"); return; }

    // Session log shown under the scanner (latest first)
    const logScan = (allowed, message, attendee) => {
      playScanSound(allowed);
      setRecentScans(p => [
        { id: `${Date.now()}-${p.length}`, allowed, message, attendee, label: describeScanValue(scanValue), at: new Date() },
        ...p,
      ].slice(0, 10));
    };

    try {
      setCheckInLoading(true);
      setCheckInResult(null);
      // Show "PLDN0001 · name" instead of the long QR text while checking
      setCheckInForm(p => ({ ...p, scanValue: describeScanValue(scanValue) }));
      const res = await API.post("/checkin", {
        scanValue,
        facility:    checkInForm.facility,
        notes:       "",
      });
      setCheckInResult({ type: "success", message: res.data.message, attendee: res.data.attendee });
      logScan(true, res.data.message, res.data.attendee);
      // Keep the selected gate for the next scan
      setCheckInForm(p => ({ ...p, scanValue: "" }));
      // Only the small summary refreshes per scan: with many gates scanning, reloading the full
      // member list each time would load the server. Reports reload when they are opened.
      void fetchDashboardSummary();
    } catch (err) {
      setCheckInResult({
        type:     "error",
        message:  err?.response?.data?.message || "Check-in failed",
        attendee: err?.response?.data?.attendee || null,
      });
      logScan(false, err?.response?.data?.message || "Check-in failed", err?.response?.data?.attendee || null);
      setCheckInForm(p => ({ ...p, scanValue: "" }));
    } finally {
      setCheckInLoading(false);
      setTimeout(() => { if (scanInputRef.current) scanInputRef.current.focus(); }, 100);
    }
  }, [checkInForm.facility]);

  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    await performCheckIn(checkInForm.scanValue);
  };

  // Global QR / barcode scanner listener (hardware scanners send keydown events)
  useEffect(() => {
    if (!isAuthenticated || activeMenu !== "check-in") return;

    const handleGlobalScan = (event) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      const activeEl = document.activeElement;
      const isScanInputFocused =
        activeEl?.tagName === "INPUT" && activeEl?.getAttribute("name") === "scanValue";
      if (isScanInputFocused) return;

      if (event.key === "Enter") {
        const captured = scanBufferRef.current.trim();
        scanBufferRef.current = "";
        if (scanBufferTimeoutRef.current) {
          clearTimeout(scanBufferTimeoutRef.current);
          scanBufferTimeoutRef.current = null;
        }
        if (captured && !checkInLoading) {
          event.preventDefault();
          setCheckInForm(p => ({ ...p, scanValue: captured }));
          void performCheckIn(captured);
        }
        return;
      }

      if (event.key.length !== 1) return;
      scanBufferRef.current += event.key;
      if (scanBufferTimeoutRef.current) clearTimeout(scanBufferTimeoutRef.current);
      scanBufferTimeoutRef.current = setTimeout(() => {
        scanBufferRef.current = "";
        scanBufferTimeoutRef.current = null;
      }, 150);
    };

    window.addEventListener("keydown", handleGlobalScan);
    return () => {
      window.removeEventListener("keydown", handleGlobalScan);
      scanBufferRef.current = "";
      if (scanBufferTimeoutRef.current) {
        clearTimeout(scanBufferTimeoutRef.current);
        scanBufferTimeoutRef.current = null;
      }
    };
  }, [activeMenu, isAuthenticated, checkInLoading, performCheckIn]);

  // ── Misc handlers ───────────────────────────────────────────────────────────
  const handlePrintReport = () => window.print();

  // Automatic send: the server delivers the rendered ticket through the WhatsApp Cloud API.
  // Returns false when it could not send, so the caller can fall back to the manual flow.
  const sendTicketViaApi = async (attendee) => {
    try {
      const blob = await generateTicketImage(attendee, "image/jpeg");
      await API.post(`/attendees/${attendee._id}/resend-whatsapp`, {
        ticketImage: await blobToDataURL(blob),
      });
      alert(`Ticket sent on WhatsApp to ${attendee.mobile}`);
      await Promise.all([fetchAttendees(), fetchDashboardSummary()]);
      return true;
    } catch (err) {
      console.error("sendTicketViaApi:", err);
      alert(
        `Automatic WhatsApp send failed: ${err?.response?.data?.message || err.message}\n\n` +
        "Opening WhatsApp so you can send it manually."
      );
      return false;
    }
  };

  // Manual send: copy the ticket image, then open the member's chat to paste it (Cmd/Ctrl+V)
  const handleSendWhatsApp = async (attendee, options) => {
    const link = generateWhatsAppLink(attendee, options);
    if (!link) { alert("Mobile number not found for this attendee"); return; }

    if (whatsappAutoSend && await sendTicketViaApi(attendee)) return;

    const ticketPromise = generateTicketImage(attendee);
    const fileName = getTicketFileName(attendee);

    // Phones: share the image straight to WhatsApp via the share sheet
    if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare) {
      try {
        const file = new File([await ticketPromise], fileName, { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text: generateTicketMessage(attendee, options) });
          return;
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": ticketPromise })]);
    } catch (err) {
      // Clipboard unavailable: download it so it can be attached from Downloads
      console.error("Copy ticket image:", err);
      downloadBlob(await ticketPromise, fileName);
    }

    // The desktop app link hands off to WhatsApp without leaving or adding a tab
    if (link.startsWith("whatsapp:")) {
      window.location.href = link;
      return;
    }

    if (!window.open(link, "_blank")) {
      alert("Popup blocked. Allow popups for this site, then click WhatsApp again.");
    }
  };

  // Bulk send through the Cloud API, one member at a time. Meta allows only about one message
  // every 6 s to the same number, so members sharing a mobile are spaced out.
  // Stops after 3 failures in a row: that points to a setup/billing problem, not one bad number.
  const handleSendAllTickets = async (members, onProgress) => {
    const lastSentTo = {};
    let sent = 0;
    const failed = [];
    let failuresInARow = 0;
    // Keep the screen on: a sleeping computer pauses the sending until it wakes up
    const wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);

    for (const [index, member] of members.entries()) {
      onProgress(index + 1, members.length);
      const wait = (lastSentTo[member.mobile] || 0) + 7000 - Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.max(wait, 1000)));

      try {
        const blob = await generateTicketImage(member, "image/jpeg");
        await API.post(`/attendees/${member._id}/resend-whatsapp`, {
          ticketImage: await blobToDataURL(blob),
        });
        sent += 1;
        failuresInARow = 0;
      } catch (err) {
        failed.push(`${member.registrationNo} ${member.name}: ${err?.response?.data?.message || err.message}`);
        failuresInARow += 1;
      }
      lastSentTo[member.mobile] = Date.now();
      if (failuresInARow >= 3) break;
    }
    wakeLock?.release().catch(() => {});

    await Promise.all([fetchAttendees(), fetchDashboardSummary()]);
    const stopped = failuresInARow >= 3 ? "\n\nStopped after 3 failures in a row. Fix the problem below, then click again to send the rest." : "";
    alert(
      `Tickets sent: ${sent}` +
      (failed.length ? `\nFailed: ${failed.length}\n\n${failed.slice(0, 10).join("\n")}` : "") +
      stopped
    );
  };

  // Only logins the server allows (currentUser.canDeleteMembers) see Delete
  const handleDeleteAttendee = async (attendeeId, name) => {
    const member = attendees.find((item) => item._id === attendeeId);
    const label = `${member?.registrationNo || ""} ${name || ""}`.trim();
    if (!window.confirm(`Delete ${label}?\n\nTheir ticket will stop working at the gate. This cannot be undone.`)) return;
    try {
      await API.delete(`/attendees/${attendeeId}`);
      await Promise.all([fetchAttendees(), fetchDashboardSummary(), fetchNextRegistrationNo()]);
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to delete member");
    }
  };

  // Closes gaps in PLDN numbers (left by deleted members) and redraws the moved members' QR codes
  const handleRenumberMembers = async (missing) => {
    const shown = missing.slice(0, 10).join(", ") + (missing.length > 10 ? ` and ${missing.length - 10} more` : "");
    if (!window.confirm(
      `These ticket numbers are not used: ${shown}.\n\n` +
      "Renumber the members after them so the numbers run without gaps (order stays the same)? " +
      "Their QR codes are made again with the new number.\n\n" +
      "Members already sent a ticket or checked in keep their number."
    )) return;
    try {
      const res = await API.post("/attendees/renumber");
      const { changed, keptFrom } = res.data;
      await Promise.all([fetchAttendees(), fetchNextRegistrationNo()]);
      const range = changed.length ? `\n${changed[0].from} → ${changed[0].to} … ${changed[changed.length - 1].from} → ${changed[changed.length - 1].to}` : "";
      const kept = keptFrom ? `\n\nNumbers up to ${keptFrom} were kept (tickets already sent or used).` : "";
      alert(`Renumbered ${changed.length} members.${range}${kept}`);
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to renumber members");
    }
  };

  const handleResendWhatsApp = async (attendeeId) => {
    try {
      await API.post(`/attendees/${attendeeId}/resend-whatsapp`);
      alert("WhatsApp ticket resent successfully");
      await Promise.all([fetchAttendees(), fetchDashboardSummary()]);
    } catch (err) {
      alert(err?.response?.data?.message || "Failed to resend WhatsApp");
    }
  };

  // ── Auth handlers ───────────────────────────────────────────────────────────
  const handleLoginSuccess = (user, token) => {
    // ↓ Keep this log until role routing is confirmed working, then remove it
    console.log("[handleLoginSuccess] user object from API:", user);
    console.log("[handleLoginSuccess] role field value:", user?.role);

    setCurrentUser(user);
    setAuthToken(token);
    setIsAuthenticated(true);
    API.defaults.headers.common["Authorization"] = `Bearer ${token}`;
    // refreshAllData is triggered by the isAuthenticated useEffect above
  };

  const handleLogout = () => {
    if (!window.confirm("Are you sure you want to logout?")) return;
    localStorage.removeItem("authToken");
    localStorage.removeItem("authUser");
    setIsAuthenticated(false);
    setCurrentUser(null);
    setAuthToken(null);
    delete API.defaults.headers.common["Authorization"];
    setActiveMenu("dashboard");
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Sora:wght@400;600;700;800&family=DM+Mono:wght@400;500;700&family=DM+Sans:wght@400;500;600&display=swap');
        *, *::before, *::after { box-sizing: border-box; }
        html, body, #root { height: 100%; margin: 0; padding: 0; }

        .app-shell {
          display: flex;
          height: 100vh;
          overflow: hidden;
          background: #f0f6fb;
        }

        .app-main {
          flex: 1;
          min-width: 0;
          overflow-y: auto;
          overflow-x: hidden;
          background:
            radial-gradient(ellipse 800px 500px at 8% 0%, #c2e8e3 0%, transparent 55%),
            radial-gradient(ellipse 600px 500px at 92% 100%, #d4e8f8 0%, transparent 55%),
            #edf3fa;
        }

        .app-inner {
          max-width: 1380px;
          margin: 0 auto;
          padding: 28px 28px 48px;
          display: flex;
          flex-direction: column;
          gap: 22px;
        }

        .mobile-nav {
          position: sticky; top: 0; z-index: 20;
          border-radius: 14px;
          border: 1px solid rgba(210,224,239,0.8);
          background: rgba(255,255,255,0.88);
          backdrop-filter: blur(14px);
          padding: 12px 14px;
          display: none;
        }
        @media (max-width: 768px) { .mobile-nav { display: block; } }

        .mobile-nav-label {
          font-size: 9.5px; font-weight: 700; letter-spacing: 0.18em;
          text-transform: uppercase; color: #94a3b8;
          font-family: 'DM Mono', monospace; margin-bottom: 8px;
        }
        .mobile-nav-pills { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
        .mobile-nav-pills::-webkit-scrollbar { display: none; }

        .pill {
          white-space: nowrap; border: none; cursor: pointer;
          border-radius: 99px; padding: 6px 14px;
          font-size: 11.5px; font-weight: 600;
          font-family: 'DM Sans', sans-serif;
          transition: background 0.15s, color 0.15s;
        }
        .pill.active  { background: #1a8f84; color: #fff; }
        .pill.inactive { background: #f1f5f9; color: #475569; }
        .pill.inactive:hover { background: #e2e8f0; }

        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(10px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .fade-up { animation: fadeUp 0.3s ease both; }

        /* Print only the page content: no sidebar, nav pills or buttons, full page width */
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          html, body, #root { height: auto !important; background: #fff !important; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .sb-aside, .mobile-nav, .print-btn, .print\\:hidden { display: none !important; }
          .app-shell { display: block !important; height: auto !important; overflow: visible !important; background: #fff !important; }
          .app-main { overflow: visible !important; background: #fff !important; }
          .app-inner { max-width: none !important; padding: 0 !important; }
          .fade-up { animation: none !important; }
        }
      `}</style>

      {!isAuthenticated ? (
        <Login onLoginSuccess={handleLoginSuccess} />
      ) : (
        <div className="app-shell">

          <Sidebar
            activeMenu={activeMenu}
            setActiveMenu={setActiveMenu}
            currentUser={currentUser}
            allowedMenus={allowedMenus}
            onLogout={handleLogout}
          />

          <main className="app-main" ref={mainRef}>
            <div className="app-inner">

              {/* Mobile pill navigation */}
              <div className="mobile-nav">
                <p className="mobile-nav-label">Navigate</p>
                <div className="mobile-nav-pills">
                  {menuItems.map((item) =>
                    allowedMenus.includes(item.id) ? (
                      <button
                        key={item.id}
                        type="button"
                        className={`pill ${activeMenu === item.id ? "active" : "inactive"}`}
                        onClick={() => setActiveMenu(item.id)}
                      >
                        {item.label}
                      </button>
                    ) : null
                  )}
                </div>
              </div>

              {/* ── Views ── */}
              <div className="fade-up" key={activeMenu}>

                {activeMenu === "dashboard" && (
                  <Dashboard
                    dashboardStats={dashboardStats}
                    onPrintReport={handlePrintReport}
                    onShowPending={allowedMenus.includes("member-report") ? showPendingMembers : undefined}
                  />
                )}

                {activeMenu === "add-category" && (
                  <CategoryForm
                    categoryForm={categoryForm}
                    categories={categories}
                    categoryLoading={categoryLoading}
                    onFormChange={handleCategoryChange}
                    onSubmit={handleCategorySubmit}
                    onReset={resetCategoryForm}
                    onDelete={handleDeleteCategory}
                  />
                )}

                {activeMenu === "add-facility" && (
                  <FacilityForm
                    facilityForm={facilityForm}
                    facilities={facilities}
                    facilityLoading={facilityLoading}
                    onFormChange={handleFacilityChange}
                    onSubmit={handleFacilitySubmit}
                    onReset={resetFacilityForm}
                  />
                )}

                {activeMenu === "users" && (
                  <UserManagement
                    userForm={userForm}
                    userLoading={userLoading}
                    users={users}
                    onFormChange={handleUserChange}
                    onSubmit={handleUserSubmit}
                    editingUserId={editingUserId}
                    currentUserId={currentUser?._id}
                    onEditUser={handleEditUser}
                    onDeleteUser={handleDeleteUser}
                    onCancelEdit={resetUserForm}
                  />
                )}

                {activeMenu === "attendees" && (
                  <AttendeeForm
                    attendeeForm={attendeeForm}
                    attendeeLoading={attendeeLoading}
                    editingAttendeeId={editingAttendeeId}
                    registrationNo={editingAttendeeId ? editingRegistrationNo : nextRegistrationNo}
                    categories={categories}
                    onFormChange={handleAttendeeChange}
                    onSubmit={handleAttendeeSubmit}
                    onCancelEdit={finishEdit}
                  />
                )}

                {activeMenu === "attendees" && !editingAttendeeId && (
                  <BulkAddMembers
                    categories={categories}
                    onAdded={() => { fetchAttendees(); fetchNextRegistrationNo(); fetchDashboardSummary(); }}
                  />
                )}

                {activeMenu === "check-in" && (
                  <CheckInScanner
                    checkInForm={checkInForm}
                    checkInLoading={checkInLoading}
                    checkInResult={checkInResult}
                    recentScans={recentScans}
                    onDeleteScan={(id) => setRecentScans(p => p.filter(scan => scan.id !== id))}
                    onClearScans={() => setRecentScans([])}
                    onDismissResult={() => setCheckInResult(null)}
                    scanInputRef={scanInputRef}
                    facilities={facilities}
                    onFormChange={handleCheckInChange}
                    onSubmit={handleCheckInSubmit}
                  />
                )}

                {(activeMenu === "member-report" || (activeMenu === "attendees" && editReturn?.menu === "member-report")) && (
                  <div style={activeMenu === "member-report" ? undefined : { display: "none" }}>
                  <ReportView
                    type="member"
                    initialEntryFilter={memberEntryPreset}
                    attendees={attendees}
                    facilities={facilities}
                    users={users}
                    onPrintReport={handlePrintReport}
                    onSendWhatsApp={handleSendWhatsApp}
                    onSendAllTickets={whatsappAutoSend ? handleSendAllTickets : undefined}
                    onResendWhatsApp={handleResendWhatsApp}
                    onEditAttendee={handleEditAttendee}
                    onDeleteAttendee={currentUser?.canDeleteMembers ? handleDeleteAttendee : undefined}
                    onRenumberMembers={currentUser?.canDeleteMembers ? handleRenumberMembers : undefined}
                    onFetchAttendees={fetchAttendees}
                  />
                  </div>
                )}

                {activeMenu === "facility-report" && (
                  <ReportView
                    type="facility"
                    attendees={attendees}
                    facilities={facilities}
                    users={users}
                    onPrintReport={handlePrintReport}
                  />
                )}

                {activeMenu === "event-archive" && (
                  <EventArchive
                    facilities={facilities}
                    users={users}
                    onPrintReport={handlePrintReport}
                    onChanged={refreshAllData}
                  />
                )}

                {activeMenu === "registration-report" && (
                  <ReportView
                    type="registration"
                    attendees={attendees}
                    facilities={facilities}
                    users={users}
                    onPrintReport={handlePrintReport}
                  />
                )}

              </div>
            </div>
          </main>

        </div>
      )}
    </>
  );
}

export default App;
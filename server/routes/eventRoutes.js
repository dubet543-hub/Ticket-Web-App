const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();

const Attendee = require("../models/Attendee");
const ArchivedEvent = require("../models/ArchivedEvent");
const ArchivedAttendee = require("../models/ArchivedAttendee");
const Category = require("../models/Category");
const Facility = require("../models/Facility");
const User = require("../models/User");
const { requireAdmin, userLabel } = require("../middleware/auth");

router.use(requireAdmin);

const httpError = (status, message) => Object.assign(new Error(message), { status });

const sendError = (res, error, message) => {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(`${message}:`, error);
  res.status(500).json({ message, error: error.message });
};

const summarize = (members) => ({
  totalAttendees: members.length,
  checkedInCount: members.filter((member) => member.isCheckedIn).length,
  totalTicketAmount: members.reduce((sum, member) => sum + (member.amount || 0), 0),
  totalCoverAmount: members.reduce((sum, member) => sum + (member.coverAmount || 0), 0),
});

// Archived events (latest first) and the size of the current one
router.get("/", async (req, res) => {
  try {
    const [events, members] = await Promise.all([
      ArchivedEvent.find().sort({ closedAt: -1 }).lean(),
      Attendee.find({}, { isCheckedIn: 1, amount: 1, coverAmount: 1 }).lean(),
    ]);
    res.json({ current: summarize(members), events });
  } catch (error) {
    sendError(res, error, "Error fetching events");
  }
});

// Close the current event: moves every member to the archive, so the next one is PLDN0001.
// One transaction: it all happens or none of it does, and a ticket scanned meanwhile makes it
// start again with the new check-in instead of losing it.
router.post("/close", async (req, res) => {
  try {
    const [name, date, venue, organizer] = ["name", "date", "venue", "organizer"].map((key) => String(req.body?.[key] || "").trim());
    if (!name) throw httpError(400, "Event name is required");

    const [categories, facilities, users] = await Promise.all([
      Category.find().lean(),
      Facility.find().lean(),
      User.find({}, { name: 1, username: 1 }).lean(),
    ]);
    const byId = (items) => new Map(items.map((item) => [String(item._id), item]));
    const categoryById = byId(categories);
    const facilityById = byId(facilities);
    const userById = byId(users);

    let event;
    await mongoose.connection.transaction(async (session) => {
      const members = await Attendee.collection.find({}, { session }).toArray();
      if (!members.length) throw httpError(400, "The current event has no members to archive");

      [event] = await ArchivedEvent.create(
        [{ name, date, venue, organizer, closedAt: new Date(), closedBy: userLabel(req.user), summary: summarize(members) }],
        { session }
      );

      await ArchivedAttendee.insertMany(
        members.map((data) => ({
          event: event._id,
          data,
          categoryName: categoryById.get(String(data.category))?.categoryName,
          createdBy: userById.get(String(data.createdBy)),
          facilityNames: Object.fromEntries(
            (data.checkInHistory || [])
              .filter((entry) => entry.facility)
              .map((entry) => [String(entry.facility), facilityById.get(String(entry.facility))?.facilityName || ""])
          ),
        })),
        { session }
      );

      const { deletedCount } = await Attendee.deleteMany({ _id: { $in: members.map((member) => member._id) } }, { session });
      if (deletedCount !== members.length) throw httpError(409, "Members changed while closing. Nothing was closed, please try again.");
    });

    res.status(201).json(event);
  } catch (error) {
    sendError(res, error, "Error closing the event");
  }
});

// Members of an archived event, in the same shape as /reports/attendees
router.get("/:id/attendees", async (req, res) => {
  try {
    const archived = await ArchivedAttendee.find({ event: req.params.id })
      .select("-data.qrCode -data.qrToken")
      .sort({ "data.registrationNo": 1 })
      .lean();

    res.json({
      attendees: archived.map(({ data, categoryName, createdBy, facilityNames }) => ({
        ...data,
        category: { _id: data.category, categoryName },
        createdBy: createdBy || data.createdBy,
        checkInHistory: (data.checkInHistory || []).map((entry) => ({
          ...entry,
          facility: entry.facility && { _id: entry.facility, facilityName: facilityNames?.[String(entry.facility)] },
        })),
      })),
    });
  } catch (error) {
    sendError(res, error, "Error fetching archived members");
  }
});

// Undo a close: puts the members back exactly as they were. Only while the current event is
// empty, because both would use the same ticket numbers.
router.post("/:id/reopen", async (req, res) => {
  try {
    await mongoose.connection.transaction(async (session) => {
      const event = await ArchivedEvent.findById(req.params.id).session(session);
      if (!event) throw httpError(404, "Archived event not found");
      if (await Attendee.countDocuments({}).session(session)) {
        throw httpError(409, "The current event already has members. Close it first, then reopen this one.");
      }

      const archived = await ArchivedAttendee.find({ event: event._id }).session(session).lean();

      // A category deleted since the close comes back, otherwise its members could not be edited
      const existing = new Set((await Category.find({}, { _id: 1 }).session(session).lean()).map(({ _id }) => String(_id)));
      for (const { data, categoryName } of archived) {
        if (!data.category || !categoryName || existing.has(String(data.category))) continue;
        existing.add(String(data.category));
        await Category.create([{ _id: data.category, categoryName }], { session });
      }

      if (archived.length) await Attendee.collection.insertMany(archived.map(({ data }) => data), { session });
      await ArchivedAttendee.deleteMany({ event: event._id }, { session });
      await event.deleteOne({ session });
    });
    res.json({ message: "Event reopened" });
  } catch (error) {
    sendError(res, error, "Error reopening the event");
  }
});

module.exports = router;

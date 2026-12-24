const mongoose = require("mongoose");

// A member of a closed event, kept apart from Attendee so the live screens, the gates and
// the ticket numbers only ever see the current event.
const archivedAttendeeSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: "ArchivedEvent", required: true, index: true },
  // The Attendee document exactly as it was, so the event can be reopened
  data: { type: mongoose.Schema.Types.Mixed, required: true },
  // Names at closing time: reports stay readable if a category, gate or login is deleted later
  categoryName: { type: String },
  createdBy: { type: mongoose.Schema.Types.Mixed },
  facilityNames: { type: mongoose.Schema.Types.Mixed },
});

module.exports = mongoose.model("ArchivedAttendee", archivedAttendeeSchema);

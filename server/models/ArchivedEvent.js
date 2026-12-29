const mongoose = require("mongoose");

// A closed event. Its members are in ArchivedAttendee.
const archivedEventSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // As printed on the reports, e.g. "7 Nov, 2026 · 08:30 PM onwards"
    date: { type: String, trim: true },
    venue: { type: String, trim: true },
    // Company name at the top of the reports
    organizer: { type: String, trim: true },
    closedAt: { type: Date, required: true },
    closedBy: { type: String },
    summary: {
      totalAttendees: { type: Number, default: 0 },
      checkedInCount: { type: Number, default: 0 },
      totalTicketAmount: { type: Number, default: 0 },
      totalCoverAmount: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ArchivedEvent", archivedEventSchema);

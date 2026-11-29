const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  role: { type: String, required: true },
  account: { type: mongoose.Schema.Types.ObjectId, required: true },
  rating: { type: Number, min: 1, max: 5, required: true },
  comment: { type: String, maxlength: 600, required: true },
  authorName: String,
  specialty: String,
  clinicName: String,
  shared: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ role: 1, account: 1 }, { unique: true });
const Review = mongoose.model("PlatformReview", schema);

async function reviewerProfile(role, account) {
  let authorName = "", specialty = "", clinicName = "";
  if (role === "doctor") {
    const doctor = await mongoose.model("Doctor").findById(account).select("name specialization clinicId").populate("clinicId", "clinicName");
    authorName = doctor?.name || "";
    specialty = doctor?.specialization || "";
    clinicName = doctor?.clinicId?.clinicName || "";
  } else if (role === "patient") {
    const patient = await mongoose.model("Patient").findById(account).select("fullName");
    authorName = patient?.fullName || "";
  } else {
    const clinic = await mongoose.model("Clinic").findById(account).select("clinicName");
    authorName = clinic?.clinicName || "";
  }
  return {authorName, specialty, clinicName};
}

module.exports = function registerReviews(app, guards) {
  for (const [role, guard] of Object.entries(guards)) {
    const path = "/api/platform-reviews/" + role + "/mine";
    const owner = req => ({ role, account: req[role + "Id"] });
    app.get(path, guard, async (req, res) => {
      if (req.query.preview !== "1") {
        return res.set("Cache-Control", "no-store").json(await Review.findOne(owner(req)).select("rating comment shared -_id"));
      }
      const [review, profile] = await Promise.all([Review.findOne(owner(req)).select("rating comment shared authorName -_id"), reviewerProfile(role, req[role + "Id"])]);
      res.set("Cache-Control", "no-store").json({review, profile});
    });
    app.put(path, guard, async (req, res) => {
      const { rating, comment, shared } = req.body || {};
      if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof shared !== "boolean" ||
          typeof comment !== "string" || !comment.trim() || comment.trim().length > 600) {
        return res.status(400).json({ message: "Choose a rating and enter up to 600 characters." });
      }
      let authorName = "", specialty = "", clinicName = "";
      if (shared && req.body.shareIdentity === true) {
        ({ authorName, specialty, clinicName } = await reviewerProfile(role, req[role + "Id"]));
        if (!authorName) return res.status(409).json({message:"Update your registered profile name before sharing."});
      }
      await Review.updateOne(owner(req), { $set: { rating, comment: comment.trim(), shared, authorName, specialty, clinicName } }, { upsert: true, runValidators: true });
      res.sendStatus(204);
    });
    app.delete(path, guard, async (req, res) => {
      await Review.deleteOne(owner(req));
      res.sendStatus(204);
    });
  }
  app.get("/api/platform-reviews/public", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(await Review.find({ shared: true }).sort({ updatedAt: -1 }).limit(6).select("role rating comment authorName specialty clinicName"));
  });
};

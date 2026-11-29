const mongoose = require("mongoose");

const Leave = mongoose.model("DoctorLeave", new mongoose.Schema({
  clinicId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
  selfBlocked: Boolean, startTime: String, endTime: String,
  from: String, through: String, reason: { type: String, maxlength: 200 },
  status: { type: String, enum: ["Pending", "Approved", "Declined"], default: "Pending" },
}, { timestamps: true }));

function validDay(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T12:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0,10) === date;
}
function minutes(time) { const [h,m] = time.split(":").map(Number); return h * 60 + m; }
function openingSessions(hours) {
  if (!hours?.isOpen) return [];
  return hours.eveningOpen ? [hours, {openTime: hours.eveningOpen, closeTime: hours.eveningClose}] : [hours];
}
function slotTimes(hours, shifts, booked, date, now = new Date(), blocks = []) {
  if (!hours?.isOpen) return [];
  const sessions = openingSessions(hours);
  const weekday = new Date(date + "T12:00:00").getDay();
  const windows = shifts.filter(s => s.dayOfWeek === weekday);
  const slots = new Set();
  for (const window of windows) {
    if (!(window.slotMinutes > 0)) continue;
    for (let t = minutes(window.startTime); t + window.slotMinutes <= minutes(window.endTime); t += window.slotMinutes) {
      const time = [Math.floor(t/60), t%60].map(n => String(n).padStart(2,"0")).join(":");
      const blocked = blocks.some(b => !b.startTime || (t < minutes(b.endTime) && t + window.slotMinutes > minutes(b.startTime)));
      if (!blocked && sessions.some(p => t >= minutes(p.openTime) && t + window.slotMinutes <= minutes(p.closeTime)) && !booked.includes(time) && new Date(date + "T" + time + ":00+05:30") > now) slots.add(time);
    }
  }
  return [...slots].sort();
}
async function scheduleForDay({ Doctor, Clinic, Appointment, Availability }, clinicId, doctorId, date, exceptId) {
  if (!validDay(date) || !mongoose.isValidObjectId(clinicId) || !mongoose.isValidObjectId(doctorId)) return { slots: [], reason: 'Invalid doctor, clinic or date.' };
  const scope = { clinicId, doctorId };
  const [doctor, clinic, leave, shifts, booked] = await Promise.all([
    Doctor.exists({ _id: doctorId, clinicId, isActive: true }), Clinic.findById(clinicId).select("businessHours"),
    Leave.find({ ...scope, status: "Approved", from: { $lte: date }, through: { $gte: date } }).select('startTime endTime').lean(),
    Availability.find({ ...scope, approved: true }).lean(),
    Appointment.find({ ...scope, date, status: "Confirmed", ...(exceptId && { _id: { $ne: exceptId } }) }).distinct("time"),
  ]);
  if (!doctor || !clinic) return { slots: [], reason: 'The doctor or clinic is no longer active.' };
  const hours = clinic.businessHours.find(h => h.dayOfWeek === new Date(date + "T12:00:00").getDay());
  const now = new Date();
  const slots = slotTimes(hours, shifts, booked, date, now, leave);
  return { slots, hours, shifts, booked, date, now, leave };
}
async function availableSlots(...args) {
  return (await scheduleForDay(...args)).slots;
}
function unavailableReason(day, time) {
  if (day.reason) return day.reason;
  if (!day.hours?.isOpen) return "The clinic is closed on this weekday according to its weekly opening hours.";
  if (new Date(day.date + "T" + time + ":00+05:30") <= day.now) return "The requested time has already passed.";
  if (day.booked.includes(time)) return "Another appointment is already confirmed at this time.";
  if (!openingSessions(day.hours).some(p => p.openTime <= time && time < p.closeTime)) return "Choose a time within the clinic's opening hours.";
  if (day.leave.some(b => !b.startTime || (time >= b.startTime && time < b.endTime))) return "The doctor has approved time off.";
  return "";
}
function register(app, models, { protect, protectDoctor }) {
  app.get("/api/public/slots", async (req, res) => {
    const { clinicId, doctorId, date } = req.query;
    res.set("Cache-Control","no-store").json(await availableSlots(models, clinicId, doctorId, date));
  });
  const ownBlocks = req => ({clinicId:req.clinicId, doctorId:req.doctorId, selfBlocked:true});
  app.get("/api/doctor/time-off", protectDoctor, async (req,res) => {
    res.json(await Leave.find(ownBlocks(req)).sort({from:1,startTime:1}).lean());
  });
  app.post("/api/doctor/time-off", protectDoctor, async (req,res) => {
    const {date, startTime = "", endTime = ""} = req.body;
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!validDay(date) || date < new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"}) ||
      ((startTime !== "" || endTime !== "") && (!clock.test(startTime) || !clock.test(endTime) || startTime >= endTime))) {
      return res.status(400).json({message:"Choose today or a future date and a valid time range."});
    }
    res.json(await Leave.findOneAndUpdate({...ownBlocks(req),from:date,through:date,startTime,endTime},
      {$setOnInsert:{status:"Approved"}},{upsert:true,new:true}));
  });
  app.delete("/api/doctor/time-off/:id", protectDoctor, async (req,res) => {
    await Leave.deleteOne({...ownBlocks(req),_id:req.params.id});
    res.sendStatus(204);
  });
  app.get("/api/doctor/leave", protectDoctor, async (req, res) => res.json(await Leave.find({ clinicId: req.clinicId, doctorId: req.doctorId }).sort({ from: -1 })));
  app.post("/api/doctor/leave", protectDoctor, async (req, res) => {
    const { from, through, reason } = req.body;
    if (!validDay(from) || !validDay(through) || from < new Date().toLocaleDateString("en-CA") || through < from || typeof reason !== "string" || !reason.trim() || reason.length > 200)
      return res.status(400).json({ message: "Enter a valid future date range and a short reason." });
    res.status(201).json(await Leave.create({ clinicId: req.clinicId, doctorId: req.doctorId, from, through, reason }));
  });
  app.get("/api/clinic/leave", protect, async (req,res) => res.json(await Leave.find({ clinicId:req.clinicId }).populate("doctorId","name").sort({ createdAt:-1 })));
  app.patch("/api/clinic/leave/:id", protect, async (req,res) => {
    const { status } = req.body;
    if (!["Approved","Declined"].includes(status)) return res.status(400).json({ message:"Choose a valid decision." });
    const item = await Leave.findOneAndUpdate({ _id:req.params.id, clinicId:req.clinicId,status:"Pending" },{ status },{ new:true });
    if (!item) return res.status(409).json({ message:"Request already reviewed or unavailable." });
    res.json(item);
  });
}
module.exports = { openingSessions, slotTimes, validDay, availableSlots, scheduleForDay, unavailableReason, register };

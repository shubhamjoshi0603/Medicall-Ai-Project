const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const app = require("./server");
const scheduling = require("./scheduling");
const gmail = require("./clinicGmail");

test("request without shifts, receipt, clinic approval and PDF, repeat approval", async t => {
  const id = () => String(new mongoose.Types.ObjectId());
  const doctor = { _id: id(), name: "Dr Example", specialization: "Cardiology", fee: 600 };
  const clinic = { _id: id(), clinicName: "Example Clinic", businessHours: [] };
  const details = { patientName: "Test Patient", phone: "9876543210", patientEmail: "patient@example.invalid",
    doctorId: doctor._id, clinicId: clinic._id, date: "2090-06-14", time: "13:30" };
  let record, slots = [];
  const messages = [];
  const Appointment = mongoose.model("Appointment");
  t.mock.method(mongoose.model("Clinic"), "findById", async () => clinic);
  t.mock.method(mongoose.model("Doctor"), "findOne", async () => doctor);
  t.mock.method(Appointment, "create", async values => (record = { ...values, _id: id() }));
  t.mock.method(Appointment, "findOne", async scope => record.status === scope.status && record.clinicId === scope.clinicId ? record : null);
  t.mock.method(Appointment, "findOneAndUpdate", (scope, update) => ({
    populate() {
      if (scope.status.$in && !scope.status.$in.includes(record.status)) return null;
      if (!scope.status.$in) assert.equal(record.status, scope.status);
      record.status = update.$set?.status || update.status;
      return { ...record, doctorId: doctor };
    }
  }));
  t.mock.method(scheduling, "scheduleForDay", async () => ({ slots: [], date: details.date, now: new Date(), booked: [], leave: [], hours: { isOpen: Boolean(slots.length), openTime: "09:00", closeTime: "14:00" } }));
  t.mock.method(gmail, "sender", async () => ({ email: "clinic@example.invalid", token: "test" }));
  t.mock.method(global, "fetch", async (url, options) => {
    if (url.includes("messages/send")) messages.push(Buffer.from(JSON.parse(options.body).raw, "base64url").toString());
    return { ok: true, json: async () => ({ access_token: "test" }) };
  });
  async function post(path, req) {
    const route = app.router.stack.find(layer => layer.route?.path === path).route;
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await route.stack.at(-1).handle(req, res);
    return res;
  }
  assert.equal((await post("/api/public/appointments", { body: details })).code, 201);
  assert.equal(record.status, "Pending");
  assert.equal(record.quotedFee, 600);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /INR 600/);
  assert.doesNotMatch(messages[0], /application\/pdf/i);
  const confirm = () => post("/api/clinic/appointments/:id/confirm", { clinicId: clinic._id, params: { id: record._id } });
  assert.equal((await confirm()).code, 409);
  assert.equal(record.status, "Pending");
  slots = [details.time];
  assert.equal((await confirm()).code, 200);
  assert.equal(record.status, "Confirmed");
  assert.match(messages[1], /application\/pdf/i);
  assert.match(messages[1], /JVBERi0/); // Base64 PDF header.
  assert.equal((await confirm()).code, 409);
  assert.equal(messages.length, 2);
  t.mock.method(mongoose.model("Patient"), "findById", () => ({ select: async () => ({email: details.patientEmail}) }));
  const cancel = () => post("/api/patient/appointments/:id/cancel", {patientId:id(), params:{id:record._id}});
  assert.equal((await cancel()).body.emailSent, true);
  assert.match(messages[2], /cancelled/i);
  assert.doesNotMatch(messages[2], /application\/pdf/i);
  assert.equal((await cancel()).code, 409);
  assert.equal(messages.length, 3);
  record.status = "Pending";
  const declined = await post("/api/appointments/:id/status", {clinicId:clinic._id, params:{id:record._id}, body:{status:"Cancelled"}});
  assert.equal(declined.body.emailSent, true);
  assert.match(messages[3], /cancelled/i);
});

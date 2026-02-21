const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI);

// ─── SCHEMAS ───────────────────────────────────────────────────────────────

const UserSchema = new mongoose.Schema({
  name: String,
  email: { type: String, unique: true, lowercase: true },
  password: String,
  role: { type: String, enum: ['student', 'teacher'], default: 'student' },
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', UserSchema);

const LinkSchema = new mongoose.Schema({
  studentEmail: String,
  studentName: String,
  teacherEmail: String,
  teacherName: String,
  status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});
const Link = mongoose.model('Link', LinkSchema);

const AssignmentSchema = new mongoose.Schema({
  teacherEmail: String,
  teacherName: String,
  title: String,
  description: String,
  experimentId: String,
  dueDate: String,
  assignedTo: [String], // array of student emails
  createdAt: { type: Date, default: Date.now }
});
const Assignment = mongoose.model('Assignment', AssignmentSchema);

const SubmissionSchema = new mongoose.Schema({
  assignmentId: String,
  studentEmail: String,
  studentName: String,
  data: Object,
  submittedAt: { type: Date, default: Date.now }
});
const Submission = mongoose.model('Submission', SubmissionSchema);

// ─── EMAIL SETUP ───────────────────────────────────────────────────────────

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_PASS
  }
});

async function sendEmail(to, subject, html) {
  try {
    await transporter.sendMail({
      from: `"PHX Physics Sandbox" <${process.env.GMAIL_USER}>`,
      to, subject, html
    });
    console.log('Email sent to', to);
  } catch (err) {
    console.error('Email error:', err.message);
  }
}

// ─── AUTH ROUTES ───────────────────────────────────────────────────────────

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(400).json({ error: 'Email already registered' });
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email: email.toLowerCase(), password: hashed, role });
    const token = jwt.sign({ userId: user._id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user: { name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.status(400).json({ error: 'Email not found' });
    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ error: 'Wrong password' });
    const token = jwt.sign({ userId: user._id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, user: { name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── USERS ─────────────────────────────────────────────────────────────────

app.get('/api/users', async (req, res) => {
  const users = await User.find({}, 'name email role');
  res.json(users);
});

app.get('/api/users/teachers', async (req, res) => {
  const teachers = await User.find({ role: 'teacher' }, 'name email');
  res.json(teachers);
});

// ─── LINKS ─────────────────────────────────────────────────────────────────

app.post('/api/links', async (req, res) => {
  try {
    const { studentEmail, studentName, teacherEmail, teacherName } = req.body;
    const existing = await Link.findOne({ studentEmail, teacherEmail, status: 'pending' });
    if (existing) return res.status(400).json({ error: 'Request already sent' });
    const link = await Link.create({ studentEmail, studentName, teacherEmail, teacherName });
    // Email teacher
    await sendEmail(
      teacherEmail,
      `Connection Request from ${studentName}`,
      `<h2>New Student Request</h2><p><b>${studentName}</b> (${studentEmail}) wants to connect with you.</p><p>Login to Physics Sandbox to accept or reject.</p>`
    );
    res.json(link);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/links/student/:email', async (req, res) => {
  const links = await Link.find({ studentEmail: req.params.email });
  res.json(links);
});

app.get('/api/links/teacher/:email', async (req, res) => {
  const links = await Link.find({ teacherEmail: req.params.email });
  res.json(links);
});

app.put('/api/links/:id', async (req, res) => {
  try {
    const link = await Link.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
    if (req.body.status === 'accepted') {
      await sendEmail(
        link.studentEmail,
        `${link.teacherName} accepted your connection request!`,
        `<h2>Connection Accepted! 🎉</h2><p><b>${link.teacherName}</b> has accepted your connection request.</p><p>You will now receive assignment notifications from them.</p>`
      );
    }
    res.json(link);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── ASSIGNMENTS ───────────────────────────────────────────────────────────

app.post('/api/assignments', async (req, res) => {
  try {
    const { teacherEmail, teacherName, title, description, experimentId, dueDate, assignedTo } = req.body;
    const assignment = await Assignment.create({ teacherEmail, teacherName, title, description, experimentId, dueDate, assignedTo });
    // Email each assigned student
    for (const studentEmail of assignedTo) {
      const student = await User.findOne({ email: studentEmail });
      await sendEmail(
        studentEmail,
        `New Assignment: ${title}`,
        `<h2>New Assignment from ${teacherName} 📚</h2>
         <p>Hi ${student?.name || studentEmail},</p>
         <p>You have a new assignment:</p>
         <h3>${title}</h3>
         <p>${description}</p>
         <p><b>Due Date:</b> ${dueDate}</p>
         <p>Login to Physics Sandbox to complete it.</p>`
      );
    }
    res.json(assignment);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/assignments/student/:email', async (req, res) => {
  const assignments = await Assignment.find({ assignedTo: req.params.email });
  res.json(assignments);
});

app.get('/api/assignments/teacher/:email', async (req, res) => {
  const assignments = await Assignment.find({ teacherEmail: req.params.email });
  res.json(assignments);
});

// ─── SUBMISSIONS ───────────────────────────────────────────────────────────

app.post('/api/submissions', async (req, res) => {
  try {
    const submission = await Submission.create(req.body);
    // Find assignment and notify teacher
    const assignment = await Assignment.findById(req.body.assignmentId);
    if (assignment) {
      await sendEmail(
        assignment.teacherEmail,
        `Assignment Submitted: ${assignment.title}`,
        `<h2>Submission Received 📝</h2><p><b>${req.body.studentName}</b> has submitted assignment: <b>${assignment.title}</b></p>`
      );
    }
    res.json(submission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/submissions/:assignmentId', async (req, res) => {
  const submissions = await Submission.find({ assignmentId: req.params.assignmentId });
  res.json(submissions);
});

// ─── START ─────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

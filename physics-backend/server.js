require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

// ─── MongoDB Connection ───────────────────────────────────────────────────────
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ MongoDB connected'))
  .catch(err => console.error('MongoDB error:', err));

// ─── Models ──────────────────────────────────────────────────────────────────
const UserSchema = new mongoose.Schema({
  email: { type: String, unique: true, required: true },
  password: String,
  full_name: String,
  role: { type: String, enum: ['student', 'teacher'], default: 'student' },
  created_date: { type: Date, default: Date.now }
});
const User = mongoose.model('User', UserSchema);

const LinkSchema = new mongoose.Schema({
  student_email: String,
  student_name: String,
  teacher_email: String,
  teacher_name: String,
  status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
  created_date: { type: Date, default: Date.now }
});
const TeacherStudentLink = mongoose.model('TeacherStudentLink', LinkSchema);

const AssignmentSchema = new mongoose.Schema({
  teacher_email: String,
  teacher_name: String,
  title: String,
  description: String,
  experiment_id: String,
  due_date: String,
  assigned_to: [String], // array of student emails
  created_date: { type: Date, default: Date.now }
});
const Assignment = mongoose.model('Assignment', AssignmentSchema);

const SubmissionSchema = new mongoose.Schema({
  assignment_id: String,
  student_email: String,
  student_name: String,
  data: Object,
  submitted_date: { type: Date, default: Date.now }
});
const Submission = mongoose.model('Submission', SubmissionSchema);

// ─── Email Setup ─────────────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

async function sendEmail(to, subject, html) {
  try {
    await transporter.sendMail({
      from: `"PHX Physics Sandbox" <${process.env.GMAIL_USER}>`,
      to, subject, html
    });
    console.log(`📧 Email sent to ${to}`);
  } catch (err) {
    console.error('Email error:', err.message);
  }
}

// ─── Auth Helper ─────────────────────────────────────────────────────────────
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || 'physics_secret');
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ─── Auth Routes ─────────────────────────────────────────────────────────────
app.post('/api/auth/signup', async (req, res) => {
  const { email, password, full_name, role } = req.body;
  try {
    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ error: 'Email already exists' });
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ email, password: hashed, full_name, role });
    const token = jwt.sign({ id: user._id, email, role }, process.env.JWT_SECRET || 'physics_secret');

    // Welcome email
    await sendEmail(email, 'Welcome to PHX Physics Sandbox!', `
      <h2>Welcome ${full_name}!</h2>
      <p>Your account has been created successfully as a <b>${role}</b>.</p>
      <p>Visit your Physics Sandbox and start exploring experiments!</p>
    `);

    res.json({ token, user: { email, full_name, role } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: 'User not found' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: 'Wrong password' });
    const token = jwt.sign(
      { id: user._id, email: user.email, role: user.role },
      process.env.JWT_SECRET || 'physics_secret'
    );
    res.json({ token, user: { email: user.email, full_name: user.full_name, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', authMiddleware, async (req, res) => {
  const user = await User.findOne({ email: req.user.email }).select('-password');
  res.json(user);
});

// ─── Users Routes ─────────────────────────────────────────────────────────────
app.get('/api/users', authMiddleware, async (req, res) => {
  const users = await User.find({}, '-password');
  res.json(users);
});

// ─── Teacher-Student Links ────────────────────────────────────────────────────
app.post('/api/links', authMiddleware, async (req, res) => {
  try {
    const link = await TeacherStudentLink.create(req.body);

    // Email to teacher
    await sendEmail(req.body.teacher_email,
      `New Connection Request from ${req.body.student_name}`,
      `<h2>Connection Request</h2>
       <p>Student <b>${req.body.student_name}</b> (${req.body.student_email}) wants to connect with you.</p>
       <p>Login to PHX Physics Sandbox to accept or reject.</p>`
    );

    res.json(link);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/links', authMiddleware, async (req, res) => {
  const { student_email, teacher_email, status } = req.query;
  const filter = {};
  if (student_email) filter.student_email = student_email;
  if (teacher_email) filter.teacher_email = teacher_email;
  if (status) filter.status = status;
  const links = await TeacherStudentLink.find(filter);
  res.json(links);
});

app.patch('/api/links/:id', authMiddleware, async (req, res) => {
  try {
    const link = await TeacherStudentLink.findByIdAndUpdate(req.params.id, req.body, { new: true });

    if (req.body.status === 'accepted') {
      await sendEmail(link.student_email,
        `Your connection request was accepted!`,
        `<h2>Great news!</h2>
         <p>Teacher <b>${link.teacher_name}</b> has accepted your connection request.</p>
         <p>You will now receive assignment notifications from them.</p>`
      );
    }

    res.json(link);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/links/:id', authMiddleware, async (req, res) => {
  await TeacherStudentLink.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// ─── Assignments ──────────────────────────────────────────────────────────────
app.post('/api/assignments', authMiddleware, async (req, res) => {
  try {
    const assignment = await Assignment.create(req.body);

    // Send email to each assigned student
    for (const studentEmail of req.body.assigned_to || []) {
      const student = await User.findOne({ email: studentEmail });
      await sendEmail(studentEmail,
        `New Assignment: ${req.body.title}`,
        `<h2>New Assignment Posted!</h2>
         <p>Your teacher <b>${req.body.teacher_name}</b> has posted a new assignment:</p>
         <h3>📚 ${req.body.title}</h3>
         <p>${req.body.description}</p>
         <p>⏰ <b>Due Date:</b> ${req.body.due_date}</p>
         <p>Login to PHX Physics Sandbox to view and submit your work.</p>`
      );
    }

    res.json(assignment);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/assignments', authMiddleware, async (req, res) => {
  const { teacher_email, student_email } = req.query;
  const filter = {};
  if (teacher_email) filter.teacher_email = teacher_email;
  if (student_email) filter.assigned_to = student_email;
  const assignments = await Assignment.find(filter).sort({ created_date: -1 });
  res.json(assignments);
});

app.delete('/api/assignments/:id', authMiddleware, async (req, res) => {
  await Assignment.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// ─── Submissions ──────────────────────────────────────────────────────────────
app.post('/api/submissions', authMiddleware, async (req, res) => {
  try {
    const submission = await Submission.create(req.body);
    const assignment = await Assignment.findById(req.body.assignment_id);
    if (assignment) {
      await sendEmail(assignment.teacher_email,
        `New Submission: ${assignment.title}`,
        `<h2>New Submission Received</h2>
         <p>Student <b>${req.body.student_name}</b> has submitted their work for <b>${assignment.title}</b>.</p>
         <p>Login to PHX Physics Sandbox to review the submission.</p>`
      );
    }
    res.json(submission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/submissions', authMiddleware, async (req, res) => {
  const { assignment_id, student_email } = req.query;
  const filter = {};
  if (assignment_id) filter.assignment_id = assignment_id;
  if (student_email) filter.student_email = student_email;
  const submissions = await Submission.find(filter);
  res.json(submissions);
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.json({ status: 'PHX Physics Sandbox API running ✅' }));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));

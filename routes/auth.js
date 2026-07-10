const router    = require('express').Router();
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const User      = require('../models/User');
const multer = require("multer");
const { uploadIDCard } = require('../utils/cloudinary');
const path   = require('path');
const fs     = require('fs');

// Upload directory
const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename:    (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'idcard-' + unique + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|pdf/;
    const ext     = allowed.test(path.extname(file.originalname).toLowerCase());
    if (ext) cb(null, true);
    else cb(new Error('Only images and PDFs allowed'));
  }
});

// Helper: send OTP email
// Helper: send OTP email (with fallback)
async function sendOTPEmail(email, otp) {
  const transporter = nodemailer.createTransport({
    host:   'smtp.gmail.com',
    port:   587,
    secure: false,
    auth:   { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    tls:    { rejectUnauthorized: false },
    connectionTimeout: 5000, // 5 second timeout
    greetingTimeout:   5000,
    socketTimeout:     5000,
  });
  await transporter.sendMail({
    from:    `"AU-Net" <${process.env.EMAIL_USER}>`,
    to:      email,
    subject: 'AU-Net — Your Verification Code',
    html:    `<h2>Your AU-Net OTP</h2><p>Your 6-digit code is: <strong>${otp}</strong></p><p>It expires in 10 minutes.</p>`
  });
}

// POST /api/auth/send-otp
router.post('/send-otp', async (req, res) => {
  const { email } = req.body;
  const otp       = Math.floor(100000 + Math.random() * 900000).toString();
  const expiry    = new Date(Date.now() + 10 * 60 * 1000);

  // Store OTP
  global.otpStore        = global.otpStore || {};
  global.otpStore[email] = { otp, expiry };

  // Try to send email but don't block if it fails
  let emailSent = false;
  try {
    await sendOTPEmail(email, otp);
    emailSent = true;
    console.log(`✅ OTP email sent to ${email}`);
  } catch (err) {
    console.log(`⚠️ Email failed (${err.message}), OTP: ${otp}`);
  }

  // Always return OTP so app can show it on screen
  res.json({
    success:   true,
    message:   emailSent ? 'OTP sent to your email' : 'OTP generated',
    otp,
    emailSent,
  });
});

// POST /api/auth/register
router.post('/register', uploadIDCard.single('idCard'), async (req, res) => {
  console.log('Register body received:', req.body);
  const {
    realName = '', username = '', email = '',
    matric = '', password = '', role = '',
    department = '', level = '', otp = '', idCardUrl = ''
  } = req.body;

  const cleanName   = realName.trim();
  const cleanUser   = username.trim();
  const cleanEmail  = email.trim().toLowerCase();
  const cleanMatric = matric.trim().toUpperCase();

  try {
    if (!cleanName || !cleanUser || !cleanEmail || !password || !role) {
      return res.status(400).json({
        error: 'Missing required fields: name, username, email, password and role are all required'
      });
    }

    if (await User.findOne({ email: cleanEmail }))
      return res.status(400).json({ error: 'Email already registered' });

    if (await User.findOne({ username: cleanUser }))
      return res.status(400).json({ error: 'Username already taken' });

    // Verify OTP
    const otpRecord = global.otpStore?.[cleanEmail];
    if (!otpRecord)
      return res.status(400).json({ error: 'OTP not found. Please request a new one.' });
    if (otpRecord.otp !== otp)
      return res.status(400).json({ error: 'Incorrect OTP' });
    if (new Date() > otpRecord.expiry)
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    delete global.otpStore[cleanEmail];

    // Get ID card URL from uploaded file
let idCardUrl = null;
if (req.file) {
  idCardUrl = req.file.path || req.file.secure_url;
} else if (req.body.idCardUrl) {
  idCardUrl = req.body.idCardUrl;
}

    const hashed = await bcrypt.hash(password, 10);
    const avatar  = cleanName.split(' ')
      .map(w => w[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'AU';

    const user = await User.create({
  realName:   cleanName,
  username:   cleanUser,
  email:      cleanEmail,
  matric:     cleanMatric || '',
  password:   hashed,
  role:       role.trim(),
  department: (department || '').trim(),
  level:      (level || '').trim(),
  avatar,
  idCardUrl,
  idVerified: false,
});

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({
      token,
      user: {
        id:       user._id,
        username: user.username,
        email:    user.email,
        role:     user.role,
        avatar:   user.avatar,
        isAdmin:  user.isAdmin,
      }
    });
  } catch (err) {
    console.log('Registration error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/login
// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { identifier, password } = req.body;
  try {
    const user = await User.findOne({
      $or: [{ email: identifier.toLowerCase() }, { matric: identifier.toUpperCase() }]
    });
    if (!user) return res.status(400).json({ error: 'User not found' });
    if (user.idRejected) return res.status(403).json({
      error: `Your ID verification was rejected. Reason: ${user.rejectionReason || 'ID card could not be verified'}. Please contact the admin at admin@augustineuniversity.edu.ng`
    });
    if (!user.idVerified) return res.status(403).json({
      error: 'Your account is pending ID verification. Please wait for admin approval.'
    });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ error: 'Incorrect password' });

    // Check if this is first login (has unread system notifications)
    const hasWelcomeNotif = user.notifications.some(
      n => n.type === 'system' && !n.read
    );

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({
      token,
      firstLogin: hasWelcomeNotif,
      user: {
        id:       user._id,
        username: user.username,
        email:    user.email,
        role:     user.role,
        avatar:   user.avatar,
        isAdmin:  user.isAdmin,
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/resubmit-id
router.post('/resubmit-id', uploadIDCard.single('idCard'), async (req, res) => {
  try {
    const { email } = req.body;
    const identifier = email?.trim() || '';

    // Search by email or matric number
    const user = await User.findOne({
      $or: [
        { email:  identifier.toLowerCase() },
        { matric: identifier.toUpperCase() }
      ]
    });

    if (!user) return res.status(404).json({ error: 'Account not found. Make sure you are using the same email or matric number you registered with.' });
    if (!user.idRejected) return res.status(400).json({ error: 'Your account has not been rejected' });

    let idCardUrl = null;
if (req.file) {
  idCardUrl = req.file.path || req.file.secure_url;
} else if (req.body.idCardUrl) {
  idCardUrl = req.body.idCardUrl;
}
    if (!idCardUrl) return res.status(400).json({ error: 'Please upload a new ID card' });

    await User.findByIdAndUpdate(user._id, {
      idCardUrl,
      idRejected:      false,
      idVerified:      false,
      rejectionReason: '',
      $push: {
        notifications: {
          type: 'system',
          text: '📋 Your ID card has been resubmitted for verification. Please wait for admin review.',
        }
      }
    });

    res.json({ success: true, message: 'ID card resubmitted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
const router = require('express').Router();
const User   = require('../models/User');
const jwt    = require('jsonwebtoken');

// Auth + admin check middleware
function adminAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

async function isAdmin(req, res, next) {
  const user = await User.findById(req.user.id);
  if (!user?.isAdmin)
    return res.status(403).json({ error: 'Admin access required' });
  next();
}

// GET /api/admin/pending — get all unverified users
router.get('/pending', adminAuth, isAdmin, async (req, res) => {
  try {
    const users = await User.find({
      idVerified: false,
      idRejected: false,
      idCardUrl:  { $exists: true, $ne: null },
    }).select('-password -otp').sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/all-users — get all users
router.get('/all-users', adminAuth, isAdmin, async (req, res) => {
  try {
    const users = await User.find({})
      .select('-password -otp')
      .sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/approve/:userId
router.post('/approve/:userId', adminAuth, isAdmin, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.params.userId, {
      idVerified: true,
      idRejected: false,
      $push: {
        notifications: {
          type: 'system',
          text: '🎉 Your ID has been verified! You can now log in to AU-Net.',
        }
      }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/reject/:userId
router.post('/reject/:userId', adminAuth, isAdmin, async (req, res) => {
  try {
    const { reason } = req.body;
    await User.findByIdAndUpdate(req.params.userId, {
      idRejected:      true,
      idVerified:      false,
      rejectionReason: reason || 'Your ID card could not be verified.',
      $push: {
        notifications: {
          type: 'system',
          text: `❌ Your ID verification was rejected. Reason: ${reason || 'ID card could not be verified'}. Please contact the admin.`,
        }
      }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/stats
router.get('/stats', adminAuth, isAdmin, async (req, res) => {
  try {
    const [total, verified, pending, rejected, students, staff] =
      await Promise.all([
        User.countDocuments(),
        User.countDocuments({ idVerified: true }),
        User.countDocuments({ idVerified: false, idRejected: false, idCardUrl: { $exists: true, $ne: null } }),
        User.countDocuments({ idRejected: true }),
        User.countDocuments({ role: 'student' }),
        User.countDocuments({ role: 'staff' }),
      ]);
    res.json({ total, verified, pending, rejected, students, staff });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
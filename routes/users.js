const router = require('express').Router();
const User   = require('../models/User');
const jwt    = require('jsonwebtoken');
const { sendPushNotification } = require('../utils/pushNotifications');

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid token' }); }
}

// PATCH /api/users/me — update profile
router.patch('/me', auth, async (req, res) => {
  try {
    const { bio, username } = req.body;
    // Check username not taken by someone else
    if (username) {
      const existing = await User.findOne({
        username,
        _id: { $ne: req.user.id }
      });
      if (existing)
        return res.status(400).json({ error: 'Username already taken' });
    }
    const updated = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { bio, username } },
      { new: true }
    ).select('-password -otp');
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/me
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .select('-password -otp')
      .populate('friends', 'username avatar realName role')
      .populate('friendRequests', 'username avatar realName role department')
      .populate('sentRequests', 'username avatar realName');
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/search?q=
router.get('/search', auth, async (req, res) => {
  try {
    const q  = req.query.q;
    const me = await User.findById(req.user.id);

    // Exclude blocked users and users who blocked me
    const excluded = [
      req.user.id,
      ...me.blockedUsers.map(String),
    ];

    const users = await User.find({
      $or: [
        { username:   { $regex: q, $options: 'i' } },
        { realName:   { $regex: q, $options: 'i' } },
        { department: { $regex: q, $options: 'i' } },
        { matric:     { $regex: q, $options: 'i' } },
      ],
      _id: { $nin: excluded }
    }).select('-password -otp');

    const withStatus = users.map(u => {
      let friendStatus = 'none';
      if (me.friends.map(String).includes(String(u._id)))
        friendStatus = 'friends';
      else if (me.sentRequests.map(String).includes(String(u._id)))
        friendStatus = 'pending';
      else if (me.friendRequests.map(String).includes(String(u._id)))
        friendStatus = 'incoming';
      return { ...u.toObject(), friendStatus };
    });
    res.json(withStatus);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/blocked — get blocked users list
router.get('/blocked', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .populate('blockedUsers', 'username avatar realName role department');
    res.json(user.blockedUsers || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/friend-request/:toId
router.post('/friend-request/:toId', auth, async (req, res) => {
  try {
    const from = await User.findById(req.user.id);
    const to   = await User.findById(req.params.toId);
    if (!to) return res.status(404).json({ error: 'User not found' });
    if (from.friends.map(String).includes(String(to._id)))
      return res.status(400).json({ error: 'Already friends' });
    if (from.sentRequests.map(String).includes(String(to._id)))
      return res.status(400).json({ error: 'Request already sent' });

    await User.findByIdAndUpdate(req.user.id, {
      $addToSet: { sentRequests: to._id }
    });
    const updatedTo = await User.findByIdAndUpdate(to._id, {
      $addToSet: { friendRequests: from._id },
      $push: {
        notifications: {
          type: 'friend_request',
          text: `${from.username} sent you a friend request`,
          fromId: from._id,
        }
      }
    }, { new: true });

    const io = req.app.get('io');
    io.to(String(to._id)).emit('new_notification');

    if (updatedTo.pushToken) {
      sendPushNotification(
        updatedTo.pushToken,
        'New Friend Request',
        `${from.username} sent you a friend request`,
        { type: 'friend_request' }
      );
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/accept-request/:fromId
router.post('/accept-request/:fromId', auth, async (req, res) => {
  try {
    const me   = await User.findById(req.user.id);
    const them = await User.findById(req.params.fromId);
    if (!them) return res.status(404).json({ error: 'User not found' });

    await User.findByIdAndUpdate(req.user.id, {
      $addToSet: { friends: them._id },
      $pull:     { friendRequests: them._id },
      $push: {
        notifications: {
          type: 'friend_accept',
          text: `You and ${them.username} are now friends`
        }
      }
    });
    await User.findByIdAndUpdate(them._id, {
      $addToSet: { friends: me._id },
      $pull:     { sentRequests: me._id },
      $push: {
        notifications: {
          type: 'friend_accept',
          text: `${me.username} accepted your friend request`
        }
      }
    });

    // Emit socket notification to the person whose request was accepted
    const io = req.app.get('io');
    io.to(String(them._id)).emit('new_notification');

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/decline-request/:fromId
router.post('/decline-request/:fromId', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $pull: { friendRequests: req.params.fromId }
    });
    await User.findByIdAndUpdate(req.params.fromId, {
      $pull: { sentRequests: req.user.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/cancel-request/:toId
router.post('/cancel-request/:toId', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $pull: { sentRequests: req.params.toId }
    });
    await User.findByIdAndUpdate(req.params.toId, {
      $pull: { friendRequests: req.user.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/remove-friend/:friendId
router.post('/remove-friend/:friendId', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $pull: { friends: req.params.friendId }
    });
    await User.findByIdAndUpdate(req.params.friendId, {
      $pull: { friends: req.user.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/block/:userId
router.post('/block/:userId', auth, async (req, res) => {
  try {
    // Remove from friends if they are friends
    await User.findByIdAndUpdate(req.user.id, {
      $pull:     { friends: req.params.userId, friendRequests: req.params.userId, sentRequests: req.params.userId },
      $addToSet: { blockedUsers: req.params.userId }
    });
    await User.findByIdAndUpdate(req.params.userId, {
      $pull: { friends: req.user.id, friendRequests: req.user.id, sentRequests: req.user.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/unblock/:userId
router.post('/unblock/:userId', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $pull: { blockedUsers: req.params.userId }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/notifications/read
router.post('/notifications/read', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $set: { 'notifications.$[].read': true }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:id — get any user's public profile
router.get('/:id', auth, async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-password -otp -friendRequests -sentRequests -notifications')
      .populate('friends', 'username avatar realName role');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/push-token — save device push token
router.post('/push-token', auth, async (req, res) => {
  try {
    const { token } = req.body;
    await User.findByIdAndUpdate(req.user.id, { pushToken: token });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
module.exports = router;
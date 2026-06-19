const router = require('express').Router();
const Group  = require('../models/Group');
const Post   = require('../models/Post');
const User   = require('../models/User');
const jwt    = require('jsonwebtoken');

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid token' }); }
}

// Helper — notify
async function notify(io, userId, fromId, type, text) {
  if (String(userId) === String(fromId)) return;
  await User.findByIdAndUpdate(userId, {
    $push: { notifications: { type, text, fromId } }
  });
  io.to(String(userId)).emit('new_notification', { type, text });
}

// GET /api/groups — get all groups
router.get('/', auth, async (req, res) => {
  try {
    const groups = await Group.find()
      .populate('admin', 'username avatar')
      .populate('members', 'username avatar realName')
      .sort({ createdAt: -1 });
    res.json(groups);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/groups/my — get groups I'm in
router.get('/my', auth, async (req, res) => {
  try {
    const groups = await Group.find({ members: req.user.id })
      .populate('admin', 'username avatar')
      .populate('members', 'username avatar realName')
      .sort({ createdAt: -1 });
    res.json(groups);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/groups/:id — get single group
router.get('/:id', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
      .populate('admin', 'username avatar realName')
      .populate('moderators', 'username avatar realName')
      .populate('members', 'username avatar realName role department')
      .populate('joinRequests', 'username avatar realName');
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json(group);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/groups — create group
router.post('/', auth, async (req, res) => {
  try {
    const { name, description, isPrivate, department } = req.body;
    if (!name) return res.status(400).json({ error: 'Group name is required' });

    const initials = name.split(' ').map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
    const group = await Group.create({
      name,
      description: description || '',
      avatar:      initials,
      isPrivate:   isPrivate || false,
      department:  department || '',
      admin:       req.user.id,
      moderators:  [req.user.id],
      members:     [req.user.id],
    });

    const populated = await Group.findById(group._id)
      .populate('admin', 'username avatar')
      .populate('members', 'username avatar realName');
    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/groups/:id/join — join or request to join
router.post('/:id/join', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.members.map(String).includes(req.user.id))
      return res.status(400).json({ error: 'Already a member' });

    const me = await User.findById(req.user.id);
    const io = req.app.get('io');

    if (group.isPrivate) {
      // Request to join
      if (group.joinRequests.map(String).includes(req.user.id))
        return res.status(400).json({ error: 'Request already sent' });
      await Group.findByIdAndUpdate(req.params.id, {
        $addToSet: { joinRequests: req.user.id }
      });
      // Notify admin
      await notify(io, group.admin, req.user.id, 'group_join_request',
        `${me.username} requested to join ${group.name}`
      );
      res.json({ success: true, status: 'requested' });
    } else {
      // Join directly
      await Group.findByIdAndUpdate(req.params.id, {
        $addToSet: { members: req.user.id }
      });
      // Notify admin
      await notify(io, group.admin, req.user.id, 'group_join',
        `${me.username} joined ${group.name}`
      );
      res.json({ success: true, status: 'joined' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/groups/:id/leave
router.post('/:id/leave', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (String(group.admin) === req.user.id)
      return res.status(400).json({ error: 'Admin cannot leave. Delete the group instead.' });
    await Group.findByIdAndUpdate(req.params.id, {
      $pull: { members: req.user.id, moderators: req.user.id }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/groups/:id/approve/:userId — admin approves join request
router.post('/:id/approve/:userId', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (String(group.admin) !== req.user.id)
      return res.status(403).json({ error: 'Only admin can approve members' });

    await Group.findByIdAndUpdate(req.params.id, {
      $addToSet: { members:      req.params.userId },
      $pull:     { joinRequests: req.params.userId },
    });

    const io = req.app.get('io');
    await notify(io, req.params.userId, req.user.id, 'group_approved',
      `Your request to join ${group.name} was approved`
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/groups/:id/decline/:userId
router.post('/:id/decline/:userId', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (String(group.admin) !== req.user.id)
      return res.status(403).json({ error: 'Only admin can decline members' });

    await Group.findByIdAndUpdate(req.params.id, {
      $pull: { joinRequests: req.params.userId }
    });

    const io = req.app.get('io');
    await notify(io, req.params.userId, req.user.id, 'group_declined',
      `Your request to join ${group.name} was declined`
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/groups/:id — admin deletes group
router.delete('/:id', auth, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (String(group.admin) !== req.user.id)
      return res.status(403).json({ error: 'Only admin can delete the group' });
    await group.deleteOne();
    // Delete all posts in this group
    await Post.deleteMany({ group: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/groups/:id/posts — get posts in group
router.get('/:id/posts', auth, async (req, res) => {
  try {
    const posts = await Post.find({ group: req.params.id })
      .populate('authorId', 'username realName avatar role verified')
      .populate('comments.authorId', 'username avatar')
      .populate('comments.replies.authorId', 'username avatar')
      .sort({ createdAt: -1 });
    res.json(posts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
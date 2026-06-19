const router  = require('express').Router();
const Message = require('../models/Message');
const User    = require('../models/User');
const jwt     = require('jsonwebtoken');

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid token' }); }
}

// GET /api/messages/:otherId
router.get('/:otherId', auth, async (req, res) => {
  try {
    const msgs = await Message.find({
      $or: [
        { from: req.user.id, to: req.params.otherId },
        { from: req.params.otherId, to: req.user.id }
      ]
    }).sort({ createdAt: 1 });
    res.json(msgs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/messages — send message
router.post('/', auth, async (req, res) => {
  try {
    const { to, text, replyTo } = req.body;
    const me = await User.findById(req.user.id);
    if (!me.friends.map(String).includes(String(to)))
      return res.status(403).json({ error: 'You can only message friends' });

    const msgData = { from: req.user.id, to, text };
    if (replyTo) msgData.replyTo = replyTo;

    const msg = await Message.create(msgData);

    await User.findByIdAndUpdate(to, {
      $push: {
        notifications: {
          type: 'message',
          text: `New message from ${me.username}`,
          fromId: me._id,
        }
      }
    });

    const io = req.app.get('io');
    io.to(String(to)).emit('new_message', {
      ...msg.toObject(),
      senderUsername: me.username,
      senderAvatar:   me.avatar,
    });
    io.to(String(to)).emit('unread_message', {
      fromId:   String(req.user.id),
      fromName: me.username,
    });

    res.json(msg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/messages/:id — edit message (within 15 mins)
router.patch('/:id', auth, async (req, res) => {
  try {
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    if (String(msg.from) !== req.user.id)
      return res.status(403).json({ error: 'You can only edit your own messages' });

    const ageMinutes = (Date.now() - new Date(msg.createdAt).getTime()) / 60000;
    if (ageMinutes > 15)
      return res.status(400).json({ error: 'Messages can only be edited within 15 minutes' });

    msg.text     = req.body.text;
    msg.edited   = true;
    msg.editedAt = new Date();
    await msg.save();

    // Emit edit to recipient
    const io = req.app.get('io');
    io.to(String(msg.to)).emit('message_edited', msg.toObject());
    io.to(String(msg.from)).emit('message_edited', msg.toObject());

    res.json(msg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/messages/:id
router.delete('/:id', auth, async (req, res) => {
  try {
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    if (String(msg.from) !== req.user.id)
      return res.status(403).json({ error: 'You can only delete your own messages' });

    msg.deleted = true;
    msg.text    = 'This message was deleted';
    await msg.save();

    const io = req.app.get('io');
    io.to(String(msg.to)).emit('message_deleted', { messageId: msg._id });
    io.to(String(msg.from)).emit('message_deleted', { messageId: msg._id });

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/messages/:id/react
router.post('/:id/react', auth, async (req, res) => {
  try {
    const { emoji } = req.body;
    const me  = await User.findById(req.user.id);
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });

    // Remove existing reaction from this user if any
    msg.reactions = msg.reactions.filter(
      r => String(r.userId) !== req.user.id
    );

    // Add new reaction (unless same emoji = toggle off)
    const existing = await Message.findOne({
      _id: req.params.id,
      'reactions.userId': req.user.id,
      'reactions.emoji': emoji,
    });

    if (!existing) {
      msg.reactions.push({
        userId:   req.user.id,
        username: me.username,
        emoji,
      });
    }

    await msg.save();

    const io = req.app.get('io');
    io.to(String(msg.to)).emit('message_reacted', msg.toObject());
    io.to(String(msg.from)).emit('message_reacted', msg.toObject());

    res.json(msg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/messages/forward — forward message to another friend
router.post('/forward', auth, async (req, res) => {
  try {
    const { to, text, forwardedFrom } = req.body;
    const me = await User.findById(req.user.id);
    if (!me.friends.map(String).includes(String(to)))
      return res.status(403).json({ error: 'You can only message friends' });

    const msg = await Message.create({
      from: req.user.id,
      to,
      text,
      forwardedFrom,
    });

    const io = req.app.get('io');
    io.to(String(to)).emit('new_message', {
      ...msg.toObject(),
      senderUsername: me.username,
      senderAvatar:   me.avatar,
    });

    res.json(msg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
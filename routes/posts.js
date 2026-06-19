const router  = require('express').Router();
const Post    = require('../models/Post');
const User    = require('../models/User');
const jwt     = require('jsonwebtoken');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { sendPushNotification } = require('../utils/pushNotifications');

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid token' }); }
}

const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename:    (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|mp4|mov|avi|webm/;
    const ext     = allowed.test(path.extname(file.originalname).toLowerCase());
    const mime    = allowed.test(file.mimetype);
    if (ext && mime) cb(null, true);
    else cb(new Error('Only images and videos are allowed'));
  }
});

router.use('/media', require('express').static(uploadDir));

// Helper — send notification, socket event, and push notification
async function notify(io, userId, fromId, type, text, data = {}) {
  if (String(userId) === String(fromId)) return;

  const recipient = await User.findByIdAndUpdate(userId, {
    $push: { notifications: { type, text, fromId, ...data } }
  }, { new: true });

  io.to(String(userId)).emit('new_notification', { type, text });

  // Send push notification if recipient has a token
  if (recipient?.pushToken) {
    sendPushNotification(recipient.pushToken, 'AU-Net', text, { type, ...data });
  }
}

// GET /api/posts — friends only feed
router.get('/', auth, async (req, res) => {
  try {
    const me = await User.findById(req.user.id).select('friends');
    const allowedAuthors = [req.user.id, ...me.friends.map(String)];
    const posts = await Post.find({ authorId: { $in: allowedAuthors } })
      .populate('authorId', 'username realName avatar role verified')
      .populate('comments.authorId', 'username avatar')
      .populate('comments.replies.authorId', 'username avatar')
      .populate('taggedUsers', 'username avatar')
      .populate({
        path:     'repostedFrom',
        populate: { path: 'authorId', select: 'username avatar role realName' }
      })
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(posts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/posts/search
router.get('/search', auth, async (req, res) => {
  try {
    const q     = req.query.q;
    const posts = await Post.find({ content: { $regex: q, $options: 'i' } })
      .populate('authorId', 'username avatar role')
      .sort({ createdAt: -1 })
      .limit(20);
    res.json(posts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/posts/:id — get single post with full details
router.get('/:id', auth, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id)
      .populate('authorId', 'username realName avatar role verified')
      .populate('comments.authorId', 'username avatar')
      .populate('comments.replies.authorId', 'username avatar')
      .populate('taggedUsers', 'username avatar')
      .populate({
        path:     'repostedFrom',
        populate: { path: 'authorId', select: 'username avatar role realName' }
      });
    if (!post) return res.status(404).json({ error: 'Post not found' });
    res.json(post);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts — create post
router.post('/', auth, upload.single('media'), async (req, res) => {
  try {
    const { content, taggedUsers, group } = req.body;
    if (!content?.trim() && !req.file)
      return res.status(400).json({ error: 'Post must have text or media' });

    let mediaUrl  = null;
    let mediaType = null;
    if (req.file) {
      const ext = path.extname(req.file.originalname).toLowerCase();
      mediaType  = ['.mp4', '.mov', '.avi', '.webm'].includes(ext) ? 'video' : 'image';
      mediaUrl   = `/api/posts/media/${req.file.filename}`;
    }

    let tagged = [];
    if (taggedUsers) { try { tagged = JSON.parse(taggedUsers); } catch {} }

    const post = await Post.create({
      authorId:    req.user.id,
      content:     content || '',
      mediaUrl,
      mediaType,
      taggedUsers: tagged,
      group:       group || null,
    });

    const me = await User.findById(req.user.id);
    const io = req.app.get('io');

    // Notify tagged users
    for (const taggedId of tagged) {
      await notify(io, taggedId, req.user.id, 'tag',
        `${me.username} tagged you in a post`
      );
    }

    // Notify all friends about new post
    for (const friendId of me.friends) {
      await notify(io, friendId, req.user.id, 'new_post',
        `${me.username} made a new post`,
        { postId: post._id }
      );
    }

    const populated = await Post.findById(post._id)
      .populate('authorId', 'username realName avatar role verified')
      .populate('taggedUsers', 'username avatar');

    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/like
router.post('/:id/like', auth, async (req, res) => {
  try {
    const post  = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const liked = post.likes.includes(req.user.id);
    if (liked) post.likes.pull(req.user.id);
    else post.likes.push(req.user.id);
    await post.save();

    // Notify post author when liked
    if (!liked) {
      const me = await User.findById(req.user.id);
      const io = req.app.get('io');
      await notify(io, post.authorId, req.user.id, 'like',
        `${me.username} liked your post`,
        { postId: post._id }
      );
    }

    res.json({ likes: post.likes.length, liked: !liked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/comment
router.post('/:id/comment', auth, async (req, res) => {
  try {
    const { text, taggedUsers } = req.body;
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });

    post.comments.push({
      authorId:    req.user.id,
      text,
      taggedUsers: taggedUsers || [],
    });
    await post.save();

    const me = await User.findById(req.user.id);
    const io = req.app.get('io');

    // Notify post author
    await notify(io, post.authorId, req.user.id, 'comment',
      `${me.username} commented on your post: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`,
      { postId: post._id }
    );

    const updated    = await Post.findById(post._id)
      .populate('comments.authorId', 'username avatar');
    const newComment = updated.comments[updated.comments.length - 1];
    res.json(newComment);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/comment/:commentId/reply
router.post('/:id/comment/:commentId/reply', auth, async (req, res) => {
  try {
    const { text } = req.body;
    const post    = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });

    comment.replies.push({ authorId: req.user.id, text });
    await post.save();

    const me = await User.findById(req.user.id);
    const io = req.app.get('io');

    // Notify comment author
    await notify(io, comment.authorId, req.user.id, 'reply',
      `${me.username} replied to your comment: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`,
      { postId: post._id }
    );

    // Also notify post author if different from comment author
    if (String(post.authorId) !== String(comment.authorId)) {
      await notify(io, post.authorId, req.user.id, 'reply',
        `${me.username} replied to a comment on your post`,
        { postId: post._id }
      );
    }

    const updated        = await Post.findById(post._id)
      .populate('comments.authorId', 'username avatar')
      .populate('comments.replies.authorId', 'username avatar');
    const updatedComment = updated.comments.id(req.params.commentId);
    res.json(updatedComment);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/comment/:commentId/like
router.post('/:id/comment/:commentId/like', auth, async (req, res) => {
  try {
    const post    = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    const liked = comment.likes.map(String).includes(req.user.id);
    if (liked) comment.likes.pull(req.user.id);
    else comment.likes.push(req.user.id);
    await post.save();

    // Notify comment author when liked
    if (!liked) {
      const me = await User.findById(req.user.id);
      const io = req.app.get('io');
      await notify(io, comment.authorId, req.user.id, 'comment_like',
        `${me.username} liked your comment`,
        { postId: post._id }
      );
    }

    res.json({ likes: comment.likes.length, liked: !liked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/comment/:commentId/reply/:replyId/like
router.post('/:id/comment/:commentId/reply/:replyId/like', auth, async (req, res) => {
  try {
    const post    = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    const reply   = comment.replies.id(req.params.replyId);
    if (!reply) return res.status(404).json({ error: 'Reply not found' });
    const liked = reply.likes.map(String).includes(req.user.id);
    if (liked) reply.likes.pull(req.user.id);
    else reply.likes.push(req.user.id);
    await post.save();

    // Notify reply author when liked
    if (!liked) {
      const me = await User.findById(req.user.id);
      const io = req.app.get('io');
      await notify(io, reply.authorId, req.user.id, 'reply_like',
        `${me.username} liked your reply`,
        { postId: post._id }
      );
    }

    res.json({ likes: reply.likes.length, liked: !liked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/posts/:id/comment/:commentId
router.delete('/:id/comment/:commentId', auth, async (req, res) => {
  try {
    const post    = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    if (String(comment.authorId) !== req.user.id)
      return res.status(403).json({ error: 'Not authorized' });
    comment.deleted = true;
    comment.text    = 'This comment was deleted';
    await post.save();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/posts/:id/comment/:commentId/reply/:replyId
router.delete('/:id/comment/:commentId/reply/:replyId', auth, async (req, res) => {
  try {
    const post    = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    const reply   = comment.replies.id(req.params.replyId);
    if (!reply) return res.status(404).json({ error: 'Reply not found' });
    if (String(reply.authorId) !== req.user.id)
      return res.status(403).json({ error: 'Not authorized' });
    reply.deleted = true;
    reply.text    = 'This reply was deleted';
    await post.save();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/posts/:id/repost
router.post('/:id/repost', auth, async (req, res) => {
  try {
    const originalPost = await Post.findById(req.params.id)
      .populate('authorId', 'username avatar role');
    if (!originalPost)
      return res.status(404).json({ error: 'Post not found' });

    const alreadyReposted = await Post.findOne({
      authorId: req.user.id, repostedFrom: req.params.id, isRepost: true,
    });
    if (alreadyReposted)
      return res.status(400).json({ error: 'You already reposted this' });

    const repost = await Post.create({
      authorId:      req.user.id,
      content:       originalPost.content,
      mediaUrl:      originalPost.mediaUrl,
      mediaType:     originalPost.mediaType,
      isRepost:      true,
      repostedFrom:  originalPost._id,
      repostComment: req.body.comment || '',
    });

    await Post.findByIdAndUpdate(req.params.id, { $inc: { repostCount: 1 } });

    const me = await User.findById(req.user.id);
    const io = req.app.get('io');

    // Notify original author
    await notify(io, originalPost.authorId._id, req.user.id, 'repost',
      `${me.username} reposted your post`,
      { postId: originalPost._id }
    );

    // Notify friends about repost
    for (const friendId of me.friends) {
      await notify(io, friendId, req.user.id, 'new_post',
        `${me.username} reposted a post`,
        { postId: repost._id }
      );
    }

    const populated = await Post.findById(repost._id)
      .populate('authorId', 'username avatar role realName verified')
      .populate('repostedFrom')
      .populate({
        path:     'repostedFrom',
        populate: { path: 'authorId', select: 'username avatar role' }
      });

    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/posts/:id
router.delete('/:id', auth, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (String(post.authorId) !== req.user.id)
      return res.status(403).json({ error: 'Not authorized' });
    if (post.mediaUrl) {
      const filePath = path.join(uploadDir, path.basename(post.mediaUrl));
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    await post.deleteOne();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
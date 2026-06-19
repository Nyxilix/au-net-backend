const mongoose = require('mongoose');

const ReplySchema = new mongoose.Schema({
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  text:     { type: String, required: true },
  likes:    [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  deleted:  { type: Boolean, default: false },
}, { timestamps: true });

const CommentSchema = new mongoose.Schema({
  authorId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  text:        { type: String, required: true },
  taggedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  likes:       [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  deleted:     { type: Boolean, default: false },
  replies:     [ReplySchema],
}, { timestamps: true });

const PostSchema = new mongoose.Schema({
  authorId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  content:       { type: String, default: '' },
  mediaUrl:      { type: String, default: null },
  mediaType:     { type: String, enum: ['image', 'video', null], default: null },
  taggedUsers:   [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  likes:         [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  comments:      [CommentSchema],
  group:         { type: mongoose.Schema.Types.ObjectId, ref: 'Group', default: null },
  isRepost:      { type: Boolean, default: false },
  repostedFrom:  { type: mongoose.Schema.Types.ObjectId, ref: 'Post' },
  repostComment: { type: String, default: '' },
  repostCount:   { type: Number, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('Post', PostSchema);
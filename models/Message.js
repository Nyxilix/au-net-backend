const mongoose = require('mongoose');

const ReactionSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  username: { type: String },
  emoji:    { type: String, required: true },
}, { timestamps: true });

const MessageSchema = new mongoose.Schema({
  from:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  to:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text:      { type: String, required: true },
  edited:    { type: Boolean, default: false },
  editedAt:  { type: Date },
  deleted:   { type: Boolean, default: false },
  replyTo:   {
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
    text:      { type: String },
    fromName:  { type: String },
  },
  reactions: [ReactionSchema],
  forwardedFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('Message', MessageSchema);
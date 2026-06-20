const express    = require('express');
const mongoose   = require('mongoose');
const cors       = require('cors');
const http       = require('http');
const { Server } = require('socket.io');
require('dotenv').config();

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

app.use(cors());
app.use(express.json());

// Make io accessible in routes
app.set('io', io);

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI, {
  serverSelectionTimeoutMS: 10000,
  family: 4
})
  .then(() => console.log('✅ MongoDB Connected'))
  .catch(err => console.log('❌ MongoDB Error:', err));

// Routes
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/posts',    require('./routes/posts'));
app.use('/api/users',    require('./routes/users'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/groups', require('./routes/groups'));

app.get('/', (req, res) => res.send('AU-Net Backend Running'));

// TEMPORARY — remove after creating admin
app.get('/create-admin-temp-route', async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const User = require('./models/User');
    const hashed = await bcrypt.hash('admin123', 10);
    const existing = await User.findOne({ username: 'aunet_admin' });
    if (existing) return res.send('Admin already exists');
    await User.create({
      realName: 'AU-Net Admin',
      username: 'aunet_admin',
      email: 'admin@augustineuniversity.edu.ng',
      password: hashed,
      role: 'staff',
      department: 'Administration',
      avatar: 'AD',
      idVerified: true,
      isAdmin: true
    });
    res.send('✅ Admin created!');
  } catch (err) {
    res.send('Error: ' + err.message);
  }
});

// ── Socket.IO ──
// Store online users: { userId: socketId }
const onlineUsers = {};

io.on('connection', (socket) => {
  console.log('🔌 Socket connected:', socket.id);

  // User comes online
  socket.on('user_online', (userId) => {
    onlineUsers[userId] = socket.id;
    socket.userId = userId;
    // Tell everyone this user is online
    io.emit('online_users', Object.keys(onlineUsers));
    console.log(`👤 ${userId} is online`);
  });

  // User joins their personal room to receive messages
  socket.on('join_room', (userId) => {
    socket.join(userId);
    console.log(`🏠 ${userId} joined their room`);
  });

  // User is typing
  socket.on('typing', ({ toUserId, fromUsername }) => {
    io.to(toUserId).emit('user_typing', { fromUsername });
  });

  // User stopped typing
  socket.on('stop_typing', ({ toUserId }) => {
    io.to(toUserId).emit('user_stop_typing');
  });

  // User disconnects
  socket.on('disconnect', () => {
    if (socket.userId) {
      delete onlineUsers[socket.userId];
      io.emit('online_users', Object.keys(onlineUsers));
      console.log(`👤 ${socket.userId} went offline`);
    }
  });
});

// Export io so routes can emit events
module.exports.io = io;

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));

const path = require('path');
app.use('/uploads', require('express').static(path.join(__dirname, 'uploads')));
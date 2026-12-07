const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// Waiting queue: [{ socketId, vibe, language, location }]
let waitingQueue = [];
// Active pairs: Map<socketId, partnerSocketId>
const activePairs = new Map();

function removeFromQueue(socketId) {
  waitingQueue = waitingQueue.filter(u => u.socketId !== socketId);
}

function unpair(socketId, notifyPartner = true) {
  const partnerId = activePairs.get(socketId);
  if (partnerId) {
    activePairs.delete(socketId);
    activePairs.delete(partnerId);
    if (notifyPartner) {
      io.to(partnerId).emit('partner-left');
    }
  }
}

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  socket.on('find-match', ({ vibe, language, location }) => {
    unpair(socket.id, true);
    removeFromQueue(socket.id);

    // 1. Exact Vibe + Language match
    let matchIndex = waitingQueue.findIndex(
      u => u.socketId !== socket.id && u.vibe === vibe && u.language === language
    );

    // 2. Fallback: Same Vibe (any language) or Random vibe
    if (matchIndex === -1) {
      matchIndex = waitingQueue.findIndex(
        u => u.socketId !== socket.id && (u.vibe === vibe || u.vibe === 'Random' || vibe === 'Random')
      );
    }

    if (matchIndex !== -1) {
      const partner = waitingQueue.splice(matchIndex, 1)[0];
      activePairs.set(socket.id, partner.socketId);
      activePairs.set(partner.socketId, socket.id);

      // Caller = initiator (creates WebRTC offer), Callee = receiver
      io.to(socket.id).emit('match-found', {
        partnerId: partner.socketId,
        vibe: partner.vibe,
        language: partner.language,
        location: partner.location,
        initiator: true
      });

      io.to(partner.socketId).emit('match-found', {
        partnerId: socket.id,
        vibe,
        language,
        location,
        initiator: false
      });
    } else {
      waitingQueue.push({ socketId: socket.id, vibe, language, location });
      socket.emit('waiting');
    }
  });

  // WebRTC Signaling relay
  socket.on('webrtc-offer', ({ to, offer }) => {
    io.to(to).emit('webrtc-offer', { from: socket.id, offer });
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    io.to(to).emit('webrtc-answer', { from: socket.id, answer });
  });

  socket.on('webrtc-ice-candidate', ({ to, candidate }) => {
    io.to(to).emit('webrtc-ice-candidate', { from: socket.id, candidate });
  });

  // Real-time Text Chat & Typing indicator
  socket.on('chat-message', ({ text }) => {
    const partnerId = activePairs.get(socket.id);
    if (partnerId) {
      io.to(partnerId).emit('chat-message', { text });
    }
  });

  socket.on('typing', () => {
    const partnerId = activePairs.get(socket.id);
    if (partnerId) {
      io.to(partnerId).emit('typing');
    }
  });

  socket.on('leave-chat', () => {
    removeFromQueue(socket.id);
    unpair(socket.id, true);
  });

  socket.on('disconnect', () => {
    removeFromQueue(socket.id);
    unpair(socket.id, true);
    console.log('User disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`GenMeet server running on port ${PORT}`));

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

// Комнаты онлайн-дуэли: максимум два игрока.
const rooms = new Map();

io.on("connection", (socket) => {
  console.log("Игрок подключился:", socket.id);

  socket.on("joinRoom", (rawRoomId) => {
    const roomId = String(rawRoomId || "").trim().toUpperCase().slice(0, 24);
    if (!roomId) return;

    let room = rooms.get(roomId);
    if (!room) {
      room = new Set();
      rooms.set(roomId, room);
    }
    if (room.size >= 2) {
      socket.emit("roomFull");
      return;
    }

    const firstId = room.values().next().value;
    const firstTeam = firstId ? io.sockets.sockets.get(firstId)?.data.team : null;
    const team = room.size === 0 ? "t" : (firstTeam === "t" ? "c" : "t");
    room.add(socket.id);
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.team = team;

    const players = [...room].map((id) => ({
      id,
      team: io.sockets.sockets.get(id)?.data.team || "t"
    }));

    socket.emit("joinedRoom", { roomId, team, players });
    socket.to(roomId).emit("playerJoined", { id: socket.id, team });
    console.log(`Игрок ${socket.id} вошёл в комнату ${roomId} (${team})`);
  });

  // Передаём положение и направление игрока только второму участнику комнаты.
  socket.on("playerState", (state) => {
    const roomId = socket.data.roomId;
    if (!roomId || !rooms.has(roomId) || !state) return;
    const clean = {
      x: Number(state.x) || 0,
      y: Number(state.y) || 0,
      z: Number(state.z) || 0,
      yaw: Number(state.yaw) || 0,
      cr: state.cr ? 1 : 0,
      alive: state.alive !== false
    };
    socket.to(roomId).emit("playerState", clean);
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId || !rooms.has(roomId)) return;
    const room = rooms.get(roomId);
    room.delete(socket.id);
    socket.to(roomId).emit("playerLeft", { id: socket.id });
    if (room.size === 0) rooms.delete(roomId);
    console.log("Игрок отключился:", socket.id);
  });
});

app.get("/", (_req, res) => {
  res.send("HostLine Online server is running");
});

server.listen(process.env.PORT || 3000, () => {
  console.log("HostLine Online server started");
});

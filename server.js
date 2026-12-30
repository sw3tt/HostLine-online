
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const rooms = new Map();
const MAX_PLAYERS = 2;

function leaveCurrentRoom(socket) {
    const roomId = socket.data.roomId;
    if (!roomId) return;

    const room = rooms.get(roomId);
    socket.leave(roomId);
    socket.data.roomId = null;

    if (!room) return;

    room.delete(socket.id);

    socket.to(roomId).emit("playerLeft", {
        id: socket.id
    });

    if (room.size === 0) {
        rooms.delete(roomId);
    }
}

io.on("connection", (socket) => {
    console.log("Игрок подключился:", socket.id);

    socket.on("joinRoom", (rawRoomId) => {
        const roomId = String(rawRoomId || "").trim().toUpperCase();

        if (!/^[A-Z0-9]{4,6}$/.test(roomId)) return;

        if (socket.data.roomId === roomId) return;

        leaveCurrentRoom(socket);

        let room = rooms.get(roomId);

        if (!room) {
            room = new Set();
            rooms.set(roomId, room);
        }

        if (room.size >= MAX_PLAYERS) {
            socket.emit("roomFull");
            return;
        }

        room.add(socket.id);
        socket.join(roomId);
        socket.data.roomId = roomId;

        socket.emit("joinedRoom", {
            roomId,
            players: [...room]
        });

        socket.to(roomId).emit("playerJoined", {
            id: socket.id
        });

        console.log(
            `Игрок ${socket.id} вошёл в ${roomId} (${room.size}/${MAX_PLAYERS})`
        );
    });

    socket.on("leaveRoom", () => {
        leaveCurrentRoom(socket);
    });

    socket.on("disconnect", () => {
        leaveCurrentRoom(socket);
        console.log("Игрок отключился:", socket.id);
    });
});

server.listen(process.env.PORT || 3000, () => {
    console.log("HostLine Online server started");
});

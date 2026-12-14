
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

io.on("connection", (socket) => {
    console.log("Игрок подключился:", socket.id);

    socket.on("joinRoom", (roomId) => {
        if (!roomId) return;

        let room = rooms.get(roomId);

        if (!room) {
            room = new Set();
            rooms.set(roomId, room);
        }

        if (room.size >= 10) {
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

        console.log("Игрок в комнате:", roomId);
    });

    socket.on("disconnect", () => {
        const roomId = socket.data.roomId;

        if (roomId && rooms.has(roomId)) {
            const room = rooms.get(roomId);
            room.delete(socket.id);

            socket.to(roomId).emit("playerLeft", {
                id: socket.id
            });

            if (room.size === 0) {
                rooms.delete(roomId);
            }
        }
    });
});

server.listen(process.env.PORT || 3000, () => {
    console.log("HostLine Online server started");
});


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
        if (typeof roomId !== "string" || !roomId.trim()) return;

        roomId = roomId.trim().slice(0, 32);

        // Не допускаем повторного подключения к другой комнате без выхода
        if (socket.data.roomId) return;

        let room = rooms.get(roomId);

        if (!room) {
            room = new Map();
            rooms.set(roomId, room);
        }

        if (room.size >= 10) {
            socket.emit("roomFull");
            return;
        }

        room.set(socket.id, {
            x: 0,
            y: 0,
            z: 0,
            yaw: 0,
            pit: 0,
            alive: true
        });

        socket.join(roomId);
        socket.data.roomId = roomId;

        socket.emit("joinedRoom", {
            roomId,
            players: [...room.entries()].map(([id, state]) => ({
                id,
                ...state
            }))
        });

        socket.to(roomId).emit("playerJoined", {
            id: socket.id
        });

        console.log("Игрок в комнате:", roomId);
    });

    // Получаем положение игрока и передаём остальным участникам
    socket.on("playerState", (data) => {
        const roomId = socket.data.roomId;
        if (!roomId || !rooms.has(roomId)) return;
        if (!data || typeof data !== "object") return;

        const room = rooms.get(roomId);
        const old = room.get(socket.id);
        if (!old) return;

        const valid = ["x", "y", "z", "yaw", "pit"]
            .every(k => Number.isFinite(data[k]));

        if (!valid) return;

        const state = {
            x: Math.max(-35, Math.min(35, data.x)),
            y: Math.max(-5, Math.min(10, data.y)),
            z: Math.max(-35, Math.min(35, data.z)),
            yaw: data.yaw,
            pit: Math.max(-1.5, Math.min(1.5, data.pit)),
            alive: data.alive === true
        };

        room.set(socket.id, state);

        socket.to(roomId).emit("playerState", {
            id: socket.id,
            ...state
        });
    });

    socket.on("disconnect", () => {
        const roomId = socket.data.roomId;

        if (!roomId || !rooms.has(roomId)) return;

        const room = rooms.get(roomId);
        room.delete(socket.id);

        socket.to(roomId).emit("playerLeft", {
            id: socket.id
        });

        if (room.size === 0) {
            rooms.delete(roomId);
        }

        console.log("Игрок вышел:", socket.id);
    });
});

server.listen(process.env.PORT || 3000, () => {
    console.log("HostLine Online server started");
});

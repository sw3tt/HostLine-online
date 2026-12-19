
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const rooms = new Map();

const MAX_PLAYERS = 2;
const MAX_HEALTH = 100;
const FREEZE_SECONDS = 3;
const LIVE_SECONDS = 60;
const END_SECONDS = 5;
const WIN_SCORE = 5;

function publicPlayers(room) {
  return [...room.players.entries()].map(([id, p]) => ({
    id,
    team: p.team,
    state: p.state,
    hp: p.hp,
    alive: p.alive
  }));
}

function sendRound(roomId, room) {
  io.to(roomId).emit('roundState', {
    round: room.round,
    phase: room.phase,
    secondsLeft: Math.max(
      0,
      Math.ceil((room.phaseEndsAt - Date.now()) / 1000)
    ),
    score: { ...room.score },
    winner: room.lastWinner || null
  });
}

function setPhase(roomId, room, phase, seconds) {
  room.phase = phase;
  room.phaseEndsAt = Date.now() + seconds * 1000;
  sendRound(roomId, room);
}

function beginRound(roomId, room) {
  room.round++;
  room.lastWinner = null;

  for (const player of room.players.values()) {
    player.hp = MAX_HEALTH;
    player.alive = true;
  }

  io.to(roomId).emit('roundReset', {
    round: room.round,
    players: publicPlayers(room)
  });

  setPhase(roomId, room, 'freeze', FREEZE_SECONDS);
}

function finishRound(roomId, room, winner, reason) {
  if (room.phase !== 'live') return;
  if (winner !== 't' && winner !== 'c') return;

  room.lastWinner = winner;
  room.score[winner]++;

  io.to(roomId).emit('roundEnded', {
    winner,
    reason: String(reason || 'Раунд завершён').slice(0, 100),
    score: { ...room.score }
  });

  if (room.score[winner] >= WIN_SCORE) {
    setPhase(roomId, room, 'over', END_SECONDS);
  } else {
    setPhase(roomId, room, 'end', END_SECONDS);
  }
}

function makeRoom() {
  return {
    players: new Map(),
    round: 0,
    phase: 'waiting',
    phaseEndsAt: 0,
    score: { t: 0, c: 0 },
    lastWinner: null,
    timer: null
  };
}

function startRoomClock(roomId, room) {
  if (room.timer) clearInterval(room.timer);

  room.timer = setInterval(() => {
    if (!rooms.has(roomId)) {
      clearInterval(room.timer);
      return;
    }

    if (room.players.size < MAX_PLAYERS) return;

    if (Date.now() < room.phaseEndsAt) return;

    if (room.phase === 'freeze') {
      setPhase(roomId, room, 'live', LIVE_SECONDS);
    } else if (room.phase === 'live') {
      const winner = room.score.t <= room.score.c ? 't' : 'c';
      finishRound(roomId, room, winner, 'Время вышло');
    } else if (room.phase === 'end') {
      beginRound(roomId, room);
    } else if (room.phase === 'over') {
      io.to(roomId).emit('matchEnded', {
        score: { ...room.score }
      });

      clearInterval(room.timer);
      room.timer = null;
    }
  }, 150);
}

io.on('connection', (socket) => {
  console.log('Игрок подключился:', socket.id);

  socket.on('joinRoom', (rawRoomId) => {
    const roomId = String(rawRoomId || '').trim().slice(0, 40);

    if (!roomId || socket.data.roomId) return;

    let room = rooms.get(roomId);

    if (!room) {
      room = makeRoom();
      rooms.set(roomId, room);
    }

    if (room.players.size >= MAX_PLAYERS) {
      socket.emit('roomFull');
      return;
    }

    const team = room.players.size === 0 ? 't' : 'c';

    room.players.set(socket.id, {
      team,
      state: null,
      hp: MAX_HEALTH,
      alive: true
    });

    socket.data.roomId = roomId;
    socket.join(roomId);

    socket.emit('joinedRoom', {
      roomId,
      team,
      players: publicPlayers(room)
    });

    socket.to(roomId).emit('playerJoined', {
      id: socket.id,
      team
    });

    if (room.players.size === MAX_PLAYERS) {
      beginRound(roomId, room);
      startRoomClock(roomId, room);
    }
  });

  socket.on('playerState', (state) => {
    const roomId = socket.data.roomId;
    const room = roomId && rooms.get(roomId);

    if (!room) return;

    const player = room.players.get(socket.id);

    if (!player || !state || typeof state !== 'object') return;

    const clean = {
      x: Number(state.x) || 0,
      y: Number(state.y) || 0,
      z: Number(state.z) || 0,
      yaw: Number(state.yaw) || 0,
      cr: !!state.cr,
      alive: player.alive
    };

    player.state = clean;

    socket.to(roomId).emit('playerState', {
      id: socket.id,
      team: player.team,
      ...clean,
      hp: player.hp
    });
  });

  socket.on('playerDamage', (data) => {
    const roomId = socket.data.roomId;
    const room = roomId && rooms.get(roomId);

    if (!room || room.phase !== 'live' || !data) return;

    const attacker = room.players.get(socket.id);
    const targetId = String(data.targetId || '');
    const target = room.players.get(targetId);
    const damage = Number(data.damage);

    if (!attacker || !target || targetId === socket.id) return;
    if (attacker.team === target.team) return;
    if (!attacker.alive || !target.alive) return;

    if (!Number.isFinite(damage) || damage <= 0 || damage > 100) return;

    target.hp = Math.max(0, target.hp - damage);
    target.alive = target.hp > 0;

    io.to(roomId).emit('playerHealth', {
      id: targetId,
      hp: target.hp,
      alive: target.alive,
      byId: socket.id,
      headshot: !!data.headshot
    });

    if (!target.alive) {
      const remaining = [...room.players.values()].filter(p => p.alive);

      if (remaining.length === 1) {
        finishRound(
          roomId,
          room,
          remaining[0].team,
          'Игрок уничтожен'
        );
      }
    }
  });

  socket.on('roundEnd', (data) => {
    const roomId = socket.data.roomId;
    const room = roomId && rooms.get(roomId);
    const player = room && room.players.get(socket.id);

    if (!room || !player || !data) return;

    const aliveTeams = [...room.players.values()]
      .filter(p => p.alive)
      .map(p => p.team);

    if (aliveTeams.length === 1) {
      finishRound(roomId, room, aliveTeams[0], data.reason);
    }
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    const room = roomId && rooms.get(roomId);

    if (!room) return;

    room.players.delete(socket.id);

    socket.to(roomId).emit('playerLeft', {
      id: socket.id
    });

    if (room.timer) {
      clearInterval(room.timer);
    }

    if (room.players.size === 0) {
      rooms.delete(roomId);
    } else {
      room.phase = 'waiting';
      room.phaseEndsAt = 0;

      socket.to(roomId).emit('roomWaiting');
    }
  });
});

server.listen(process.env.PORT || 3000, () => {
  console.log('HostLine Online server started');
});

